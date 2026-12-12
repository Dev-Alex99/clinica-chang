import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

/**
 * The real routes answer an invalid body with a pt-BR 422 (qa 06/05). The tenant context is the
 * only stand-in: both routes validate the body before they reach a service or the database.
 */
vi.mock("@/lib/auth/tenant-context", () => ({
  requireTenantContext: async () => ({
    ok: true,
    actor: {
      userId: "0193a1b2-0000-7000-8000-0000000000f1",
      roles: ["ADMIN", "DOCTOR"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    },
    scope: {},
  }),
}));

const RECORD_ID = "0193a1b2-0000-7000-8000-0000000000a1";

function patchRequest(path: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

interface ValidationErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details: readonly { readonly path: string; readonly message: string }[];
  };
}

async function validationErrorOf(response: Response): Promise<ValidationErrorBody["error"]> {
  expect(response.status).toBe(422);
  const body: unknown = await response.json();
  if (
    typeof body !== "object" ||
    body === null ||
    !("error" in body) ||
    typeof body.error !== "object" ||
    body.error === null
  ) {
    throw new Error("expected an error envelope");
  }
  const { error } = body;
  const message = "message" in error && typeof error.message === "string" ? error.message : "";
  const rawDetails = "details" in error && Array.isArray(error.details) ? error.details : [];
  const details = rawDetails.flatMap((detail: unknown) =>
    typeof detail === "object" &&
    detail !== null &&
    "path" in detail &&
    typeof detail.path === "string" &&
    "message" in detail &&
    typeof detail.message === "string"
      ? [{ path: detail.path, message: detail.message }]
      : [],
  );
  const code = "code" in error && typeof error.code === "string" ? error.code : "";
  return { code, message, details };
}

describe("the server refuses invalid data with pt-BR messages", () => {
  it("answers a record PATCH with a systolic pressure of 999 with a 422 naming the field in pt-BR", async () => {
    const { PATCH } = await import("@/app/api/v1/clinical-records/[id]/route");

    const response = await PATCH(
      patchRequest(`/api/v1/clinical-records/${RECORD_ID}`, {
        vitalSigns: { bpSystolic: 999 },
      }),
      { params: Promise.resolve({ id: RECORD_ID }) },
    );

    const error = await validationErrorOf(response);
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(error.details).toContainEqual({
      path: "vitalSigns.bpSystolic",
      message: "PA Sistólica (mmHg): informe um valor menor ou igual a 350.",
    });
  });

  it("refuses to save the clinic CNPJ 11.111.111/1111-11 with «CNPJ inválido.»", async () => {
    const { PATCH } = await import("@/app/api/v1/admin/settings/route");

    const response = await PATCH(
      patchRequest("/api/v1/admin/settings", {
        displayName: "Clínica Alfa",
        legalName: "Clínica Alfa Serviços Médicos Ltda",
        cnpj: "11.111.111/1111-11",
        cnes: "1234567",
        addressStreet: "Rua Roque Reinaldo",
        city: "Pau Brasil",
        verificationPrefix: "ALF",
      }),
    );

    const error = await validationErrorOf(response);
    expect(error.message).toBe("CNPJ inválido.");
    expect(error.details).toEqual([{ path: "cnpj", message: "CNPJ inválido." }]);
  });

  it("refuses a CNES that is not 7 digits", async () => {
    const { PATCH } = await import("@/app/api/v1/admin/settings/route");

    const response = await PATCH(
      patchRequest("/api/v1/admin/settings", {
        displayName: "Clínica Alfa",
        legalName: "Clínica Alfa Serviços Médicos Ltda",
        cnpj: "51.534.778/0001-11",
        cnes: "12345",
        addressStreet: "Rua Roque Reinaldo",
        city: "Pau Brasil",
        verificationPrefix: "ALF",
      }),
    );

    const error = await validationErrorOf(response);
    expect(error.message).toBe("O CNES deve ter 7 dígitos.");
  });
});
