import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { clinicInvitations, clinics, userTermsAcceptances, users } from "@/db/schema";
import { CLINIC_LOCATORS, locateTenantScope } from "@/db/tenant-scope";
import type { ClinicLocator } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { listAdminUsers } from "@/lib/admin/users-service";
import { listUserClinics } from "@/lib/auth/clinic-membership";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import { createSession } from "@/lib/auth/session";
import { acceptClinicInvitation } from "@/lib/invitations/invitation-acceptance";
import { hashInvitationCode } from "@/lib/invitations/invitation-code";
import { inviteClinicMember } from "@/lib/invitations/invitation-service";
import { getPublicConsentByToken } from "@/lib/consents/consent-service";
import {
  findSharedDocumentClinicName,
  getPublicDocumentShareMeta,
} from "@/lib/documents/share-service";
import { checkInEncounter } from "@/lib/encounters/encounter-service";
import { QueueSseHub } from "@/lib/encounters/sse-hub";
import type { QueueEventPayload } from "@/lib/encounters/sse-hub";
import { validateOnboardingToken } from "@/lib/onboarding/onboarding-service";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { getTvDeviceByToken } from "@/lib/painel/tv-device-service";
import { getPublicPrivacyNotice } from "@/lib/privacy/privacy-notice-service";
import { CURRENT_PLATFORM_TERMS_VERSION } from "@/lib/privacy/platform-terms-content";
import {
  createPsychologyRecord,
  getPsychologyRecordById,
  listPatientPsychologyRecords,
  PsychologyRecordNotFoundError,
} from "@/lib/psychology/psychology-service";
import { createTestClinic, openTestDatabases } from "../test-clinic";
import type { TestDatabases } from "../test-clinic";
import { buildClinicGraph, GRAPH_CLIENT_META as META } from "./clinic-graph";
import type { ClinicGraph, ClinicGraphTokens } from "./clinic-graph";
import { findLeaks, serializeOutcome } from "./clinic-footprint";

const EVENT_TIMEOUT_MS = 5_000;
const QUIET_PERIOD_MS = 300;

/**
 * The value each locator receives for a graph's token: the hash it stores, the printed code, or
 * the clinic's public slug.
 */
function locatorKey(locator: ClinicLocator, tokens: ClinicGraphTokens, slug: string): string {
  const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");
  switch (locator) {
    case "onboardingToken":
      return sha256(tokens.onboarding);
    case "consentToken":
      return sha256(tokens.consent);
    case "shareToken":
      return sha256(tokens.share);
    case "tvDeviceToken":
      return sha256(tokens.tvDevice);
    case "verificationCode":
      return tokens.verificationCode;
    case "invitationCode":
      return hashInvitationCode(tokens.invitation);
    case "clinicSlug":
      return slug;
  }
}

const LOCATORS = Object.keys(CLINIC_LOCATORS).filter(
  (key): key is ClinicLocator => key in CLINIC_LOCATORS,
);

/**
 * Acceptance gate of spec 02 (ticket 10), the surfaces outside a staff session: public token
 * locators, the queue's SSE hub, and psychology with two clinics and two psychologists.
 */
