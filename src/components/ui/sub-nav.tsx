"use client";

import { AppLink } from "./app-link";
import { usePathname } from "next/navigation";

export interface SubNavItem {
  readonly href: string;
  readonly label: string;
}

export interface SubNavProps {
  /** The navigation's accessible name ("Recepção", "Administração"). */
  readonly label: string;
  readonly items: readonly SubNavItem[];
  /**
   * `horizontal` (default): a row of underlined links under a page title. `vertical`: a list
   * down the side of an area with many sections (Administração).
   */
  readonly orientation?: "horizontal" | "vertical";
  /**
   * Query parameters every link carries, so changing view keeps the state that lives in the URL
   * (the agenda's `?data=&profissional=`). Empty values are left out.
   */
  readonly query?: Readonly<Record<string, string>>;
}

const LINK_CLASS = {
  horizontal:
    "relative inline-flex h-10 items-center px-3 text-sm font-medium whitespace-nowrap text-neutral-600 hover:text-neutral-900 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600 aria-[current=page]:text-primary-700 aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-2 aria-[current=page]:after:bottom-0 aria-[current=page]:after:border-b-2 aria-[current=page]:after:border-primary-600 pointer-coarse:h-11",
  vertical:
    "flex min-h-9 items-center rounded-md px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600 aria-[current=page]:bg-primary-50 aria-[current=page]:text-primary-800 pointer-coarse:min-h-11",
} as const;

function withQuery(href: string, query: Readonly<Record<string, string>> | undefined): string {
  if (query === undefined) return href;
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value.length > 0));
  const search = params.toString();
  return search.length > 0 ? `${href}?${search}` : href;
}

/** The item for the current route: an exact match, or the longest href the path sits under. */
function currentHref(pathname: string, items: readonly SubNavItem[]): string | undefined {
  return items
    .filter((item) => pathname === item.href || pathname.startsWith(`${item.href}/`))
    .reduce<string | undefined>(
      (best, item) => (best === undefined || item.href.length > best.length ? item.href : best),
      undefined,
    );
}

/**
 * Sections of one area that live at their own URLs (Recepção › Agenda). Links with
 * `aria-current="page"`, never `role="tab"`: changing the URL is navigation. Panels that share
 * one URL use Tabs instead.
 */
export function SubNav({ label, items, orientation = "horizontal", query }: SubNavProps) {
  const pathname = usePathname();
  const current = currentHref(pathname, items);
  const isVertical = orientation === "vertical";
  return (
    <nav aria-label={label} className={isVertical ? undefined : "-mb-px overflow-x-auto"}>
      <ul
        className={isVertical ? "flex flex-col gap-0.5" : "flex gap-1 border-b border-neutral-200"}
      >
        {items.map((item) => {
          const isCurrent = item.href === current;
          return (
            <li key={item.href}>
              <AppLink
                href={withQuery(item.href, query)}
                aria-current={isCurrent ? "page" : undefined}
                className={LINK_CLASS[orientation]}
              >
                {item.label}
              </AppLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
