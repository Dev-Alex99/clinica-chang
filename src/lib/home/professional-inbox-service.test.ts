import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  auditLogs,
  clinicalRecords,
  consentTerms,
  examOrders,
  internalReferrals,
  professionalSpecialties,
  psychologyRecords,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { reissueConsentTerm } from "@/lib/consents/consent-reissue";
import { hashConsentToken } from "@/lib/consents/consent-service";
import {
  adminActor,
  adminDoctorActor,
  doctorActor,
  psychologistActor,
  secretaryActor,
} from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type {
  EncounterGraph,
  ProfessionalFixture,
  TestClinic,
  TestDatabases,
} from "@/test/test-clinic";
import { inboxItemSchema } from "./inbox-items";
import type { InboxItem, InboxItemKind } from "./inbox-items";
import { countProfessionalInbox, getProfessionalInbox } from "./professional-inbox-service";

const META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-professional-inbox",
};
/** Clinical text written into every row; no inbox field may carry it. */
const CLINICAL_SECRET = "SEGREDO-CLINICO-INBOX";
const DAY_MS = 86_400_000;

function idsOf(items: readonly InboxItem[], kind: InboxItemKind): string[] {
  return items.flatMap((item) => {
    switch (item.kind) {
      case "UNSIGNED_DRAFT":
      case "UNSIGNED_PSYCHOLOGY_DRAFT":
        return item.kind === kind ? [item.encounterId] : [];
      case "EXAM_RESULT_TO_REVIEW":
        return item.kind === kind ? [item.examOrderId] : [];
      case "PENDING_CONSENT":
        return item.kind === kind ? [item.consentTermId] : [];
      case "INCOMING_REFERRAL":
        return item.kind === kind ? [item.referralId] : [];
    }
  });
}

