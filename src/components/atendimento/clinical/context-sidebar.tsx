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
import type { ReactNode, Ref } from "react";
import type { BiologicalSex } from "@/db/schema/enums";
import { Button } from "@/components/ui/button";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/ui/icons";
import { Tabs } from "@/components/ui/tabs";
import { DocumentsPanel } from "./documents-panel";
import type { DocumentsPanelHandle } from "./documents-panel";
import { useDraftField } from "./draft-store";
import type { DraftStore } from "./draft-store";
import { EvolutionPanel } from "./evolution/evolution-panel";
import { ExamsPanel } from "./exams-panel";
import { HistoryPanel } from "./history-panel";
import type { MedicalDocumentType } from "./template-strip";
import type { ClinicalRecordDto } from "./types";

type ContextSidebarTab = "history" | "exams" | "documents" | "evolution";

const TABS: readonly { readonly tab: ContextSidebarTab; readonly label: string }[] = [
  { tab: "history", label: "Histórico" },
  { tab: "exams", label: "Exames" },
  { tab: "documents", label: "Documentos" },
  { tab: "evolution", label: "Evolução" },
];

/**
 * Mounted on entry with the sidebar: the prescription's safety context and the doctor's favorites
 * must be ready when a medication is picked right after opening "Documentos", or `Alt+R`.
 */
const PRELOADED_TABS: readonly ContextSidebarTab[] = ["documents"];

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
  /** Lets the "Mostrar painel" button of the workspace point at the sidebar it shows again. */
  readonly id: string;
  readonly store: DraftStore;
  readonly patientId: string;
  /** With the sex, what the growth curves of "Evolução" read (spec 04, D6). */
  readonly patientBirthDate: string;
  readonly patientSex: BiologicalSex;
  readonly encounterId: string;
  readonly clinicalRecordId: string | null;
  /** The history shows this encounter's record: it reloads when the record is signed. */
  readonly clinicalRecordStatus: ClinicalRecordDto["status"] | null;
  /** From `lg` up the sidebar is hidden; its opened panels stay mounted and keep their work. */
  readonly collapsed: boolean;
  /** "Recolher painel" in the sidebar's header (from `lg` up). Must be stable, like the others. */
  readonly onCollapse: () => void;
  readonly canInsertToSoap: boolean;
  /** Must be stable: the sidebar is memoized and must not re-render while the doctor types. */
  readonly onInsertToSoap: (formattedText: string) => void;
}

/** Where the collapsed sidebar was (from `lg` up): "Recolher painel" lives in its header. */
export function ShowSidebarButton({
  sidebarId,
  onShow,
}: {
  readonly sidebarId: string;
  readonly onShow: () => void;
}) {
  return (
    <div className="-my-2 hidden justify-end lg:flex">
      <Button
        size="sm"
        variant="ghost"
        aria-controls={sidebarId}
        aria-expanded={false}
        icon={<ChevronLeftIcon />}
        onClick={onShow}
      >
        Mostrar painel
      </Button>
    </div>
  );
}

/**
 * History, exams, documents and the evolution of observations beside the prontuário. "Exames"
 * and "Evolução" mount (and fetch) the first time they are opened, then stay mounted (spec 05/10).
 * "Documentos" loads on entry with "Histórico": the prescription's safety context and the doctor's
 * favorites must be ready when a medication is picked right after opening the tab, or `Alt+R`.
 */
export const ContextSidebar = memo(function ContextSidebar({
  ref,
  id,
  store,
  patientId,
  patientBirthDate,
  patientSex,
  encounterId,
  clinicalRecordId,
  clinicalRecordStatus,
  collapsed,
  onCollapse,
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

  const selectTab = useCallback((tab: string): void => {
    const known = TABS.find((entry) => entry.tab === tab);
    if (known !== undefined) setActiveTab(known.tab);
  }, []);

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
  // A shortcut's document waits for the documents panel to mount, then for its fields to render.
  const [documentRequest, setDocumentRequest] = useState<{
    readonly type: MedicalDocumentType;
  } | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ readonly type: MedicalDocumentType } | null>(
    null,
  );
  useImperativeHandle(ref, () => ({
    openDocument: (type) => {
      selectTab("documents");
      setDocumentRequest({ type });
    },
  }));
  useEffect(() => {
    if (documentRequest === null) {
      return;
    }
    documentsRef.current?.selectType(documentRequest.type);
    setFocusRequest({ type: documentRequest.type });
  }, [documentRequest]);
  // Runs after the panel rendered the chosen document's fields.
  useEffect(() => {
    if (focusRequest === null) {
      return;
    }
    const aside = asideRef.current;
    const selector = DOCUMENT_FOCUS_SELECTOR[focusRequest.type];
    const target =
      (selector === undefined ? null : aside?.querySelector<HTMLElement>(selector)) ??
      aside?.querySelector<HTMLElement>('select[name="documentType"]');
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

  const panels: Readonly<Record<ContextSidebarTab, ReactNode>> = {
    history: (
      <HistoryPanel
        patientId={patientId}
        currentEncounterId={encounterId}
        refreshKey={clinicalRecordStatus ?? "NONE"}
        onCountChange={handleHistoryCountChange}
      />
    ),
    exams: (
      <ExamsPanel
        patientId={patientId}
        encounterId={encounterId}
        clinicalRecordId={clinicalRecordId}
        refreshKey={examRefreshKey}
        canInsertToSoap={canInsertToSoap}
        onInsertToSoap={handleInsertToSoap}
        onCountChange={handleExamsCountChange}
      />
    ),
    documents: (
      <DocumentsPanel
        ref={documentsRef}
        encounterId={encounterId}
        patientId={patientId}
        primaryCid10Code={primaryCid10Code}
        specialtyPayload={specialtyPayload}
        onCountChange={handleDocumentsCountChange}
      />
    ),
    evolution: <EvolutionPanel patientId={patientId} growthPatient={growthPatient} />,
  };

  return (
    <aside
      ref={asideRef}
      id={id}
      aria-label="Contexto clínico, exames e documentos"
      className={`min-w-0 overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-xs lg:sticky lg:top-[calc(var(--app-header-h)+var(--encounter-header-h,10rem)+1rem)] lg:col-span-5 xl:col-span-4 lg:max-h-[calc(100dvh-var(--app-header-h)-var(--encounter-header-h,10rem)-2rem)] lg:overflow-y-auto ${
        collapsed ? "lg:hidden" : ""
      }`}
    >
      <Tabs
        label="Painel lateral do atendimento"
        variant="sidebar"
        selectedId={activeTab}
        onSelect={selectTab}
        mount="visited"
        preload={PRELOADED_TABS}
        tabs={TABS.map(({ tab, label }) => ({
          id: tab,
          label,
          count: counts[tab],
          content: panels[tab],
        }))}
        trailing={
          <div className="hidden lg:block">
            <Button
              size="sm"
              variant="ghost"
              aria-controls={id}
              aria-expanded={!collapsed}
              icon={<ChevronRightIcon />}
              title="Recolher painel"
              onClick={onCollapse}
            >
              {/* Icon-only, so the four tabs keep the row at 1024 px; the name stays spoken. */}
              <span className="sr-only">Recolher painel</span>
            </Button>
          </div>
        }
      />
    </aside>
  );
});
