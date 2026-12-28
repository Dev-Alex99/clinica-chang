import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { TenantScope } from "@/db/tenant-scope";
import type { AuthActor } from "@/lib/auth/roles";
import { apiHandler, PSYCHOLOGY_KEY_UNAVAILABLE_MESSAGE } from "@/lib/http/api-handler";
import { logger } from "@/lib/logger";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import {
  createPsychologyRecord,
  getPsychologyRecordById,
  listPatientPsychologyRecords,
  signPsychologyRecord,
  updatePsychologyRecord,
} from "./psychology-service";

const SENSITIVE_NOTE = "SIGILO_CLINICO_PSICOLOGIA_NAO_EXPOR_987654";

/**
 * Ticket fiabilidad/07: rotating PSYCHOLOGY_ENCRYPTION_KEY without listing the retired key in
 * PSYCHOLOGY_ENCRYPTION_PREVIOUS_KEYS answers 503 PSYCHOLOGY_KEY_UNAVAILABLE on read, save and
 * sign, and logs the missing keyId as an error without ever logging clinical content.
 */
describe("psychology record operations under unconfigured key rotation (ticket 07)", () => {
  let databases: TestDatabases;
  let scope: TenantScope;
  let psychologist: AuthActor;
  let patientId: string;
  let recordId: string;
  let updatedAtIso: string;

  beforeAll(async () => {
    databases = openTestDatabases();
    const clinic = await createTestClinic(databases);
    scope = clinic.scope;
    const { fixtures } = clinic;
    const professional = await fixtures.professional({ councilType: "CRP" });
    psychologist = {
      userId: professional.userId,
      roles: ["PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      isActive: true,
      professionalId: professional.professionalId,
      councilType: "CRP",
      councilNumber: "CRP-TESTE-07",
      councilActive: true,
    };
    const specialtyId = await fixtures.specialty({ recordDomain: "PSYCHOLOGY" });
    const roomId = await fixtures.room();
    patientId = await fixtures.patient();
    const encounterId = await fixtures.encounter({
      patientId,
      professionalId: professional.professionalId,
      specialtyId,
      roomId,
    });

    vi.stubEnv("PSYCHOLOGY_ENCRYPTION_KEY", randomBytes(32).toString("hex"));
    vi.stubEnv("PSYCHOLOGY_ENCRYPTION_KEY_ID", "clinic-key-v1");
    vi.stubEnv("PSYCHOLOGY_ENCRYPTION_PREVIOUS_KEYS", "");

    const created = await createPsychologyRecord(scope, psychologist, patientId, {
      encounterId,
      content: {
        schemaVersion: 1,
        demandOrComplaint: "Ansiedade recorrente.",
        sessionEvolution: `Paciente relatou ${SENSITIVE_NOTE}.`,
      },
    });
    recordId = created.id;
    updatedAtIso = created.updatedAt.toISOString();
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await databases.end();
  });

  it("maps list, get, update and sign decryption failures to 503 and logs keyId without PHI", async () => {
    vi.stubEnv("PSYCHOLOGY_ENCRYPTION_KEY", randomBytes(32).toString("hex"));
    vi.stubEnv("PSYCHOLOGY_ENCRYPTION_KEY_ID", "clinic-key-v2");
    vi.stubEnv("PSYCHOLOGY_ENCRYPTION_PREVIOUS_KEYS", "");
    const errorLog = vi.spyOn(logger, "error").mockImplementation(() => undefined);

    const routes: readonly { readonly name: string; readonly run: () => Promise<unknown> }[] = [
      {
        name: "GET /api/v1/patients/[id]/psychology-records",
        run: () => listPatientPsychologyRecords(scope, psychologist, patientId),
      },
      {
        name: "GET /api/v1/psychology-records/[id]",
        run: () => getPsychologyRecordById(scope, psychologist, recordId),
      },
      {
        name: "PATCH /api/v1/psychology-records/[id]",
        run: () =>
          updatePsychologyRecord(scope, psychologist, recordId, {
            expectedUpdatedAt: updatedAtIso,
            content: {
              schemaVersion: 1,
              demandOrComplaint: "Ansiedade recorrente.",
              sessionEvolution: `Nova edição com ${SENSITIVE_NOTE}.`,
            },
          }),
      },
      {
        name: "POST /api/v1/psychology-records/[id]/sign",
        run: () =>
          signPsychologyRecord(scope, psychologist, recordId, undefined, {
            expectedUpdatedAt: updatedAtIso,
          }),
      },
    ];

    for (const entry of routes) {
      const handler = apiHandler(entry.name, async () => {
        const data = await entry.run();
        return NextResponse.json({ data }, { status: 200 });
      });

      const response = await handler();
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({
        error: {
          code: "PSYCHOLOGY_KEY_UNAVAILABLE",
          message: PSYCHOLOGY_KEY_UNAVAILABLE_MESSAGE,
        },
      });
      expect(errorLog).toHaveBeenCalledWith("Psychology encryption error in API route", {
        route: entry.name,
        errorName: "PsychologyCryptoError",
        cryptoCode: "DECRYPTION_FAILED",
        keyId: "clinic-key-v1",
      });
    }

    expect(JSON.stringify(errorLog.mock.calls)).not.toContain(SENSITIVE_NOTE);
  });
});
