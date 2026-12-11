import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { UltrasoundAttachments } from "./ultrasound-attachments";

const PATIENT_ID = "0193a1b2-0000-7000-8000-000000000002";
const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-000000000001";
const RECORD_ID = "0193a1b2-0000-7000-8000-000000000003";
const REPORT_IMAGE_ID = "0193a1b2-0000-7000-8000-0000000000b1";
const EARLIER_IMAGE_ID = "0193a1b2-0000-7000-8000-0000000000b2";
const PDF_ID = "0193a1b2-0000-7000-8000-0000000000b3";
const REMOVED_IMAGE_ID = "0193a1b2-0000-7000-8000-0000000000b4";

function attachmentDto(id: string, fileName: string, mimeType: string) {
  return {
    id,
    patientId: PATIENT_ID,
    encounterId: ENCOUNTER_ID,
    clinicalRecordId: RECORD_ID,
    category: "ULTRASOUND_IMAGE",
    fileName,
    mimeType,
    sizeBytes: 2048,
    sha256Checksum: "0".repeat(64),
    createdAt: "2026-11-30T14:00:00.000Z",
  };
}

const REPORT_IMAGES = {
  clinicalRecordId: RECORD_ID,
  frozen: false,
  maxReportImages: 8,
  images: [
    {
      id: "0193a1b2-0000-7000-8000-0000000000c1",
      attachmentId: REPORT_IMAGE_ID,
      position: 1,
      caption: null,
      includeInReport: true,
      fileName: "corte-laudo.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 2048,
      createdAt: "2026-12-11T14:00:00.000Z",
    },
  ],
  removedAttachmentIds: [REMOVED_IMAGE_ID],
};

describe("ultrasound attachments of a v2 report", () => {
  it("keeps images attached before the report images existed reachable, apart from the PDFs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input) => {
        const url = String(input);
        const data = url.startsWith("/api/v1/attachments")
          ? [
              attachmentDto(REPORT_IMAGE_ID, "corte-laudo.jpg", "image/jpeg"),
              attachmentDto(EARLIER_IMAGE_ID, "figado-antes-do-deploy.png", "image/png"),
              attachmentDto(PDF_ID, "pedido-medico.pdf", "application/pdf"),
              attachmentDto(REMOVED_IMAGE_ID, "foto-errada.jpg", "image/jpeg"),
            ]
          : url.endsWith("/images")
            ? REPORT_IMAGES
            : null;
        return new Response(JSON.stringify({ data }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    render(
      <UltrasoundAttachments
        patientId={PATIENT_ID}
        encounterId={ENCOUNTER_ID}
        clinicalRecordId={RECORD_ID}
      />,
    );

    const earlier = await screen.findByRole("region", { name: "Imagens anteriores" });
    expect(
      within(earlier)
        .getByRole("link", { name: "Visualizar figado-antes-do-deploy.png" })
        .getAttribute("href"),
    ).toBe(`/api/v1/attachments/${EARLIER_IMAGE_ID}`);
    expect(within(earlier).queryByRole("link", { name: "Visualizar corte-laudo.jpg" })).toBeNull();
    // An image removed from the report is not offered back as an earlier one (review N4).
    expect(screen.queryByRole("link", { name: "Visualizar foto-errada.jpg" })).toBeNull();
    expect(screen.getByRole("link", { name: "Visualizar pedido-medico.pdf" })).toBeDefined();
  });
});
