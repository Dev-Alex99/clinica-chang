"use client";

import Image from "next/image";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { useConfirm } from "@/components/ui/use-confirm";
import { compressReportImage } from "./compress-report-image";
import {
  fetchReportImages,
  removeReportImage,
  saveReportImageArrangement,
  uploadReportImages,
} from "./report-images-api";
import type { ReportImage } from "./report-images-api";

interface UltrasoundReportImagesProps {
  /** `null` until the draft is saved: images belong to a record. */
  readonly clinicalRecordId: string | null;
  readonly disabled: boolean;
}

interface EditableImage extends ReportImage {
  readonly captionText: string;
}

const MAX_FILES_PER_UPLOAD = 12;
const BUTTON_CLASS =
  "rounded-lg border border-primary-300 bg-white px-2 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-40";

function editable(images: readonly ReportImage[]): EditableImage[] {
  return images.map((image) => ({ ...image, captionText: image.caption ?? "" }));
}

function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (item !== undefined) {
    next.splice(to, 0, item);
  }
  return next;
}

/**
 * The images of the ultrasound report (spec 04, D8): several uploaded at once (compressed in the
 * browser), ordered with "move up/down" buttons, captioned and chosen for the laudo PDF, then saved
 * as one arrangement. A draft's image can be removed (review N4): it leaves the report at once,
 * and the arrangement not yet saved keeps its other changes. The signature freezes them; the
 * server says so (`frozen`).
 */
