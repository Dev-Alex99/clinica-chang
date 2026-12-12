"use client";

import { useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { StatusBadge } from "./status-badge";

export interface TabItem {
  /** Stable key, also part of the tab's DOM id. */
  readonly id: string;
  readonly label: string;
  readonly content: ReactNode;
  /** How many items the panel lists, after the label ("Exames (2)"); `null` while unknown. */
  readonly count?: number | null;
  /** Classes for this tab's panel, such as its column span in `panelsClassName`'s grid. */
  readonly panelClassName?: string;
}

/**
 * - `page`: tabs over a page's or a panel's content; the panel brings 16 px above it.
 * - `sidebar`: a narrow column that scrolls. The tab row sticks to its top, the labels drop to
 *   12 px below `xl` so four tabs fit at 1024 px, and each panel brings its own padding.
 */
export type TabsVariant = "page" | "sidebar";

export interface TabsProps {
  /** The tablist's accessible name. */
  readonly label: string;
  readonly tabs: readonly TabItem[];
  /**
   * The selected tab, when the owner selects tabs too (a shortcut that opens one). Pass it with
   * `onSelect`; without it the Tabs keep their own selection, starting on the first tab.
   */
  readonly selectedId?: string;
  /** Called with the tab the user picks (click, arrows, Home, End). */
  readonly onSelect?: (id: string) => void;
  /**
   * - `selected` (default): only the selected panel is mounted, so a panel's work starts when
   *   it is opened and stops when another one is.
   * - `visited`: a panel mounts when first opened and then stays mounted while hidden, so its
   *   requests and whatever was typed in it survive a switch.
   */
  readonly mount?: "selected" | "visited";
  /** With `mount="visited"`, panels mounted from the start (their data must be ready early). */
  readonly preload?: readonly string[];
  readonly variant?: TabsVariant;
  /** An action at the end of the tab row, outside the tablist (an icon-only Button). */
  readonly trailing?: ReactNode;
  /**
   * From this width the tab row hides and every panel shows at once, side by side in
   * `panelsClassName` (Início: the queue and the inbox are columns on a wide screen and tabs on
   * a tablet). Every panel stays mounted, so nothing reloads when the window crosses the width.
   */
  readonly splitFrom?: "xl";
  /** Classes for the element that holds the panels (a grid, with `splitFrom`). */
  readonly panelsClassName?: string;
}

const ROW_CLASS: Readonly<Record<TabsVariant, string>> = {
  page: "flex items-center gap-1 border-b border-neutral-200",
  sidebar: "sticky top-0 z-10 flex items-center gap-1 border-b border-neutral-200 bg-white pr-2",
};

const TABLIST_CLASS: Readonly<Record<TabsVariant, string>> = {
  page: "flex min-w-0 flex-1 gap-1 overflow-x-auto",
  sidebar: "flex min-w-0 flex-1 overflow-x-auto",
};

const TAB_BASE =
  "relative inline-flex shrink-0 items-center gap-1 font-medium whitespace-nowrap text-neutral-600 hover:text-neutral-900 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600 aria-selected:text-primary-700 aria-selected:after:absolute aria-selected:after:bottom-0 aria-selected:after:border-b-2 aria-selected:after:border-primary-600";

const TAB_CLASS: Readonly<Record<TabsVariant, string>> = {
  page: `${TAB_BASE} h-10 px-3 text-sm aria-selected:after:inset-x-2 pointer-coarse:h-11`,
  sidebar: `${TAB_BASE} h-11 px-2 text-xs xl:text-sm 2xl:px-3 aria-selected:after:inset-x-1.5`,
};

const PANEL_CLASS: Readonly<Record<TabsVariant, string>> = {
  page: "pt-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600",
  sidebar:
    "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600",
};

/** With `splitFrom="xl"`: the tab row only below xl, and no gap above the columns from xl up. */
const SPLIT_ROW_CLASS = "xl:hidden";
const SPLIT_PANEL_CLASS = "min-w-0 xl:pt-0";
const SPLIT_HIDDEN_CLASS = "max-xl:hidden";

/**
 * Panels that share one URL (for sections with their own URL, use SubNav). One Tab stop;
 * selection follows the arrow keys, Home and End.
 */
export function Tabs({
  label,
  tabs,
  selectedId: controlledId,
  onSelect,
  mount = "selected",
  preload = [],
  variant = "page",
  trailing,
  splitFrom,
  panelsClassName,
}: TabsProps) {
  const isSplit = splitFrom === "xl";
  const baseId = useId();
  const [ownSelectedId, setOwnSelectedId] = useState(tabs[0]?.id);
  const selectedId = controlledId ?? ownSelectedId;
  const selected = tabs.find((tab) => tab.id === selectedId) ?? tabs[0];
  const [visited, setVisited] = useState<ReadonlySet<string>>(
    () => new Set(selected === undefined ? preload : [...preload, selected.id]),
  );
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());

  // A tab selected by the owner counts as visited too: record it while rendering.
  if (mount === "visited" && selected !== undefined && !visited.has(selected.id)) {
    setVisited(new Set([...visited, selected.id]));
  }

  const tabDomId = (id: string): string => `${baseId}-tab-${id}`;
  const panelDomId = (id: string): string => `${baseId}-panel-${id}`;
  const isMounted = (id: string): boolean =>
    isSplit || id === selected?.id || (mount === "visited" && visited.has(id));

  /** A split panel hides with a class, not `hidden`, so it shows again from `splitFrom` up. */
  function panelClass(tab: TabItem): string {
    const classes = [PANEL_CLASS[variant]];
    if (isSplit) classes.push(SPLIT_PANEL_CLASS);
    if (isSplit && tab.id !== selected?.id) classes.push(SPLIT_HIDDEN_CLASS);
    if (tab.panelClassName !== undefined) classes.push(tab.panelClassName);
    return classes.join(" ");
  }

  function select(id: string): void {
    setOwnSelectedId(id);
    onSelect?.(id);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const current = tabs.findIndex((tab) => tab.id === selected?.id);
    const target: Readonly<Record<string, number>> = {
      ArrowRight: current + 1,
      ArrowLeft: current - 1,
      Home: 0,
      End: tabs.length - 1,
    };
    const index = target[event.key];
    if (index === undefined) return;
    event.preventDefault();
    const tab = tabs[(index + tabs.length) % tabs.length];
    if (tab === undefined) return;
    select(tab.id);
    tabRefs.current.get(tab.id)?.focus();
  }

  const panels = tabs.map((tab) =>
    isMounted(tab.id) ? (
      <div
        key={tab.id}
        id={panelDomId(tab.id)}
        role="tabpanel"
        aria-labelledby={tabDomId(tab.id)}
        hidden={!isSplit && tab.id !== selected?.id}
        tabIndex={0}
        className={panelClass(tab)}
      >
        {tab.content}
      </div>
    ) : null,
  );

  return (
    <div>
      <div className={isSplit ? `${ROW_CLASS[variant]} ${SPLIT_ROW_CLASS}` : ROW_CLASS[variant]}>
        <div
          role="tablist"
          aria-label={label}
          onKeyDown={onKeyDown}
          className={TABLIST_CLASS[variant]}
        >
          {tabs.map((tab) => {
            const isSelected = tab.id === selected?.id;
            return (
              <button
                key={tab.id}
                ref={(element) => {
                  if (element === null) tabRefs.current.delete(tab.id);
                  else tabRefs.current.set(tab.id, element);
                }}
                id={tabDomId(tab.id)}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls={isMounted(tab.id) ? panelDomId(tab.id) : undefined}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => select(tab.id)}
                className={TAB_CLASS[variant]}
              >
                {tab.label}
                {tab.count === undefined || tab.count === null ? null : (
                  <>
                    {" "}
                    <StatusBadge kind="count" count={tab.count} />
                  </>
                )}
              </button>
            );
          })}
        </div>
        {trailing === undefined ? null : <div className="shrink-0">{trailing}</div>}
      </div>
      {panelsClassName === undefined ? panels : <div className={panelsClassName}>{panels}</div>}
    </div>
  );
}
