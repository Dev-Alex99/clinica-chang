import { randomInt } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { auditLogs, patientPrivacyRecords } from "@/db/schema";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getPatientPrivacy } from "@/lib/privacy/patient-privacy-service";
import { PRIVACY_TEXT_VERSION } from "@/lib/privacy/privacy-record-kinds";
import { buildValidCpf } from "@/test/cpf";
import { secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { createOnboardingLink, submitOnboardingRegistration } from "./onboarding-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "200.10.20.30",
  userAgent: "vitest-onboarding-privacy",
};

function adultPayload(cpf: string, extra: Record<string, unknown>) {
  return {
    cpf,
    fullName: "Paciente Privacidade Teste",
    birthDate: "1985-02-11",
    biologicalSex: "FEMALE",
    motherName: "Mãe Privacidade",
    phone: "(71) 99222-3333",
    ...extra,
  };
}

describe("Pre-cadastro: privacy notice acknowledgement and optional consents (legal ticket 1)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let secretaryId: string;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    secretaryId = await clinic.fixtures.user({ roles: ["SECRETARY"] });
  });

  afterAll(async () => {
    await databases.end();
  });

  async function newLink() {
    return createOnboardingLink(clinic.scope, secretaryActor(secretaryId), {}, CLIENT_META);
  }

  function recordsOf(patientId: string) {
    return clinic.scope.run((tx) =>
      tx.select().from(patientPrivacyRecords).where(eq(patientPrivacyRecords.patientId, patientId)),
    );
  }

  it("refuses a submission without the acknowledgement, and the old consent field is not enough", async () => {
    const link = await newLink();
    const cpf = buildValidCpf(randomInt(150_000_000, 850_000_000));
    for (const extra of [{}, { privacyNoticeAcknowledged: false }, { lgpdConsent: true }]) {
      await expect(
        submitOnboardingRegistration(
          link.token,
          adultPayload(cpf, extra),
          CLIENT_META,
          databases.app,
        ),
      ).rejects.toBeInstanceOf(ZodError);
    }
  });

  it("stores the acknowledgement and only the consents ticked, with link, IP and text version", async () => {
    const link = await newLink();
    const cpf = buildValidCpf(randomInt(150_000_000, 850_000_000));
    const result = await submitOnboardingRegistration(
      link.token,
      adultPayload(cpf, { privacyNoticeAcknowledged: true, optionalConsents: ["REMINDERS"] }),
      CLIENT_META,
      databases.app,
    );
    const patientId = result.patientId;
    if (patientId === null) throw new Error("expected a created patient");

    const rows = await recordsOf(patientId);
    expect(rows.map((row) => `${row.subject}:${row.action}`).sort()).toEqual([
      "PRIVACY_NOTICE:ACKNOWLEDGED",
      "REMINDERS:GRANTED",
    ]);
    for (const row of rows) {
      expect(row).toMatchObject({
        channel: "ONBOARDING_LINK",
        declarant: "PATIENT",
        onboardingLinkId: link.id,
        recordedByUserId: null,
        ipAddress: "200.10.20.30",
        textVersion: PRIVACY_TEXT_VERSION,
      });
    }

    const summary = await getPatientPrivacy(
      clinic.scope,
      secretaryActor(secretaryId),
      patientId,
      CLIENT_META,
    );
    expect(summary.subjects.find((entry) => entry.subject === "IMAGE_USE")?.status).toBe("NONE");

    const [audit] = await clinic.scope.run((tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(
          and(eq(auditLogs.resourceId, link.id), eq(auditLogs.action, "ONBOARDING_LINK_COMPLETED")),
        ),
    );
    expect(audit?.metadata).toMatchObject({
      privacyRecorded: ["PRIVACY_NOTICE", "REMINDERS"],
    });
  });

  it("records a minor's declaration as made by the guardian", async () => {
    const link = await newLink();
    const result = await submitOnboardingRegistration(
      link.token,
      {
        fullName: "Criança Privacidade",
        birthDate: "2018-06-01",
        biologicalSex: "MALE",
        motherName: "Mãe Criança",
        phone: "(71) 99444-5555",
        guardianName: "Responsável Teste",
        guardianCpf: buildValidCpf(randomInt(150_000_000, 850_000_000)),
        guardianRelationship: "Mãe",
        privacyNoticeAcknowledged: true,
      },
      CLIENT_META,
      databases.app,
    );
    if (result.patientId === null) throw new Error("expected a created patient");
    const rows = await recordsOf(result.patientId);
    expect(rows.map((row) => [row.subject, row.declarant])).toEqual([
      ["PRIVACY_NOTICE", "GUARDIAN"],
    ]);
  });

  it("records for an existing patient only on a complete match, never on a CPF alone", async () => {
    const cpf = buildValidCpf(randomInt(150_000_000, 850_000_000));
    const first = await submitOnboardingRegistration(
      (await newLink()).token,
      adultPayload(cpf, { privacyNoticeAcknowledged: true }),
      CLIENT_META,
      databases.app,
    );
    const patientId = first.patientId;
    if (patientId === null) throw new Error("expected a created patient");

    // Someone who knows the CPF but not the birth date: nothing is recorded for that patient.
    await submitOnboardingRegistration(
      (await newLink()).token,
      adultPayload(cpf, {
        birthDate: "1999-09-09",
        privacyNoticeAcknowledged: true,
        optionalConsents: ["IMAGE_USE"],
      }),
      CLIENT_META,
      databases.app,
    );
    expect((await recordsOf(patientId)).map((row) => row.subject)).toEqual(["PRIVACY_NOTICE"]);

    // The patient again, complete match: the new consent is added, the notice is not repeated.
    const again = await submitOnboardingRegistration(
      (await newLink()).token,
      adultPayload(cpf, { privacyNoticeAcknowledged: true, optionalConsents: ["IMAGE_USE"] }),
      CLIENT_META,
      databases.app,
    );
    expect(again.status).toBe("EXISTING_PATIENT");
    expect((await recordsOf(patientId)).map((row) => row.subject).sort()).toEqual([
      "IMAGE_USE",
      "PRIVACY_NOTICE",
    ]);
  });
});