export function UltrasoundReportImages({
  clinicalRecordId,
  disabled,
}: UltrasoundReportImagesProps) {
  const [images, setImages] = useState<readonly EditableImage[]>([]);
  const [frozen, setFrozen] = useState(false);
  const [maxInPdf, setMaxInPdf] = useState(8);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputId = useId();
  const listLabelId = useId();
  const { confirm, confirmDialog } = useConfirm();

  const load = useCallback(async (recordId: string): Promise<void> => {
    const result = await fetchReportImages(recordId);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setImages(editable(result.data.images));
    setFrozen(result.data.frozen);
    setMaxInPdf(result.data.maxReportImages);
    setDirty(false);
  }, []);

  useEffect(() => {
    if (clinicalRecordId !== null) {
      void load(clinicalRecordId);
    }
  }, [clinicalRecordId, load]);

  if (clinicalRecordId === null) {
    return (
      <section className="rounded-lg border border-neutral-200 bg-neutral-50 p-4">
        <h4 className="text-xs font-bold uppercase tracking-wide text-primary-700">
          Imagens do laudo
        </h4>
        <p className="mt-1 text-xs text-neutral-900/70">
          Salve o rascunho do laudo para adicionar imagens.
        </p>
      </section>
    );
  }
  const recordId = clinicalRecordId;
  const readOnly = frozen || disabled;
  const includedCount = images.filter((image) => image.includeInReport).length;

  function update(index: number, change: Partial<EditableImage>): void {
    setImages((current) =>
      current.map((image, at) => (at === index ? { ...image, ...change } : image)),
    );
    setDirty(true);
  }

  function move(index: number, to: number): void {
    if (readOnly || to < 0 || to >= images.length) {
      return;
    }
    setImages((current) => moved(current, index, to));
    setDirty(true);
    setAnnouncement(`Imagem movida para a posição ${String(to + 1)} de ${String(images.length)}.`);
  }

  async function handleFiles(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const selected = Array.from(event.target.files ?? []);
    if (selected.length === 0) {
      return;
    }
    setError(null);
    if (selected.length > MAX_FILES_PER_UPLOAD) {
      setError(`Envie no máximo ${String(MAX_FILES_PER_UPLOAD)} imagens por vez.`);
      return;
    }
    setBusy(true);
    try {
      const compressed: File[] = [];
      for (const file of selected) {
        compressed.push(await compressReportImage(file));
      }
      const result = await uploadReportImages(recordId, compressed);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setImages((current) => [...current, ...editable(result.data)]);
      setAnnouncement(`${String(result.data.length)} imagens adicionadas ao laudo.`);
    } finally {
      setBusy(false);
      if (fileInputRef.current !== null) {
        fileInputRef.current.value = "";
      }
    }
  }

  async function remove(image: EditableImage, n: string): Promise<void> {
    const confirmed = await confirm({
      title: `Remover a imagem ${n} do laudo?`,
      message: `A imagem ${image.fileName} sai do laudo e não poderá voltar a ele.`,
      confirmLabel: "Remover imagem",
    });
    if (!confirmed) {
      return;
    }
    setBusy(true);
    setError(null);
    const result = await removeReportImage(recordId, image.id);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setImages((current) => current.filter((item) => item.id !== image.id));
    setAnnouncement(`Imagem ${n} removida do laudo.`);
  }

  async function save(): Promise<void> {
    setBusy(true);
    setError(null);
    const result = await saveReportImageArrangement(
      recordId,
      images.map((image) => ({
        id: image.id,
        caption: image.captionText.trim().length === 0 ? null : image.captionText.trim(),
        includeInReport: image.includeInReport,
      })),
    );
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setImages(editable(result.data.images));
    setDirty(false);
    setAnnouncement("Organização das imagens salva.");
  }

  return (
    <section
      className="rounded-lg border border-neutral-200 bg-neutral-50 p-4"
      aria-labelledby={listLabelId}
    >
      {confirmDialog}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4
            id={listLabelId}
            className="text-xs font-bold uppercase tracking-wide text-primary-700"
          >
            Imagens do laudo
          </h4>
          <p className="text-xs text-neutral-900/70">
            {`${String(includedCount)} de ${String(maxInPdf)} imagens no PDF do laudo`}
          </p>
        </div>
        {!readOnly && (
          <div>
            <input
              ref={fileInputRef}
              id={inputId}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp"
              disabled={busy}
              onChange={(event) => {
                void handleFiles(event);
              }}
              className="sr-only"
            />
            <label
              htmlFor={inputId}
              className={`inline-flex cursor-pointer items-center rounded-lg bg-primary-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-primary-700 ${
                busy ? "pointer-events-none opacity-60" : ""
              }`}
            >
              Adicionar imagens
            </label>
          </div>
        )}
      </div>

      {frozen && (
        <p className="mt-2 text-xs text-neutral-900/80">
          Laudo assinado: as imagens não podem mais ser alteradas.
        </p>
      )}
      {error !== null && (
        <p
          role="alert"
          className="mt-2 rounded-lg border border-danger-300 bg-danger-50 px-3 py-2 text-xs text-danger-800"
        >
          {error}
        </p>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>

      {images.length === 0 ? (
        <p className="mt-3 text-xs text-neutral-900/80">Nenhuma imagem no laudo.</p>
      ) : (
        <ol aria-label="Imagens do laudo" className="mt-3 grid gap-2">
          {images.map((image, index) => {
            const n = String(index + 1);
            const atLimit = !image.includeInReport && includedCount >= maxInPdf;
            return (
              <li
                key={image.id}
                className="flex flex-wrap items-start gap-3 rounded-lg border border-neutral-200 bg-white p-2.5"
              >
                {/* Unoptimized: a patient's image never goes through the image optimizer's cache. */}
                <Image
                  unoptimized
                  src={`/api/v1/attachments/${encodeURIComponent(image.attachmentId)}`}
                  alt={`Imagem ${n} do laudo`}
                  loading="lazy"
                  decoding="async"
                  width={96}
                  height={72}
                  className="h-[72px] w-24 rounded-md bg-neutral-900 object-contain"
                />
                <div className="flex min-w-48 flex-1 flex-col gap-1.5">
                  <p className="truncate text-xs font-semibold text-neutral-900">
                    {image.fileName}
                  </p>
                  <label className="flex flex-col gap-0.5 text-xs text-neutral-900/80">
                    {`Legenda da imagem ${n}`}
                    <input
                      type="text"
                      maxLength={300}
                      disabled={readOnly}
                      value={image.captionText}
                      onChange={(event) => {
                        update(index, { captionText: event.target.value });
                      }}
                      className="rounded-md border border-neutral-300 px-2 py-1 text-xs text-neutral-900"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-neutral-900">
                    <input
                      type="checkbox"
                      checked={image.includeInReport}
                      disabled={readOnly || atLimit}
                      onChange={(event) => {
                        update(index, { includeInReport: event.target.checked });
                      }}
                    />
                    {`Incluir imagem ${n} no PDF`}
                  </label>
                </div>
                {!readOnly && (
                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      className={BUTTON_CLASS}
                      aria-disabled={index === 0}
                      onClick={() => {
                        move(index, index - 1);
                      }}
                    >
                      <span aria-hidden="true">↑</span>
                      <span className="sr-only">{`Mover imagem ${n} para cima`}</span>
                    </button>
                    <button
                      type="button"
                      className={BUTTON_CLASS}
                      aria-disabled={index === images.length - 1}
                      onClick={() => {
                        move(index, index + 1);
                      }}
                    >
                      <span aria-hidden="true">↓</span>
                      <span className="sr-only">{`Mover imagem ${n} para baixo`}</span>
                    </button>
                    <button
                      type="button"
                      className={BUTTON_CLASS}
                      disabled={busy}
                      onClick={() => {
                        void remove(image, n);
                      }}
                    >
                      <span aria-hidden="true">Remover</span>
                      <span className="sr-only">{`Remover imagem ${n} do laudo`}</span>
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {!readOnly && images.length > 0 && (
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            disabled={!dirty || busy}
            onClick={() => {
              void save();
            }}
            className="rounded-lg bg-primary-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50"
          >
            Salvar organização das imagens
          </button>
        </div>
      )}
    </section>
  );
}
