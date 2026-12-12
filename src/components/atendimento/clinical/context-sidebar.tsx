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
import type { KeyboardEvent, Ref } from "react";
import type { BiologicalSex } from "@/db/schema/enums";
import { Button } from "@/components/ui/button";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/ui/icons";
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

/** The keys that move the selection along the tablist (the `Tabs` pattern of `ui/tabs`). */
const KEY_TARGET: Readonly<Record<string, (current: number) => number>> = {
  ArrowRight: (current) => current + 1,
  ArrowLeft: (current) => current - 1,
  Home: () => 0,
  End: () => TABS.length - 1,
};

/** The `Tabs` look of `ui/tabs` (underline, sentence case), 12 px below `xl` so four tabs fit. */
const TAB_CLASS =
  "relative inline-flex h-11 shrink-0 items-center gap-1 px-2 text-xs xl:text-sm 2xl:px-3 font-medium whitespace-nowrap text-neutral-600 hover:text-neutral-900 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600 aria-selected:text-primary-700 aria-selected:after:absolute aria-selected:after:inset-x-1.5 aria-selected:after:bottom-0 aria-selected:after:border-b-2 aria-selected:after:border-primary-600";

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

/** A tab's count, read by a screen reader as "Exames (2)". */
function TabCount({ count }: { readonly count: number }) {
  return (
    <span className="inline-flex min-w-5 items-center justify-center rounded-full border border-neutral-200 bg-neutral-100 px-1 text-xs font-medium tabular-nums text-neutral-700">
      <span className="sr-only">(</span>
      {count}
      <span className="sr-only">)</span>
    </span>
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
  const [opened, setOpened] = useState<ReadonlySet<ContextSidebarTab>>(
    () => new Set<ContextSidebarTab>(["history", "documents"]),
  );
  const [counts, setCounts] = useState<Readonly<Record<ContextSidebarTab, number | null>>>({
    history: null,
    exams: null,
    documents: null,
    evolution: null,
  });
  const [examRefreshKey, setExamRefreshKey] = useState(0);
  const tabRefs = useRef(new Map<ContextSidebarTab, HTMLButtonElement>());

  const selectTab = useCallback((tab: ContextSidebarTab): void => {
    setActiveTab(tab);
    setOpened((previous) => (previous.has(tab) ? previous : new Set([...previous, tab])));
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

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const move = KEY_TARGET[event.key];
    if (move === undefined) {
      return;
    }
    event.preventDefault();
    const current = TABS.findIndex(({ tab }) => tab === activeTab);
    const next = TABS[(move(current) + TABS.length) % TABS.length];
    if (next !== undefined) {
      selectTab(next.tab);
      tabRefs.current.get(next.tab)?.focus();
    }
  }

  const tabDomId = (tab: ContextSidebarTab): string => `${id}-tab-${tab}`;
  const panelDomId = (tab: ContextSidebarTab): string => `${id}-panel-${tab}`;

  function panelProps(tab: ContextSidebarTab) {
    return {
      id: panelDomId(tab),
      role: "tabpanel",
      "aria-labelledby": tabDomId(tab),
      hidden: activeTab !== tab,
    } as const;
  }

  return (
    <aside
      ref={asideRef}
      id={id}
      aria-label="Contexto clínico, exames e documentos"
      className={`min-w-0 overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-xs lg:sticky lg:top-[calc(var(--app-header-h)+var(--encounter-header-h,10rem)+1rem)] lg:col-span-5 xl:col-span-4 lg:max-h-[calc(100dvh-var(--app-header-h)-var(--encounter-header-h,10rem)-2rem)] lg:overflow-y-auto ${
        collapsed ? "lg:hidden" : ""
      }`}
    >
      <div className="sticky top-0 z-10 flex items-center gap-1 border-b border-neutral-200 bg-white pr-2">
        <div
          role="tablist"
          aria-label="Painel lateral do atendimento"
          onKeyDown={handleTabKeyDown}
          className="flex min-w-0 flex-1 overflow-x-auto"
        >
          {TABS.map(({ tab, label }) => {
            const count = counts[tab];
            const isSelected = activeTab === tab;
            return (
              <button
                key={tab}
                ref={(element) => {
                  if (element === null) tabRefs.current.delete(tab);
                  else tabRefs.current.set(tab, element);
                }}
                id={tabDomId(tab)}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls={opened.has(tab) ? panelDomId(tab) : undefined}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => {
                  selectTab(tab);
                }}
                className={TAB_CLASS}
              >
                {label}
                {count !== null && (
                  <>
                    {" "}
                    <TabCount count={count} />
                  </>
                )}
              </button>
            );
          })}
        </div>
        <div className="hidden shrink-0 lg:block">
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
      </div>

      <div {...panelProps("history")}>
        <HistoryPanel
          patientId={patientId}
          currentEncounterId={encounterId}
          onCountChange={handleHistoryCountChange}
        />
      </div>

      {opened.has("exams") && (
        <div {...panelProps("exams")}>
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
      )}

      {opened.has("documents") && (
        <div {...panelProps("documents")}>
          <DocumentsPanel
            ref={documentsRef}
            encounterId={encounterId}
            patientId={patientId}
            primaryCid10Code={primaryCid10Code}
            specialtyPayload={specialtyPayload}
            onCountChange={handleDocumentsCountChange}
          />
        </div>
      )}

      {opened.has("evolution") && (
        <div {...panelProps("evolution")}>
          <EvolutionPanel patientId={patientId} growthPatient={growthPatient} />
        </div>
      )}
    </aside>
  );
});
