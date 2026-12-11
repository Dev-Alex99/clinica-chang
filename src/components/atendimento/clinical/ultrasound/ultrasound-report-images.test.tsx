import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { UltrasoundReportImages } from "./ultrasound-report-images";

const RECORD_ID = "0193a1b2-0000-7000-8000-0000000000aa";
const PATH = `/api/v1/clinical-records/${RECORD_ID}/images`;

function image(n: number, includeInReport = true, caption: string | null = null) {
  return {
    id: `0193a1b2-0000-7000-8000-00000000010${String(n)}`,
    attachmentId: `0193a1b2-0000-7000-8000-00000000020${String(n)}`,
    position: n,
    caption,
    includeInReport,
    fileName: `corte-${String(n)}.jpg`,
    mimeType: "image/jpeg",
    sizeBytes: 200_000,
    createdAt: "2026-12-11T12:00:00.000Z",
  };
}

interface Call {
  readonly method: string;
  readonly body: BodyInit | null | undefined;
}

function stubApi(initial: { frozen: boolean; images: ReturnType<typeof image>[] }): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const method = init?.method ?? "GET";
      calls.push({ method, body: init?.body });
      expect(String(input)).toBe(PATH);
      const listing = { clinicalRecordId: RECORD_ID, maxReportImages: 8, ...initial };
      if (method === "POST") {
        return Response.json({ data: [image(3)] }, { status: 201 });
      }
      if (method === "PUT") {
        return Response.json({ data: listing });
      }
      return Response.json({ data: listing });
    }),
  );
  return calls;
}

describe("images of the ultrasound report (spec 04, D8)", () => {
  it("reorders, captions and chooses the images for the PDF, then saves the arrangement", async () => {
    const user = userEvent.setup();
    const calls = stubApi({ frozen: false, images: [image(1), image(2, false)] });
    render(<UltrasoundReportImages clinicalRecordId={RECORD_ID} disabled={false} />);

    await screen.findByRole("img", { name: "Imagem 1 do laudo" });
    expect(screen.getByText("1 de 8 imagens no PDF do laudo")).toBeDefined();
    const save = screen.getByRole("button", { name: "Salvar organização das imagens" });
    expect(save).toHaveProperty("disabled", true);

    await user.click(screen.getByRole("button", { name: "Mover imagem 2 para cima" }));
    expect(screen.getByRole("status").textContent).toBe("Imagem movida para a posição 1 de 2.");
    const items = within(screen.getByRole("list", { name: "Imagens do laudo" })).getAllByRole("listitem");
    expect(within(items[0] ?? document.body).getByText("corte-2.jpg")).toBeDefined();

    await user.click(screen.getByRole("checkbox", { name: "Incluir imagem 1 no PDF" }));
    await user.type(screen.getByRole("textbox", { name: "Legenda da imagem 1" }), "Rim direito");
    await user.click(save);

    const put = calls.find((call) => call.method === "PUT");
    expect(JSON.parse(String(put?.body))).toEqual({
      images: [
        { id: image(2).id, caption: "Rim direito", includeInReport: true },
        { id: image(1).id, caption: null, includeInReport: true },
      ],
    });
  });

  it("uploads several images at once and lists them after the others", async () => {
    const user = userEvent.setup();
    const calls = stubApi({ frozen: false, images: [image(1), image(2)] });
    render(<UltrasoundReportImages clinicalRecordId={RECORD_ID} disabled={false} />);
    await screen.findByRole("img", { name: "Imagem 2 do laudo" });

    const files = [new File(["a"], "a.jpg", { type: "image/jpeg" }), new File(["b"], "b.png", { type: "image/png" })];
    await user.upload(screen.getByLabelText("Adicionar imagens"), files);

    await screen.findByRole("img", { name: "Imagem 3 do laudo" });
    const post = calls.find((call) => call.method === "POST");
    expect(post?.body instanceof FormData ? post.body.getAll("files").length : 0).toBe(2);
  });

  it("shows a signed report's images read-only", async () => {
    stubApi({ frozen: true, images: [image(1, true, "Fígado")] });
    render(<UltrasoundReportImages clinicalRecordId={RECORD_ID} disabled={false} />);

    await screen.findByText("Laudo assinado: as imagens não podem mais ser alteradas.");
    expect(screen.queryByLabelText("Adicionar imagens")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Legenda da imagem 1" })).toHaveProperty("disabled", true);
    expect(screen.queryByRole("button", { name: "Salvar organização das imagens" })).toBeNull();
  });

  it("asks to save the draft before adding images", () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>());
    render(<UltrasoundReportImages clinicalRecordId={null} disabled={false} />);

    expect(screen.getByText("Salve o rascunho do laudo para adicionar imagens.")).toBeDefined();
  });
});
