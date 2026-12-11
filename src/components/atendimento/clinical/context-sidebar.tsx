"use client";

import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Ref } from "react";
import type { BiologicalSex } from "@/db/schema/enums";
import { DocumentsPanel } from "./documents-panel";
import type { DocumentsPanelHandle } from "./documents-panel";
import { useDraftField } from "./draft-store";
import type { DraftStore } from "./draft-store";
import { EvolutionPanel } from "./evolution/evolution-panel";
import { ExamsPanel } from "./exams-panel";
import { HistoryPanel } from "./history-panel";
import type { MedicalDocumentType } from "./template-strip";

type ContextSidebarTab = "history" | "exams" | "documents" | "evolution";

const TABS: readonly { readonly tab: ContextSidebarTab; readonly label: string }[] = [
  { tab: "history", label: "Histórico" },
  { tab: "exams", label: "Exames" },
  { tab: "documents", label: "Documentos" },
  { tab: "evolution", label: "Evolução" },
];

/** Where the focus lands when a shortcut starts a document; the type selector otherwise. */
const DOCUMENT_FOCUS_SELECTOR: Partial<Record<MedicalDocumentType, string>> = {
  PRESCRIPTION: '[aria-label="Buscar medicamento no catálogo"]',
  EXAM_REQUEST: '[aria-label="Buscar exame no catálogo"]',
};

export interface ContextSidebarHandle {
  /** Shows the documents tab with a new document of `type` and focuses its first field. */
  readonly openDocument: (type: MedicalDocumentType) => void;
}

interface ContextSidebarProps {
  readonly ref?: Ref<ContextSidebarHandle>;
  /** Lets the "Recolher painel" button point at the sidebar it collapses. */
  readonly id: string;
  readonly store: DraftStore;
  readonly patientId: string;
  /** With the sex, what the growth curves of "Evolução" read (spec 04, D6). */
  readonly patientBirthDate: string;
  readonly patientSex: BiologicalSex;
  readonly encounterId: string;
  readonly clinicalRecordId: string | null;
  /** From `lg` up the sidebar is hidden; its panels stay mounted and keep their unsaved work. */
  readonly collapsed: boolean;
  readonly canInsertToSoap: boolean;
  /** Must be stable: the sidebar is memoized and must not re-render while the doctor types. */
  readonly onInsertToSoap: (formattedText: string) => void;
}

/** History, exams, documents and the evolution of observations beside the prontuário. */
export const ContextSidebar = memo(function ContextSidebar({
  ref,
  id,
  store,
  patientId,
  patientBirthDate,
  patientSex,
  encounterId,
  clinicalRecordId,
  collapsed,
  canInsertToSoap,
  onInsertToSoap,
}: ContextSidebarProps) {
  const primaryCid10Code = useDraftField(store, "primaryCid10Code");
  const growthPatient = useMemo(
    () => ({ birthDate: patientBirthDate, sex: patientSex }),
    [patientBirthDate, patientSex],
  );
  const specialtyPayload = useDraftField(store, "specialtyPayload");

  const [activeTab, setActiveTab] = useState<ContextSidebarTab>("history");
  const [counts, setCounts] = useState<Readonly<Record<ContextSidebarTab, number | null>>>({
    history: null,
    exams: null,
    documents: null,
    evolution: null,
  });
  const [examRefreshKey, setExamRefreshKey] = useState(0);
  // "Evolução" mounts (and fetches) the first time it is opened, then stays mounted (spec 04, D3).
  const [evolutionOpened, setEvolutionOpened] = useState(false);

  const handleHistoryCountChange = useCallback((count: number): void => {
    setCounts((previous) => ({ ...previous, history: count }));
  }, []);
  const handleExamsCountChange = useCallback((count: number): void => {
    setCounts((previous) => ({ ...previous, exams: count }));
  }, []);
  // A new or cancelled document may be an exam request: the exams list is fetched again.
  const documentsCountRef = useRef<number | null>(null);
  const handleDocumentsCountChange = useCallback((count: number): void => {
    const previous = documentsCountRef.current;
    documentsCountRef.current = count;
    if (previous !== null && previous !== count) {
      setExamRefreshKey((key) => key + 1);
    }
    setCounts((current) => ({ ...current, documents: count }));
  }, []);
  const asideRef = useRef<HTMLElement | null>(null);
  const documentsRef = useRef<DocumentsPanelHandle | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ readonly type: MedicalDocumentType } | null>(
    null,
  );
  useImperativeHandle(ref, () => ({
    openDocument: (type) => {
      setActiveTab("documents");
      documentsRef.current?.selectType(type);
      setFocusRequest({ type });
    },
  }));
  // Runs after the panel rendered the chosen document's fields.
  useEffect(() => {
    if (focusRequest === null) {
      return;
    }
    const aside = asideRef.current;
    const selector = DOCUMENT_FOCUS_SELECTOR[focusRequest.type];
    const target =
      (selector === undefined ? null : aside?.querySelector<HTMLElement>(selector)) ??
      aside?.querySelector<HTMLElement>("#doc-type");
    target?.focus();
  }, [focusRequest]);

  const handleInsertToSoap = useCallback(
    (formattedText: string): void => {
      if (canInsertToSoap) {
        onInsertToSoap(formattedText);
      }
    },
    [canInsertToSoap, onInsertToSoap],
  );

  return (
    <aside
      ref={asideRef}
      id={id}
      aria-label="Contexto clínico, exames e documentos"
      className={`overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-2xs lg:sticky lg:top-56 lg:col-span-4 lg:max-h-[calc(100vh-15rem)] lg:overflow-y-auto ${
        collapsed ? "lg:hidden" : ""
      }`}
    >
      <div
        role="tablist"
        aria-label="Painel lateral do atendimento"
        className="sticky top-0 z-10 grid grid-cols-4 gap-1 border-b border-neutral-200 bg-neutral-50 p-1"
      >
        {TABS.map(({ tab, label }) => {
          const count = counts[tab];
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              onClick={() => {
                setActiveTab(tab);
                if (tab === "evolution") {
                  setEvolutionOpened(true);
                }
              }}
              className={`rounded-xl px-2 py-2 text-xs font-semibold transition-colors ${
                activeTab === tab
                  ? "bg-primary-600 text-white shadow-2xs"
                  : "text-neutral-900 hover:bg-primary-50"
              }`}
            >
              {label}
              {count !== null ? ` (${count})` : ""}
            </button>
          );
        })}
      </div>

      <div className={activeTab === "history" ? "block" : "hidden"}>
        <HistoryPanel
          patientId={patientId}
          currentEncounterId={encounterId}
          onCountChange={handleHistoryCountChange}
        />
      </div>

      <div className={activeTab === "exams" ? "block" : "hidden"}>
        <ExamsPanel
          patientId={patientId}
          encounterId={encounterId}
          clinicalRecordId={clinicalRecordId}
          refreshKey={examRefreshKey}
          canInsertToSoap={canInsertToSoap}
          onInsertToSoap={handleInsertToSoap}
          onCountChange={handleExamsCountChange}
        />
      </div>

      <div className={activeTab === "documents" ? "block" : "hidden"}>
        <DocumentsPanel
          ref={documentsRef}
          encounterId={encounterId}
          patientId={patientId}
          primaryCid10Code={primaryCid10Code}
          specialtyPayload={specialtyPayload}
          onCountChange={handleDocumentsCountChange}
        />
      </div>

      {evolutionOpened && (
        <div className={activeTab === "evolution" ? "block" : "hidden"}>
          <EvolutionPanel patientId={patientId} growthPatient={growthPatient} />
        </div>
      )}
    </aside>
  );
});
