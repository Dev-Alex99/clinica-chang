import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { encounters } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import * as tenantContextModule from "@/lib/auth/tenant-context";
import { adminActor, doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { GET } from "./route";

describe("GET /api/v1/patients/[id]/export (PDF default + ?format=json)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let doctor: AuthActor;
  let admin: AuthActor;
  let patientId: string;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);

    const doc = await clinic.fixtures.professional({ councilType: "CRM" });
    doctor = doctorActor(doc);
    admin = adminActor(await clinic.fixtures.user({ roles: ["ADMIN"] }));
    const sec = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
    patientId = await clinic.fixtures.patient();
    const specialtyId = await clinic.fixtures.specialty();
    const roomId = await clinic.fixtures.room();

    // Assign an encounter today so openPatientChart grants the doctor chart access
    await clinic.scope.run((tx) =>
      tx.insert(encounters).values({
        id: generateUuidV7(),
        patientId,
        professionalId: doc.professionalId,
        specialtyId,
        roomId,
        queueNumber: "E01",
        checkedInBy: sec.userId,
        status: "IN_PROGRESS",
      }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await databases.end();
  });

  function mockTenant(actor: AuthActor): void {
    vi.spyOn(tenantContextModule, "requireTenantContext").mockResolvedValue({
      ok: true,
      actor,
      scope: clinic.scope,
      clinicId: clinic.clinicId,
      shellClinic: {
        clinicId: clinic.clinicId,
        displayName: "Clínica Teste",
        canSwitchClinic: false,
        voiceDictationEnabled: false,
      },
      accountName: "Test Actor",
    });
  }

  it("defaults to PDF and returns JSON attachment with schemaVersion 1.0 when ?format=json", async () => {
    mockTenant(doctor);

    const pdfResponse = await GET(
      new NextRequest(`http://localhost/api/v1/patients/${patientId}/export`),
      { params: Promise.resolve({ id: patientId }) },
    );
    expect(pdfResponse.status).toBe(200);
    expect(pdfResponse.headers.get("content-type")).toBe("application/pdf");
    expect(pdfResponse.headers.get("cache-control")).toBe("no-store");
    expect(pdfResponse.headers.get("content-disposition")).toMatch(
      /^attachment; filename="prontuario-integral-[a-f0-9]{8}-\d{8}\.pdf"$/,
    );

    const jsonResponse = await GET(
      new NextRequest(`http://localhost/api/v1/patients/${patientId}/export?format=json`),
      { params: Promise.resolve({ id: patientId }) },
    );
    expect(jsonResponse.status).toBe(200);
    expect(jsonResponse.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(jsonResponse.headers.get("cache-control")).toBe("no-store");
    expect(jsonResponse.headers.get("content-disposition")).toMatch(
      /^attachment; filename="prontuario-integral-[a-f0-9]{8}-\d{8}\.json"$/,
    );
    const parsed: unknown = await jsonResponse.json();
    expect(parsed).toMatchObject({
      schemaVersion: "1.0",
      legalBasis: "LGPD_ART_18_V_PORTABILITY",
      patient: { id: patientId },
    });
  });

  it("returns 403 for ADMIN-only on ?format=json and 422 for invalid format", async () => {
    mockTenant(admin);
    const adminResponse = await GET(
      new NextRequest(`http://localhost/api/v1/patients/${patientId}/export?format=json`),
      { params: Promise.resolve({ id: patientId }) },
    );
    expect(adminResponse.status).toBe(403);
    expect(adminResponse.headers.get("cache-control")).toBe("no-store");

    mockTenant(doctor);
    const invalidFormat = await GET(
      new NextRequest(`http://localhost/api/v1/patients/${patientId}/export?format=xml`),
      { params: Promise.resolve({ id: patientId }) },
    );
    expect(invalidFormat.status).toBe(422);
  });
});
