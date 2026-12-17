"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { useLocalDraftCopy } from "@/lib/client/local-draft/use-local-draft-copy";
import type { DraftStore } from "./draft-store";
import { useDraftSnapshot } from "./draft-store";
import { draftFromLocalSnapshot } from "./local-draft-snapshot";
import { serializeDraft } from "./soap-draft";
import type { ClinicalRecordDto } from "./types";

const SAVED_AT_FORMAT = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Bahia",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

interface LocalDraftRecoveryProps {
  readonly store: DraftStore;
  readonly encounterId: string;
  /** The server's prontuário (`null`: not created yet). */
  readonly record: ClinicalRecordDto | null;
  /** The server's draft is loaded and editable. */
  readonly ready: boolean;
  /** The last save of the draft failed. */
  readonly saveFailed: boolean;
}

/**
 * Keeps an encrypted copy of the draft in this browser while the server cannot save it, and offers
 * it back when the encounter is opened again (ticket fiabilidad/01). Restoring is always the
 * doctor's choice; it replaces the text on screen, which is then saved like any edit.
 */
export function LocalDraftRecovery({
  store,
  encounterId,
  record,
  ready,
  saveFailed,
}: LocalDraftRecoveryProps) {
  const titleId = useId();
  const draft = useDraftSnapshot(store);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const { offer, restore, discard } = useLocalDraftCopy({
    recordKey: `clinical-encounter:${encounterId}`,
    snapshot: serializeDraft(draft),
    ready,
    isSigned: record?.status === "SIGNED",
    serverUpdatedAt: record?.updatedAt ?? null,
    saveFailed,
  });

  if (restoreFailed) {
    return (
      <p
        role="alert"
        className="rounded-lg border border-danger-300 bg-danger-50 px-4 py-3 text-sm"
      >
        Não foi possível recuperar o texto salvo neste computador.
      </p>
    );
  }
  if (offer === null) {
    return null;
  }

  return (
    <section
      aria-labelledby={titleId}
      className="rounded-lg border border-warning-300 bg-warning-50 px-4 py-3 text-sm text-warning-950"
    >
      <h2 id={titleId} className="font-bold">
        Texto não salvo encontrado neste computador
      </h2>
      <p className="mt-1">
        Há texto deste prontuário que não chegou ao servidor, guardado criptografado neste
        computador em {SAVED_AT_FORMAT.format(offer.savedAt)}.
      </p>
      {offer.isServerNewer && (
        <p className="mt-1 font-semibold">
          Atenção: o prontuário foi alterado depois desta cópia, em outra janela ou dispositivo.
          Recuperar substitui o texto que está na tela pelo texto guardado neste computador.
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          variant="primary"
          onClick={() => {
            const restored = draftFromLocalSnapshot(restore() ?? "");
            if (restored === null) {
              setRestoreFailed(true);
              discard();
              return;
            }
            store.replace(restored);
          }}
        >
          Recuperar texto não salvo
        </Button>
        <Button onClick={discard}>Descartar</Button>
      </div>
    </section>
  );
}
