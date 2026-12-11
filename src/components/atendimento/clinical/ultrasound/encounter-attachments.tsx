"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import { attachmentListResponseSchema } from "../api-schemas";
import { formatDateTimeBahia, formatFileSize } from "../types";
import type { AttachmentDto } from "../types";

export interface EncounterAttachments {
  readonly attachments: readonly AttachmentDto[];
  readonly isLoading: boolean;
  readonly reload: () => Promise<void>;
}

/** Every file stored for the encounter (`GET /api/v1/attachments?encounterId=…`), of any type. */
export function useEncounterAttachments(encounterId: string): EncounterAttachments {
  const [attachments, setAttachments] = useState<readonly AttachmentDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const reload = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    try {
      const response = await apiFetch(
        `/api/v1/attachments?encounterId=${encodeURIComponent(encounterId)}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        },
      );
      if (!response.ok) {
        return;
      }
      const parsed = attachmentListResponseSchema.safeParse(
        await response.json().catch(() => null),
      );
      if (parsed.success) {
        setAttachments(parsed.data.data);
      }
    } catch {
      // The list is a convenience: a failed load leaves the report usable.
    } finally {
      setIsLoading(false);
    }
  }, [encounterId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { attachments, isLoading, reload };
}

/** Files as a grid of name, size and date, each opening in a new tab. */
export function AttachmentLinkList({
  attachments,
}: {
  readonly attachments: readonly AttachmentDto[];
}) {
  return (
    <ul className="mt-3 grid gap-2 sm:grid-cols-2">
      {attachments.map((item) => (
        <li
          key={item.id}
          className="flex items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-3 py-2.5"
        >
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-neutral-900">{item.fileName}</p>
            <p className="text-[11px] text-neutral-500">
              {formatFileSize(item.sizeBytes)} • {formatDateTimeBahia(item.createdAt)}
            </p>
          </div>
          <a
            href={`/api/v1/attachments/${item.id}`}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Visualizar ${item.fileName}`}
            className="shrink-0 rounded-lg border border-primary-300 bg-primary-50 px-2.5 py-1.5 text-xs font-semibold text-primary-700 hover:bg-primary-200/50 hover:text-neutral-900"
          >
            Visualizar
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * Every file of the encounter, read-only: the images and PDFs a report of before spec 04 attached
 * to the encounter, which have no place among the report images of the current laudo.
 */
export function EncounterAttachmentsReadOnly({ encounterId }: { readonly encounterId: string }) {
  const { attachments, isLoading } = useEncounterAttachments(encounterId);
  return (
    <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
      <h4 className="text-xs font-bold uppercase tracking-wide text-primary-700">
        Imagens e anexos do atendimento
      </h4>
      {isLoading ? (
        <p className="mt-3 text-xs text-neutral-900/80">Carregando anexos...</p>
      ) : attachments.length === 0 ? (
        <p className="mt-3 text-xs text-neutral-900/80">
          Nenhum anexo enviado para este atendimento.
        </p>
      ) : (
        <AttachmentLinkList attachments={attachments} />
      )}
    </div>
  );
}
