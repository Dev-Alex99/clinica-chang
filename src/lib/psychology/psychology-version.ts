import { PsychologyRecordConflictError } from "./psychology-errors";

/** The version a client last saw of a psychology draft (optimistic lock). */
export interface PsychologyExpectedVersion {
  /** The draft's `updatedAt` the client loaded or last saved. */
  readonly expectedUpdatedAt?: string | undefined;
  /** The tab that sent the request: its own later saves never count as a conflict when saving. */
  readonly editorId?: string | undefined;
}

interface VersionedRecord {
  readonly id: string;
  readonly updatedAt: Date;
  readonly lastEditorId: string | null;
}

const MESSAGES = {
  save: "Este registro foi alterado em outra janela ou dispositivo. Copie seu texto e recarregue a página.",
  sign: "Este registro foi alterado em outra janela ou dispositivo e não foi assinado. Recarregue a página, revise o texto e assine novamente.",
} as const;

/**
 * Refuses with 409 when the draft changed since the client's version. A save from the same tab
 * (`editorId`) passes, because that tab already shows its own text; a signature never does: the
 * psychologist signs exactly the version she reviewed (ticket fiabilidad/02).
 */
export function assertPsychologyRecordVersion(
  existing: VersionedRecord,
  expected: PsychologyExpectedVersion,
  action: keyof typeof MESSAGES,
): void {
  if (
    expected.expectedUpdatedAt === undefined ||
    Date.parse(expected.expectedUpdatedAt) === existing.updatedAt.getTime()
  ) {
    return;
  }
  if (action === "save" && expected.editorId !== undefined) {
    if (expected.editorId === existing.lastEditorId) {
      return;
    }
  }
  throw new PsychologyRecordConflictError(
    `Psychology record ${existing.id} changed since it was loaded`,
    MESSAGES[action],
  );
}
