"use client";

import Link from "next/link";
import { Fragment } from "react";
import { InboxCountBadge } from "@/components/atendimento/home/inbox-count-badge";
import { preloadPatientSearch } from "@/components/shared/patient-search-palette";
import { isCurrentEntry } from "./app-navigation";
import type { NavEntry, NavGroup } from "./app-navigation";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600";

/** Bar entries: the current one in deep jade with a 2 px jade underline, as in SubNav. */
const BAR_ENTRY =
  `relative inline-flex h-9 items-center rounded-md px-3 text-sm font-medium whitespace-nowrap ` +
  `text-neutral-700 transition-colors hover:bg-neutral-100 hover:text-neutral-900 ${FOCUS} ` +
  "aria-[current=page]:text-primary-700 aria-[current=page]:after:absolute " +
  "aria-[current=page]:after:inset-x-3 aria-[current=page]:after:-bottom-px " +
  "aria-[current=page]:after:border-b-2 aria-[current=page]:after:border-primary-600";

/** Drawer rows: 44 px targets, the current one on a jade tint. */
const DRAWER_ENTRY =
  `flex min-h-11 w-full items-center rounded-md px-3 text-left text-base font-medium ` +
  `text-neutral-800 transition-colors hover:bg-neutral-100 ${FOCUS} ` +
  "aria-[current=page]:bg-primary-50 aria-[current=page]:font-semibold " +
  "aria-[current=page]:text-primary-800";

export interface NavigationEntriesProps {
  readonly entries: readonly NavEntry[];
  readonly pathname: string;
  readonly variant: "bar" | "drawer";
  readonly onSearch: () => void;
  /** Called after a link is followed (the drawer closes). */
  readonly onNavigate?: () => void;
}

/** The `<li>` items of a list of navigation entries. */
export function NavigationEntries({
  entries,
  pathname,
  variant,
  onSearch,
  onNavigate,
}: NavigationEntriesProps) {
  const className = variant === "bar" ? BAR_ENTRY : DRAWER_ENTRY;
  return entries.map((entry) => (
    <li key={`${entry.kind}-${entry.label}`}>
      {entry.kind === "search" ? (
        <button
          type="button"
          data-nav-label={entry.label}
          onPointerEnter={preloadPatientSearch}
          onFocus={preloadPatientSearch}
          onClick={onSearch}
          className={className}
        >
          {entry.label}
        </button>
      ) : (
        <Link
          href={entry.href}
          data-nav-label={entry.label}
          aria-current={isCurrentEntry(entry, pathname) ? "page" : undefined}
          onClick={() => {
            onNavigate?.();
          }}
          className={className}
        >
          {entry.label}
          {entry.showsInboxCount === true && <InboxCountBadge />}
        </Link>
      )}
    </li>
  ));
}

export interface BarNavigationProps {
  readonly groups: readonly NavGroup[];
  readonly pathname: string;
  readonly onSearch: () => void;
}

/** The app bar's one-row navigation from 1024 px, with a hairline between the two groups. */
export function BarNavigation({ groups, pathname, onSearch }: BarNavigationProps) {
  return (
    <nav aria-label="Principal" className="hidden min-w-0 lg:block">
      <ul className="flex items-center gap-0.5">
        {groups.map((group, index) => (
          <Fragment key={group.label}>
            {index > 0 && <li aria-hidden="true" className="mx-1.5 h-5 w-px bg-neutral-200" />}
            <NavigationEntries
              entries={group.entries}
              pathname={pathname}
              variant="bar"
              onSearch={onSearch}
            />
          </Fragment>
        ))}
      </ul>
    </nav>
  );
}
