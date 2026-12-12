"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDownIcon } from "@/components/ui/icons";
import { ADMIN_SECTION, ADMIN_SECTION_ORDER, type AdminSectionKey } from "./admin-sections";

export interface AdminSectionNavProps {
  readonly current: AdminSectionKey;
}

/**
 * The sections of Administração: a list of links down the side from 1024 px, and a native
 * select above the content below that (every section is one choice away on a phone). Both are
 * navigation between URLs, so the current link carries `aria-current="page"`.
 */
export function AdminSectionNav({ current }: AdminSectionNavProps) {
  const router = useRouter();
  return (
    <nav aria-label="Seções da administração">
      <div className="relative lg:hidden">
        <label htmlFor="admin-section-select" className="sr-only">
          Seção
        </label>
        <select
          id="admin-section-select"
          value={ADMIN_SECTION[current].href}
          onChange={(event) => {
            router.push(event.target.value);
          }}
          className="block h-10 w-full appearance-none rounded-md border border-neutral-300 bg-white pr-9 pl-3 text-sm font-medium text-neutral-900 focus-visible:border-primary-600 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-600 pointer-coarse:h-11"
        >
          {ADMIN_SECTION_ORDER.map((key) => (
            <option key={key} value={ADMIN_SECTION[key].href}>
              {ADMIN_SECTION[key].title}
            </option>
          ))}
        </select>
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-neutral-600">
          <ChevronDownIcon />
        </span>
      </div>
      <ul className="hidden flex-col gap-0.5 lg:flex">
        {ADMIN_SECTION_ORDER.map((key) => (
          <li key={key}>
            <Link
              href={ADMIN_SECTION[key].href}
              aria-current={key === current ? "page" : undefined}
              className="flex min-h-9 items-center rounded-md px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600 aria-[current=page]:bg-primary-50 aria-[current=page]:text-primary-800"
            >
              {ADMIN_SECTION[key].title}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
