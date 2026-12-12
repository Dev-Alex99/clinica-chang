import { DocumentIcon, LockIcon } from "@/components/ui/icons";

/*
 * Small sketches for the tour steps that happen inside an encounter, where the tour has no real
 * element to show without opening a patient. They carry the product's vocabulary, never data.
 */

const SKETCH = "rounded-md border border-neutral-200 bg-neutral-50 p-3";
const LINE = "h-1.5 rounded-full bg-neutral-200";

/** The SOAP note: four labelled blocks with blank lines. */
export function SoapPreview() {
  const sections = ["Subjetivo", "Objetivo", "Avaliação", "Plano"] as const;
  return (
    <div className={`${SKETCH} grid grid-cols-2 gap-2`}>
      {sections.map((section, index) => (
        <div key={section} className="flex flex-col gap-1.5 rounded-md bg-white p-2">
          <span className="text-xs font-medium text-primary-800">{section}</span>
          <span className={`${LINE} w-full`} />
          <span className={`${LINE} ${index % 2 === 0 ? "w-2/3" : "w-4/5"}`} />
        </div>
      ))}
    </div>
  );
}

/** The documents an encounter issues. */
export function DocumentsPreview() {
  const documents = ["Receita", "Atestado", "Pedido de exames", "Laudo"] as const;
  return (
    <ul className={`${SKETCH} flex flex-wrap gap-2`}>
      {documents.map((document) => (
        <li
          key={document}
          className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-800"
        >
          <DocumentIcon size="sm" />
          {document}
        </li>
      ))}
    </ul>
  );
}

/** The closing action and its shortcut, as the encounter shows them. */
export function SignPreview() {
  return (
    <div className={`${SKETCH} flex flex-wrap items-center justify-center gap-2`}>
      <span className="inline-flex h-8 items-center rounded-md bg-primary-600 px-3 text-sm font-medium text-white">
        Assinar e finalizar
      </span>
      <kbd className="rounded-sm border border-neutral-200 bg-white px-1.5 font-mono text-xs text-neutral-600">
        Ctrl Shift Enter
      </kbd>
    </div>
  );
}

/** The confidentiality mark of the psychology record, as the queue shows it. */
export function PsychologyPreview() {
  return (
    <div className={`${SKETCH} flex flex-col items-start gap-2`}>
      <span className="inline-flex items-center gap-1 rounded-full border border-accent-200 bg-accent-50 px-2 py-0.5 text-xs font-medium text-accent-800">
        <LockIcon size="sm" />
        Sigilo psicológico (CRP)
      </span>
      <span className={`${LINE} w-full`} />
      <span className={`${LINE} w-3/4`} />
    </div>
  );
}