describe("getProfessionalInbox (spec 03, ticket 10)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let otherDoctor: ProfessionalFixture;
  let psychologist: ProfessionalFixture;
  let psychologySpecialtyId: string;

  const expected = {
    draftEncounterId: "",
    psychologyDraftEncounterId: "",
    signedPsychologyEncounterId: "",
    resultToReviewId: "",
    reviewedResultId: "",
    otherDoctorResultId: "",
    pendingConsentId: "",
    expiredConsentId: "",
    blockedConsentId: "",
    reissuedBlockedConsentId: "",
    reissuedSuccessorId: "",
    psychologyConsentId: "",
    referralToMeId: "",
    referralToMySpecialtyId: "",
    referralToOtherDoctorId: "",
    dismissedReferralId: "",
    referralToPsychologistId: "",
  };

  async function consent(params: {
    readonly professionalId: string;
    readonly templateKey?: string;
    readonly expiresAt?: Date;
    readonly failedSignAttempts?: number;
  }): Promise<string> {
    const id = generateUuidV7();
    await clinicA.scope.run((tx) =>
      tx.insert(consentTerms).values({
        id,
        patientId: graph.patientId,
        encounterId: graph.encounterId,
        professionalId: params.professionalId,
        templateKey: params.templateKey ?? "TCLE_GERAL",
        title: `Termo ${CLINICAL_SECRET}`,
        bodyText: `Corpo ${CLINICAL_SECRET}`,
        tokenHash: hashConsentToken(randomBytes(16).toString("hex")),
        expiresAt: params.expiresAt ?? new Date(Date.now() + DAY_MS),
        failedSignAttempts: params.failedSignAttempts ?? 0,
      }),
    );
    return id;
  }

  async function examOrder(params: {
    readonly professionalId: string;
    readonly status: "PENDING" | "RESULT_RECEIVED" | "REVIEWED";
  }): Promise<string> {
    const id = generateUuidV7();
    await clinicA.scope.run((tx) =>
      tx.insert(examOrders).values({
        id,
        patientId: graph.patientId,
        encounterId: graph.encounterId,
        requestedByProfessionalId: params.professionalId,
        examName: `Hemograma ${CLINICAL_SECRET}`,
        clinicalIndication: `Indicação ${CLINICAL_SECRET}`,
        status: params.status,
        resultSummary: params.status === "PENDING" ? null : `Resultado ${CLINICAL_SECRET}`,
        resultDate: params.status === "PENDING" ? null : "2026-12-09",
      }),
    );
    return id;
  }

  async function referral(params: {
    readonly targetProfessionalId?: string;
    readonly targetSpecialtyId?: string;
    readonly status?: "PENDING" | "ENQUEUED" | "SCHEDULED" | "DISMISSED";
    readonly kind?: "INTERNAL_REFERRAL" | "RETURN_SUGGESTION";
    readonly fromProfessionalId?: string;
  }): Promise<string> {
    const id = generateUuidV7();
    await clinicA.scope.run((tx) =>
      tx.insert(internalReferrals).values({
        id,
        patientId: graph.patientId,
        sourceEncounterId: graph.encounterId,
        fromProfessionalId: params.fromProfessionalId ?? otherDoctor.professionalId,
        targetProfessionalId: params.targetProfessionalId ?? null,
        targetSpecialtyId: params.targetSpecialtyId ?? null,
        kind: params.kind ?? "INTERNAL_REFERRAL",
        suggestedDays: params.kind === "RETURN_SUGGESTION" ? 30 : null,
        notes: `Nota ${CLINICAL_SECRET}`,
        status: params.status ?? "PENDING",
      }),
    );
    return id;
  }

  async function psychologySession(status: "DRAFT" | "SIGNED"): Promise<string> {
    const encounterId = await clinicA.fixtures.encounter({
      patientId: graph.patientId,
      professionalId: psychologist.professionalId,
      specialtyId: psychologySpecialtyId,
      roomId: graph.roomId,
    });
    await clinicA.scope.run(async (tx) => {
      await tx.execute(
        sql`SELECT set_config('app.psychologist_id', ${psychologist.professionalId}, true)`,
      );
      await tx.insert(psychologyRecords).values({
        encounterId,
        patientId: graph.patientId,
        psychologistId: psychologist.professionalId,
        encryptedPayload: randomBytes(32),
        encryptionIv: randomBytes(12),
        encryptionAuthTag: randomBytes(16),
        encryptionKeyId: "test-key",
        multidisciplinarySummary: `Resumo ${CLINICAL_SECRET}`,
        status,
        ...(status === "SIGNED"
          ? { signedAt: new Date(), contentHash: randomBytes(32).toString("hex") }
          : {}),
      });
    });
    return encounterId;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    graph = await clinicA.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    otherDoctor = await clinicA.fixtures.professional();
    psychologist = await clinicA.fixtures.professional({ councilType: "CRP" });
    psychologySpecialtyId = await clinicA.fixtures.specialty({ recordDomain: "PSYCHOLOGY" });
    await clinicA.scope.run((tx) =>
      tx.insert(professionalSpecialties).values({
        professionalId: psychologist.professionalId,
        specialtyId: psychologySpecialtyId,
        isPrimary: true,
      }),
    );

    // The graph's prontuário is the doctor's DRAFT; a signed one of the same doctor stays out.
    await clinicA.scope.run((tx) =>
      tx
        .update(clinicalRecords)
        .set({ subjective: `Subjetivo ${CLINICAL_SECRET}` })
        .where(eq(clinicalRecords.id, graph.clinicalRecordId)),
    );
    expected.draftEncounterId = graph.encounterId;

    expected.psychologyDraftEncounterId = await psychologySession("DRAFT");
    expected.signedPsychologyEncounterId = await psychologySession("SIGNED");

    expected.resultToReviewId = await examOrder({
      professionalId: graph.professionalId,
      status: "RESULT_RECEIVED",
    });
    expected.reviewedResultId = await examOrder({
      professionalId: graph.professionalId,
      status: "REVIEWED",
    });
    await examOrder({ professionalId: graph.professionalId, status: "PENDING" });
    expected.otherDoctorResultId = await examOrder({
      professionalId: otherDoctor.professionalId,
      status: "RESULT_RECEIVED",
    });

    expected.pendingConsentId = await consent({ professionalId: graph.professionalId });
    expected.expiredConsentId = await consent({
      professionalId: graph.professionalId,
      expiresAt: new Date(Date.now() - 60_000),
    });
    expected.blockedConsentId = await consent({
      professionalId: graph.professionalId,
      failedSignAttempts: 5,
    });
    expected.reissuedBlockedConsentId = await consent({
      professionalId: graph.professionalId,
      failedSignAttempts: 5,
    });
    const reissued = await reissueConsentTerm(
      clinicA.scope,
      doctor,
      expected.reissuedBlockedConsentId,
      META,
    );
    expected.reissuedSuccessorId = reissued.consent.id;
    expected.psychologyConsentId = await consent({
      professionalId: psychologist.professionalId,
      templateKey: "PSICOLOGIA_CONTRATO_SIGILO",
    });

    expected.referralToMeId = await referral({ targetProfessionalId: graph.professionalId });
    expected.referralToMySpecialtyId = await referral({
      targetSpecialtyId: graph.specialtyId,
      status: "ENQUEUED",
    });
    expected.referralToOtherDoctorId = await referral({
      targetProfessionalId: otherDoctor.professionalId,
      targetSpecialtyId: graph.specialtyId,
    });
    expected.dismissedReferralId = await referral({
      targetProfessionalId: graph.professionalId,
      status: "DISMISSED",
    });
    expected.referralToPsychologistId = await referral({
      targetSpecialtyId: psychologySpecialtyId,
    });
    // Review I8: return suggestions are for the reception, never "encaminhamentos recebidos": the
    // one-click close's own (to the doctor, from the doctor) and a colleague's for the specialty.
    await referral({
      kind: "RETURN_SUGGESTION",
      fromProfessionalId: graph.professionalId,
      targetProfessionalId: graph.professionalId,
      targetSpecialtyId: graph.specialtyId,
    });
    await referral({ kind: "RETURN_SUGGESTION", targetSpecialtyId: graph.specialtyId });
  });

  afterAll(async () => {
    await databases.end();
  });

  describe("UNSIGNED_DRAFT", () => {
    it("lists the doctor's own DRAFT prontuários and leaves out signed ones", async () => {
      const signedEncounterId = await clinicA.fixtures.encounter({
        patientId: graph.patientId,
        professionalId: graph.professionalId,
        specialtyId: graph.specialtyId,
        roomId: graph.roomId,
      });
      await clinicA.scope.run((tx) =>
        tx.insert(clinicalRecords).values({
          encounterId: signedEncounterId,
          patientId: graph.patientId,
          professionalId: graph.professionalId,
          specialtyId: graph.specialtyId,
          schemaVersion: "general_medicine_v1",
          status: "SIGNED",
          signedAt: new Date(),
          contentHash: randomBytes(32).toString("hex"),
        }),
      );

      const inbox = await getProfessionalInbox(clinicA.scope, doctor, META);

      expect(idsOf(inbox.items, "UNSIGNED_DRAFT")).toEqual([expected.draftEncounterId]);
      expect(inbox.items.find((item) => item.kind === "UNSIGNED_DRAFT")).toMatchObject({
        patientId: graph.patientId,
        patientDisplayName: "Paciente de Teste",
      });
    });
  });

  describe("EXAM_RESULT_TO_REVIEW", () => {
    it("lists the doctor's own orders with a result received, not reviewed, pending or other doctors' ones", async () => {
      const inbox = await getProfessionalInbox(clinicA.scope, doctor, META);

      expect(idsOf(inbox.items, "EXAM_RESULT_TO_REVIEW")).toEqual([expected.resultToReviewId]);
      expect(inbox.items.find((item) => item.kind === "EXAM_RESULT_TO_REVIEW")).toMatchObject({
        resultDate: "2026-12-09",
      });
    });
  });

  describe("PENDING_CONSENT", () => {
    it("lists pending and blocked TCLEs, not expired ones, and a reissued TCLE only once", async () => {
      const inbox = await getProfessionalInbox(clinicA.scope, doctor, META);

      const consentIds = idsOf(inbox.items, "PENDING_CONSENT");
      expect([...consentIds].sort()).toEqual(
        [expected.pendingConsentId, expected.blockedConsentId, expected.reissuedSuccessorId].sort(),
      );
      expect(consentIds).not.toContain(expected.expiredConsentId);
      expect(consentIds).not.toContain(expected.reissuedBlockedConsentId);
      const blocked = inbox.items.find(
        (item) =>
          item.kind === "PENDING_CONSENT" && item.consentTermId === expected.blockedConsentId,
      );
      expect(blocked).toMatchObject({ blocked: true });
      const pending = inbox.items.find(
        (item) =>
          item.kind === "PENDING_CONSENT" && item.consentTermId === expected.pendingConsentId,
      );
      expect(pending).toMatchObject({ blocked: false });
    });
  });

  describe("INCOMING_REFERRAL", () => {
    it("lists open referrals to the doctor or to their specialty without a target professional, never a return suggestion", async () => {
      const inbox = await getProfessionalInbox(clinicA.scope, doctor, META);

      expect([...idsOf(inbox.items, "INCOMING_REFERRAL")].sort()).toEqual(
        [expected.referralToMeId, expected.referralToMySpecialtyId].sort(),
      );
      expect(inbox.items.find((item) => item.kind === "INCOMING_REFERRAL")).toMatchObject({
        fromProfessionalName: "Profissional de Teste",
      });
    });
  });

  describe("UNSIGNED_PSYCHOLOGY_DRAFT", () => {
    it("lists the psychologist's own unsigned sessions, her TCLEs and referrals to her specialty", async () => {
      const inbox = await getProfessionalInbox(
        clinicA.scope,
        psychologistActor(psychologist),
        META,
      );

      expect(idsOf(inbox.items, "UNSIGNED_PSYCHOLOGY_DRAFT")).toEqual([
        expected.psychologyDraftEncounterId,
      ]);
      expect(idsOf(inbox.items, "PENDING_CONSENT")).toEqual([expected.psychologyConsentId]);
      expect(idsOf(inbox.items, "INCOMING_REFERRAL")).toEqual([expected.referralToPsychologistId]);
    });

    it("does not show another psychologist the sessions of the first one", async () => {
      const colleague = await clinicA.fixtures.professional({ councilType: "CRP" });

      const inbox = await getProfessionalInbox(clinicA.scope, psychologistActor(colleague), META);

      expect(inbox.items).toEqual([]);
    });
  });

  describe("per role (spec 03, D13)", () => {
    it.each([
      ["DOCTOR", () => doctor],
      ["ADMIN+DOCTOR", () => adminDoctorActor(graph)],
    ])(
      "never shows %s an unsigned psychology session or a psychology TCLE",
      async (_role, actorOf) => {
        const inbox = await getProfessionalInbox(clinicA.scope, actorOf(), META);

        expect(inbox.counts.UNSIGNED_PSYCHOLOGY_DRAFT).toBe(0);
        expect(idsOf(inbox.items, "UNSIGNED_PSYCHOLOGY_DRAFT")).toEqual([]);
        expect(JSON.stringify(inbox)).not.toContain(expected.psychologyDraftEncounterId);
        expect(JSON.stringify(inbox)).not.toContain(expected.psychologyConsentId);
        expect(inbox.counts.UNSIGNED_DRAFT).toBeGreaterThan(0);
      },
    );

    it("never shows the PSYCHOLOGIST a medical draft or an exam result", async () => {
      const inbox = await getProfessionalInbox(
        clinicA.scope,
        psychologistActor(psychologist),
        META,
      );

      expect(inbox.counts.UNSIGNED_DRAFT).toBe(0);
      expect(inbox.counts.EXAM_RESULT_TO_REVIEW).toBe(0);
      expect(
        inbox.items.some(
          (item) => item.kind === "UNSIGNED_DRAFT" || item.kind === "EXAM_RESULT_TO_REVIEW",
        ),
      ).toBe(false);
    });

    it.each([
      ["SECRETARY", (userId: string) => secretaryActor(userId)],
      ["ADMIN", (userId: string) => adminActor(userId)],
    ])("refuses %s with 403", async (_role, actorOf) => {
      const userId = await clinicA.fixtures.user();

      await expect(
        getProfessionalInbox(clinicA.scope, actorOf(userId), META),
      ).rejects.toMatchObject({
        statusCode: 403,
      });
      await expect(countProfessionalInbox(clinicA.scope, actorOf(userId))).rejects.toMatchObject({
        statusCode: 403,
      });
    });
  });

  describe("DTO shape", () => {
    it("carries only the listed metadata fields and no clinical text", async () => {
      const inboxes = [
        await getProfessionalInbox(clinicA.scope, doctor, META),
        await getProfessionalInbox(clinicA.scope, psychologistActor(psychologist), META),
      ];

      for (const inbox of inboxes) {
        expect(inbox.items.length).toBeGreaterThan(0);
        for (const item of inbox.items) {
          // `.strict()`: any field beyond the spec's metadata fails to parse.
          expect(inboxItemSchema.safeParse(item).success).toBe(true);
        }
        expect(JSON.stringify(inbox)).not.toContain(CLINICAL_SECRET);
      }
      expect(
        Object.keys(inboxes[0]?.items.find((item) => item.kind === "PENDING_CONSENT") ?? {}).sort(),
      ).toEqual(
        [
          "blocked",
          "consentTermId",
          "createdAt",
          "expiresAt",
          "kind",
          "patientDisplayName",
          "patientId",
        ].sort(),
      );
    });
  });

  describe("audit", () => {
    it("audits PROFESSIONAL_INBOX_VIEWED with the counts per kind and nothing else", async () => {
      const inbox = await getProfessionalInbox(clinicA.scope, doctor, META);

      const [event] = await clinicA.scope.run((tx) =>
        tx
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.actorId, doctor.userId),
              eq(auditLogs.action, "PROFESSIONAL_INBOX_VIEWED"),
            ),
          )
          .orderBy(sql`${auditLogs.createdAt} desc`)
          .limit(1),
      );
      expect(event).toMatchObject({
        resourceType: "professional_inbox",
        patientId: null,
        metadata: { counts: inbox.counts, total: inbox.total },
      });
    });

    it("counts the inbox for the navigation badge without auditing a read", async () => {
      const before = await clinicA.scope.run((tx) =>
        tx
          .select({ id: auditLogs.id })
          .from(auditLogs)
          .where(eq(auditLogs.actorId, otherDoctor.userId)),
      );

      const summary = await countProfessionalInbox(clinicA.scope, doctorActor(otherDoctor));

      expect(summary.counts.EXAM_RESULT_TO_REVIEW).toBe(1);
      expect(summary.total).toBeGreaterThanOrEqual(1);
      const after = await clinicA.scope.run((tx) =>
        tx
          .select({ id: auditLogs.id })
          .from(auditLogs)
          .where(eq(auditLogs.actorId, otherDoctor.userId)),
      );
      expect(after).toHaveLength(before.length);
    });
  });

  describe("clinic isolation", () => {
    it("counts nothing of clinic A in clinic B, for the same account practising in both", async () => {
      const professionalInB = await clinicB.fixtures.member(graph.userId, {
        roles: ["DOCTOR"],
        councilType: "CRM",
      });
      if (professionalInB === null) {
        throw new Error("The member fixture returned no professional profile.");
      }
      const doctorInB = doctorActor({ userId: graph.userId, professionalId: professionalInB });

      const inB = await getProfessionalInbox(clinicB.scope, doctorInB, META);
      const forgedInB = await getProfessionalInbox(clinicB.scope, doctor, META);

      expect(inB.total).toBe(0);
      expect(forgedInB.total).toBe(0);
      expect((await countProfessionalInbox(clinicB.scope, doctor)).total).toBe(0);
      expect((await getProfessionalInbox(clinicA.scope, doctor, META)).total).toBeGreaterThan(0);
    });
  });
});
