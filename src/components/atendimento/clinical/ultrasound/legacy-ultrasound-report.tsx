import type { UltrassonografiaPayload } from "@/lib/clinical/clinical-schemas";
import { specialtyPayloadLinesPtBr } from "@/lib/clinical/specialty-payload-text";

/**
 * A report written before spec 04 (USG v1, free regions), shown as it was signed. The v1 editor
 * was replaced by the exam-definition report (D8); a v1 record is read and exported unchanged.
 */
export function LegacyUltrasoundReport({ payload }: { readonly payload: UltrassonografiaPayload }) {
  const lines = specialtyPayloadLinesPtBr(payload);
  return (
    <div className="space-y-2">
      <p className="rounded-lg border border-[#C3E7EC] bg-[#E6F6F8]/60 px-3 py-2 text-xs text-[#263547]">
        Laudo no formato anterior aos tipos de exame: exibido como foi registrado, somente leitura.
      </p>
      <ul className="space-y-1 text-sm text-[#263547]">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}
