import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInClinic, TEST_CLINIC_NAME } from "@/test/render-in-clinic";
import type { ConsentTermDto } from "./api-schemas";
import { ConsentTermsSection } from "./consent-terms-section";

const PATIENT_ID = "0193a1b2-0000-7000-8000-000000000002";
const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-000000000003";
const BLOCKED_ID = "0193a1b2-0000-7000-8000-0000000000c1";
const REISSUED_ID = "0193a1b2-0000-7000-8000-0000000000c2";
const REISSUE_URL = `/api/v1/consents/${BLOCKED_ID}/reissue`;

function term(overrides: Partial<ConsentTermDto>): ConsentTermDto {
  return {
    id: BLOCKED_ID,
    patientId: PATIENT_ID,
    encounterId: ENCOUNTER_ID,
    templateKey: "ALERGOLOGIA_PRICK_TEST",
    title: "Termo de Consentimento para Teste Cutâneo",
    status: "BLOCKED",
    signerName: null,
    signerRole: null,
    signerIdentityVerified: null,
    expiresAt: "2026-12-11T12:00:00.000Z",
    signedAt: null,
    createdAt: "2026-12-10T12:00:00.000Z",
    isSuperseded: false,
    ...overrides,
  };
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** In-memory stand-in for the consents API; `reissue` answers the reissue POST. */
function fakeConsentsApi(reissue: () => Response) {
  let terms: ConsentTermDto[] = [term({})];
  const reissueCalls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === `/api/v1/consents?patientId=${PATIENT_ID}` && init?.method === "GET") {
        return json({ data: terms }, 200);
      }
      if (url === REISSUE_URL && init?.method === "POST") {
        reissueCalls.push(url);
        const response = reissue();
        if (response.status === 201) {
          terms = [term({ id: REISSUED_ID, status: "PENDING" }), ...terms];
        }
        return response;
      }
      return new Response(null, { status: 404 });
    }),
  );
  return { reissueCalls };
}

async function openSection(): Promise<void> {
  renderInClinic(
    <ConsentTermsSection
      patientId={PATIENT_ID}
      encounterId={ENCOUNTER_ID}
      specialty="ALERGOLOGIA"
    />,
  );
  await userEvent.click(await screen.findByRole("button", { name: /Termos de Consentimento/ }));
  await screen.findByText("Bloqueado (identidade não confirmada)");
}

describe("ConsentTermsSection", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reissues a blocked term and shows the new signing link alongside the blocked one", async () => {
    const api = fakeConsentsApi(() =>
      json(
        {
          data: {
            consent: term({ id: REISSUED_ID, status: "PENDING" }),
            token: "novo-token",
            path: "/termo/novo-token",
          },
        },
        201,
      ),
    );
    await openSection();

    await userEvent.click(screen.getByRole("button", { name: "Gerar novo link" }));

    expect(api.reissueCalls).toEqual([REISSUE_URL]);
    await screen.findByText("Link de assinatura pronto");
    screen.getByText(`${window.location.origin}/termo/novo-token`);
    const whatsApp = new URL(
      screen.getByRole("link", { name: "WhatsApp" }).getAttribute("href") ?? "",
    );
    expect(whatsApp.searchParams.get("text")).toContain(`da ${TEST_CLINIC_NAME}:`);
    const list = screen.getByRole("list");
    await within(list).findByText("Pendente");
    within(list).getByText("Bloqueado (identidade não confirmada)");
  });

  it("shows the API's pt-BR message when the reissue is refused", async () => {
    fakeConsentsApi(() =>
      json(
        {
          error: {
            code: "CONSENT_TERM_NOT_BLOCKED",
            message:
              "Só é possível gerar um novo link para termos bloqueados por tentativas inválidas.",
          },
        },
        409,
      ),
    );
    await openSection();

    await userEvent.click(screen.getByRole("button", { name: "Gerar novo link" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Só é possível gerar um novo link para termos bloqueados por tentativas inválidas.",
    );
    expect(screen.queryByText("Link de assinatura pronto")).toBeNull();
  });
});
