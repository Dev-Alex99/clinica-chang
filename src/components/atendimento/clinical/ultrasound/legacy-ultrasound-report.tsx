import type { SpecialtyPayload, UltrassonografiaPayload } from "@/lib/clinical/clinical-schemas";
import { specialtyPayloadLinesPtBr } from "@/lib/clinical/specialty-payload-text";
import { EncounterAttachmentsReadOnly } from "./encounter-attachments";
import { LegacyUltrasoundEditor } from "./legacy-ultrasound-editor";

interface LegacyUltrasoundReportProps {
  readonly encounterId: string;
  readonly payload: UltrassonografiaPayload;
  /** A signed record, or one the actor may not edit. */
  readonly disabled: boolean;
  readonly onChange: (next: SpecialtyPayload) => void;
}

/**
 * A report written before spec 04 (USG v1, free regions). Signed, it is shown as it was signed; a
 * draft open at the deploy keeps its v1 editor (spec 04, D5). Either way the encounter's files
 * (images and PDFs attached before the report images existed) stay listed.
 */
export function LegacyUltrasoundReport({
  encounterId,
  payload,
  disabled,
  onChange,
}: LegacyUltrasoundReportProps) {
  const lines = specialtyPayloadLinesPtBr(payload);
  return (
    <div className="space-y-3">
      <p className="rounded-lg border border-neutral-200 bg-primary-50/60 px-3 py-2 text-xs text-neutral-900">
        {disabled
          ? "Laudo no formato anterior aos tipos de exame: exibido como foi registrado, somente leitura."
          : "Rascunho no formato anterior aos tipos de exame: conclua-o neste formato."}
      </p>
      {disabled ? (
        <ul className="space-y-1 text-sm text-neutral-900">
          {lines.map((line, index) => (
            // The lines never reorder, and two findings may read the same.
            <li key={`${String(index)}-${line}`}>{line}</li>
          ))}
        </ul>
      ) : (
        <LegacyUltrasoundEditor payload={payload} onChange={onChange} />
      )}
      <EncounterAttachmentsReadOnly encounterId={encounterId} />
    </div>
  );
}
