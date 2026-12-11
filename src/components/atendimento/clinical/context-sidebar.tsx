"use client";

import { memo, useCallback, useRef, useState } from "react";
import { DocumentsPanel } from "./documents-panel";
import { useDraftField } from "./draft-store";
import type { DraftStore } from "./draft-store";
import { ExamsPanel } from "./exams-panel";
import { HistoryPanel } from "./history-panel";

type ContextSidebarTab = "history" | "exams" | "documents";

const TABS: readonly { readonly tab: ContextSidebarTab; readonly label: string }[] = [
  { tab: "history", label: "Histórico" },
  { tab: "exams", label: "Exames" },
  { tab: "documents", label: "Documentos" },
];

interface ContextSidebarProps {
  /** Lets the "Recolher painel" button point at the sidebar it collapses. */
  readonly id: string;
  readonly store: DraftStore;
  readonly patientId: string;
  readonly encounterId: string;
  readonly clinicalRecordId: string | null;
  /** From `lg` up the sidebar is hidden; its panels stay mounted and keep their unsaved work. */
  readonly collapsed: boolean;
  readonly canInsertToSoap: boolean;
  /** Must be stable: the sidebar is memoized and must not re-render while the doctor types. */
  readonly onInsertToSoap: (formattedText: string) => void;
}

/** History, exams and documents beside the prontuário. */
export const ContextSidebar = memo(function ContextSidebar({
  id,
  store,
  patientId,
  encounterId,
  clinicalRecordId,
  collapsed,
  canInsertToSoap,
  onInsertToSoap,
}: ContextSidebarProps) {
  const primaryCid10Code = useDraftField(store, "primaryCid10Code");
  const specialtyPayload = useDraftField(store, "specialtyPayload");

  const [activeTab, setActiveTab] = useState<ContextSidebarTab>("history");
  const [counts, setCounts] = useState<Readonly<Record<ContextSidebarTab, number | null>>>({
    history: null,
    exams: null,
    documents: null,
  });
  const [examRefreshKey, setExamRefreshKey] = useState(0);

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
      id={id}
      aria-label="Contexto clínico, exames e documentos"
      className={`overflow-hidden rounded-2xl border border-[#C3E7EC] bg-white shadow-2xs lg:sticky lg:top-56 lg:col-span-4 lg:max-h-[calc(100vh-15rem)] lg:overflow-y-auto ${
        collapsed ? "lg:hidden" : ""
      }`}
    >
      <div
        role="tablist"
        aria-label="Painel lateral do atendimento"
        className="sticky top-0 z-10 grid grid-cols-3 gap-1 border-b border-[#C3E7EC] bg-[#F4FAFB] p-1"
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
              }}
              className={`rounded-xl px-2 py-2 text-xs font-semibold transition-colors ${
                activeTab === tab
                  ? "bg-[#263547] text-white shadow-2xs"
                  : "text-[#263547] hover:bg-[#E6F6F8]"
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
          encounterId={encounterId}
          patientId={patientId}
          primaryCid10Code={primaryCid10Code}
          specialtyPayload={specialtyPayload}
          onCountChange={handleDocumentsCountChange}
        />
      </div>
    </aside>
  );
});
