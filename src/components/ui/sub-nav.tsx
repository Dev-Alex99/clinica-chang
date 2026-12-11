"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export interface SubNavItem {
  readonly href: string;
  readonly label: string;
}

export interface SubNavProps {
  /** The navigation's accessible name ("Recepção", "Administração"). */
  readonly label: string;
  readonly items: readonly SubNavItem[];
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
export function SubNav({ label, items }: SubNavProps) {
  const pathname = usePathname();
  const current = currentHref(pathname, items);
  return (
    <nav aria-label={label} className="-mb-px overflow-x-auto">
      <ul className="flex gap-1 border-b border-neutral-200">
        {items.map((item) => {
          const isCurrent = item.href === current;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={isCurrent ? "page" : undefined}
                className="relative inline-flex h-10 items-center px-3 text-sm font-medium whitespace-nowrap text-neutral-600 hover:text-neutral-900 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600 aria-[current=page]:text-primary-700 aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-2 aria-[current=page]:after:bottom-0 aria-[current=page]:after:border-b-2 aria-[current=page]:after:border-primary-600 pointer-coarse:h-11"
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
