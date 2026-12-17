import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { DocumentDownloadClient } from "./document-download-client";

const TOKEN = "tok_document";
const META_URL = `/api/public/documento/${TOKEN}`;
const DOWNLOAD_URL = `${META_URL}/download`;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fakeDocumentApi(meta: () => Response, download: () => Response): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === META_URL) return meta();
      if (url === DOWNLOAD_URL) return download();
      return jsonResponse({ error: { code: "NOT_FOUND", message: "Não encontrado." } }, 404);
    }),
  );
}

const readyMeta = () =>
  jsonResponse({
    data: {
      valid: true,
      clinicName: "Clínica Aurora",
      documentType: "PRESCRIPTION",
      title: "Receituário de uso contínuo",
      patientInitials: "M. V. S.",
      expiresAt: "2026-12-20T12:00:00.000Z",
    },
  });

describe("DocumentDownloadClient", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("explains an unusable link under the platform brand", async () => {
    fakeDocumentApi(
      () =>
        jsonResponse(
          {
            error: {
              code: "DOCUMENT_SHARE_UNAVAILABLE",
              message:
                "Este link de documento expirou, foi revogado ou atingiu o limite de tentativas.",
            },
          },
          410,
        ),
      () => jsonResponse({}, 500),
    );

    const { container } = render(
      <DocumentDownloadClient
        token={TOKEN}
        clinicName={null}
        privacyNoticeHref={null}
        platformName="CuraDesk"
      />,
    );

    await screen.findByRole("heading", { level: 1, name: "Documento indisponível" });
    screen.getByRole("img", { name: "CuraDesk" });
    screen.getByText(/Peça um novo envio do documento/);
    await expectNoSeriousAxeViolations(container);
  });

  it("asks for the CPF digits and flags a wrong answer only after the attempt", async () => {
    const mismatch = "Dígitos do CPF incorretos. Restam 4 tentativas.";
    fakeDocumentApi(readyMeta, () =>
      jsonResponse({ error: { code: "DOCUMENT_SHARE_PIN_MISMATCH", message: mismatch } }, 422),
    );

    const { container } = render(
      <DocumentDownloadClient
        token={TOKEN}
        clinicName="Clínica Aurora"
        privacyNoticeHref="/privacidade/clinica-aurora"
        platformName="CuraDesk"
      />,
    );

    await screen.findByRole("heading", { level: 1, name: "Receituário de uso contínuo" });
    expect(screen.getByRole("banner").textContent).toBe("Clínica Aurora");
    const digits = screen.getByLabelText("Últimos 4 dígitos do CPF");
    expect(digits.getAttribute("autocomplete")).toBe("off");
    expect(digits.getAttribute("inputmode")).toBe("numeric");
    expect(digits.getAttribute("aria-invalid")).toBeNull();
    await expectNoSeriousAxeViolations(container);

    await userEvent.type(digits, "12ab34");
    expect((digits as HTMLInputElement).value).toBe("1234");
    await userEvent.click(screen.getByRole("button", { name: "Baixar PDF" }));

    await screen.findByText(mismatch);
    expect(digits.getAttribute("aria-invalid")).toBe("true");
  });
});