describe("cross-tenant isolation: tokens, queue events and psychology (clinica_chang_test)", () => {
  let databases: TestDatabases;
  let graphA: ClinicGraph;
  let graphB: ClinicGraph;
  let suspended: ClinicGraph;

  beforeAll(async () => {
    databases = openTestDatabases();
    graphA = await buildClinicGraph(await createTestClinic(databases));
    graphB = await buildClinicGraph(await createTestClinic(databases));
    suspended = await buildClinicGraph(await createTestClinic(databases));
    await databases.owner
      .update(clinics)
      .set({ status: "SUSPENDED" })
      .where(eq(clinics.id, suspended.clinic.clinicId));
  });

  afterAll(async () => {
    await databases.end();
  });

  /** The public slug of `graph`'s clinic: the key of its privacy notice page. */
  async function slugOf(graph: ClinicGraph): Promise<string> {
    const [row] = await databases.owner
      .select({ slug: clinics.slug })
      .from(clinics)
      .where(eq(clinics.id, graph.clinic.clinicId));
    if (row === undefined) throw new Error("graph clinic not found");
    return row.slug;
  }

  /** Markers of `graph` (its tag and names), to find it inside a public answer. */
  async function markersOf(
    graph: ClinicGraph,
  ): Promise<{ identifiers: ReadonlySet<string>; markers: string[] }> {
    const [row] = await databases.owner
      .select({ displayName: clinics.displayName, legalName: clinics.legalName })
      .from(clinics)
      .where(eq(clinics.id, graph.clinic.clinicId));
    return {
      identifiers: new Set(Object.values(graph.ids)),
      markers: [graph.tag, row?.displayName ?? graph.tag, row?.legalName ?? graph.tag],
    };
  }

  describe("public token locators", () => {
    it("opens each token's own clinic and never the other, for every locator", async () => {
      const located: Record<string, readonly (string | null)[]> = {};
      for (const locator of LOCATORS) {
        const scopes = await Promise.all(
          [graphA, graphB].map(async (graph) =>
            locateTenantScope(
              locator,
              locatorKey(locator, graph.tokens, await slugOf(graph)),
              databases.app,
            ),
          ),
        );
        located[locator] = scopes.map((scope) => scope?.clinicId ?? null);
      }

      expect(LOCATORS).toHaveLength(7);
      expect(located).toEqual(
        Object.fromEntries(
          LOCATORS.map((locator) => [locator, [graphA.clinic.clinicId, graphB.clinic.clinicId]]),
        ),
      );
    });

    it("opens nothing for a token of a suspended clinic or a token that exists nowhere", async () => {
      const located: Record<string, readonly (string | null)[]> = {};
      for (const locator of LOCATORS) {
        const suspendedScope = await locateTenantScope(
          locator,
          locatorKey(locator, suspended.tokens, await slugOf(suspended)),
          databases.app,
        );
        const unknownScope = await locateTenantScope(
          locator,
          createHash("sha256").update(generateUuidV7()).digest("hex"),
          databases.app,
        );
        located[locator] = [suspendedScope?.clinicId ?? null, unknownScope?.clinicId ?? null];
      }

      expect(located).toEqual(
        Object.fromEntries(LOCATORS.map((locator) => [locator, [null, null]])),
      );
    });

    it("answers each public route with the token's clinic only", async () => {
      const markersB = await markersOf(graphB);
      const markersA = await markersOf(graphA);
      const answers = [
        await validateOnboardingToken(graphA.tokens.onboarding, databases.app),
        await getPublicConsentByToken(graphA.tokens.consent, databases.app),
        await getPublicDocumentShareMeta(graphA.tokens.share, databases.app),
        await findSharedDocumentClinicName(graphA.tokens.share, databases.app),
        await getTvDeviceByToken(graphA.tokens.tvDevice, databases.app),
        await getPublicPrivacyNotice(await slugOf(graphA), databases.app),
      ];

      for (const answer of answers) {
        const text = serializeOutcome(answer);
        expect(findLeaks(text, markersB, new Set())).toEqual([]);
        expect(findLeaks(text, markersA, new Set()).length).toBeGreaterThan(0);
      }
    });

    it("refuses every public route for a token of a suspended clinic", async () => {
      const refusals = await Promise.all([
        validateOnboardingToken(suspended.tokens.onboarding, databases.app).then(
          () => "opened",
          (error: unknown) => (error instanceof Error ? error.name : "rejected"),
        ),
        getPublicConsentByToken(suspended.tokens.consent, databases.app).then(
          () => "opened",
          (error: unknown) => (error instanceof Error ? error.name : "rejected"),
        ),
        getPublicDocumentShareMeta(suspended.tokens.share, databases.app).then(
          () => "opened",
          (error: unknown) => (error instanceof Error ? error.name : "rejected"),
        ),
      ]);

      expect(refusals).toEqual([
        "OnboardingLinkInvalidError",
        "ConsentTermNotFoundError",
        "DocumentShareGoneError",
      ]);
      expect(await findSharedDocumentClinicName(suspended.tokens.share, databases.app)).toBeNull();
      expect(await getTvDeviceByToken(suspended.tokens.tvDevice, databases.app)).toBeNull();
      expect(await getPublicPrivacyNotice(await slugOf(suspended), databases.app)).toBeNull();
    });
  });

  describe("invitation codes", () => {
    const allowEveryAttempt = () =>
      Promise.resolve({ allowed: true, count: 1, remaining: 1, retryAfterSeconds: 0 });

    /** A new account invited to `graph`'s clinic, with a session of its own and the code. */
    async function invitedAccount(graph: ClinicGraph, email: string) {
      const { invitation } = await inviteClinicMember(
        graph.clinic.scope,
        graph.actors.admin,
        {
          identifier: email,
          fullName: `Convidada ${graph.tag}`,
          password: "SenhaTemporaria!2026",
          roles: ["SECRETARY"],
        },
        META,
      );
      const [account] = await databases.owner
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, email));
      const userId = account?.id ?? "";
      await databases.owner
        .update(users)
        .set({ mustChangePassword: false })
        .where(eq(users.id, userId));
      await databases.owner
        .insert(userTermsAcceptances)
        .values({ userId, termsVersion: CURRENT_PLATFORM_TERMS_VERSION })
        .onConflictDoNothing({
          target: [userTermsAcceptances.userId, userTermsAcceptances.termsVersion],
        });
      return { userId, code: invitation.code };
    }

    it("makes a member of the inviting clinic only, and refuses a suspended clinic's code", async () => {
      const email = `iso.convidada.${generateUuidV7().slice(-12)}@clinicachang.local`;
      const intoA = await invitedAccount(graphA, email);
      const intoSuspended = await invitedAccount(suspended, email);
      const session = await createSession(intoA.userId, null, null, databases.app);
      const deps = { db: databases.app, limiter: allowEveryAttempt, clock: () => new Date() };

      expect(
        await acceptClinicInvitation(session.token, { code: intoSuspended.code }, META, deps),
      ).toEqual({
        kind: "INVALID_CODE",
      });
      expect(
        await acceptClinicInvitation(session.token, { code: intoA.code }, META, deps),
      ).toMatchObject({
        kind: "ACCEPTED",
        clinic: { clinicId: graphA.clinic.clinicId },
      });

      expect(
        (await listUserClinics(databases.app, intoA.userId)).map((clinic) => clinic.clinicId),
      ).toEqual([graphA.clinic.clinicId]);
      expect(
        (await listAdminUsers(graphB.clinic.scope, graphB.actors.admin)).map((user) => user.id),
      ).not.toContain(intoA.userId);
      // Clinic B's pending invitation is not touched by A's code being accepted.
      const [pendingInB] = await graphB.clinic.scope.run((tx) =>
        tx
          .select({ acceptedAt: clinicInvitations.acceptedAt })
          .from(clinicInvitations)
          .where(eq(clinicInvitations.id, graphB.ids.invitationId)),
      );
      expect(pendingInB).toEqual({ acceptedAt: null });
    });
  });

  describe("queue events (SSE hub)", () => {
    let hub: QueueSseHub;

    beforeAll(() => {
      hub = new QueueSseHub({ connectionString: inject("testDatabaseUrl") });
    });

    afterAll(async () => {
      await hub.close();
    });

    async function checkIn(graph: ClinicGraph): Promise<string> {
      const encounter = await checkInEncounter(
        graph.clinic.scope,
        graph.actors.secretary,
        {
          // The graph's patient already waits for this doctor; a second walk-in needs its own patient.
          patientId: await graph.clinic.fixtures.patient(),
          professionalId: graph.ids.doctorProfessionalId,
          specialtyId: graph.ids.specialtyId,
          roomId: graph.ids.roomId,
          priorityLevel: "NORMAL",
        },
        META,
      );
      return encounter.id;
    }

    async function eventFor(
      received: readonly QueueEventPayload[],
      encounterId: string,
    ): Promise<QueueEventPayload> {
      const deadline = Date.now() + EVENT_TIMEOUT_MS;
      for (;;) {
        const event = received.find((candidate) => candidate.encounterId === encounterId);
        if (event !== undefined) {
          return event;
        }
        if (Date.now() > deadline) {
          throw new Error(`No queue event for encounter ${encounterId}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }

    it("delivers each clinic's queue events to its own subscribers only", async () => {
      const receivedByA: QueueEventPayload[] = [];
      const receivedByB: QueueEventPayload[] = [];
      const unsubscribeA = hub.subscribe(graphA.clinic.clinicId, (event) =>
        receivedByA.push(event),
      );
      const unsubscribeB = hub.subscribe(graphB.clinic.clinicId, (event) =>
        receivedByB.push(event),
      );
      await hub.ensureListening();
      try {
        const encounterA = await checkIn(graphA);
        const encounterB = await checkIn(graphB);

        expect((await eventFor(receivedByA, encounterA)).clinicId).toBe(graphA.clinic.clinicId);
        expect((await eventFor(receivedByB, encounterB)).clinicId).toBe(graphB.clinic.clinicId);
        await new Promise((resolve) => setTimeout(resolve, QUIET_PERIOD_MS));
        expect(receivedByA.map((event) => event.clinicId)).toEqual([graphA.clinic.clinicId]);
        expect(receivedByB.map((event) => event.clinicId)).toEqual([graphB.clinic.clinicId]);
      } finally {
        unsubscribeA();
        unsubscribeB();
      }
    });
  });

  describe("psychology: two clinics, two psychologists, one of them in both", () => {
    let shared: { readonly inA: AuthActor; readonly inB: AuthActor };
    let sharedRecordA: string;
    let sharedRecordB: string;

    function psychologist(userId: string, professionalId: string): AuthActor {
      return {
        userId,
        roles: ["PSYCHOLOGIST"],
        activeRole: "PSYCHOLOGIST",
        isActive: true,
        professionalId,
        councilType: "CRP",
        councilNumber: "03/ISO",
        councilActive: true,
      };
    }

    async function recordOf(graph: ClinicGraph, actor: AuthActor): Promise<string> {
      const professionalId = actor.professionalId ?? "";
      const encounterId = await graph.clinic.fixtures.encounter({
        patientId: graph.ids.patientId,
        professionalId,
        specialtyId: graph.ids.psychologySpecialtyId,
        roomId: graph.ids.roomId,
      });
      const record = await createPsychologyRecord(
        graph.clinic.scope,
        actor,
        graph.ids.patientId,
        {
          encounterId,
          content: { schemaVersion: 1, demandOrComplaint: "Sigilo", sessionEvolution: "Sigilo" },
        },
        META,
      );
      return record.id;
    }

    beforeAll(async () => {
      const account = await graphA.clinic.fixtures.professional({ councilType: "CRP" });
      const profileInB = await graphB.clinic.fixtures.member(account.userId, {
        roles: ["PSYCHOLOGIST"],
        councilType: "CRP",
      });
      if (profileInB === null) {
        throw new Error("Expected a CRP profile in clinic B");
      }
      shared = {
        inA: psychologist(account.userId, account.professionalId),
        inB: psychologist(account.userId, profileInB),
      };
      sharedRecordA = await recordOf(graphA, shared.inA);
      sharedRecordB = await recordOf(graphB, shared.inB);
    });

    async function readAs(graph: ClinicGraph, actor: AuthActor, recordId: string): Promise<string> {
      return getPsychologyRecordById(graph.clinic.scope, actor, recordId, META).then(
        (record) => (record.id === recordId ? "read" : "other record"),
        (error: unknown) => {
          if (error instanceof PsychologyRecordNotFoundError) {
            return "not found";
          }
          return error instanceof AuthorizationError ? "forbidden" : String(error);
        },
      );
    }

    it("shows the shared psychologist, in each clinic, only her records of that clinic", async () => {
      expect(await readAs(graphA, shared.inA, sharedRecordA)).toBe("read");
      expect(await readAs(graphB, shared.inB, sharedRecordB)).toBe("read");
      expect(await readAs(graphB, shared.inB, sharedRecordA)).toBe("not found");
      expect(await readAs(graphA, shared.inA, sharedRecordB)).toBe("not found");
      await expect(
        listPatientPsychologyRecords(graphB.clinic.scope, shared.inB, graphA.ids.patientId, META),
      ).rejects.toBeInstanceOf(PatientNotFoundError);
    });

    it("answers another clinic's record as not found, never as forbidden, whoever owns it", async () => {
      expect(await readAs(graphB, shared.inB, graphA.ids.psychologyRecordId)).toBe("not found");
      expect(await readAs(graphB, graphB.actors.psychologist, sharedRecordA)).toBe("not found");
      expect(await readAs(graphA, graphA.actors.psychologist, sharedRecordB)).toBe("not found");
    });

    it("keeps the owner rule inside one clinic: a colleague's record is forbidden", async () => {
      expect(await readAs(graphB, shared.inB, graphB.ids.psychologyRecordId)).toBe("forbidden");
      expect(await readAs(graphB, graphB.actors.psychologist, sharedRecordB)).toBe("forbidden");
    });
  });
});
