"use client";

import { useRouter } from "next/navigation";
import { ChevronDownIcon } from "@/components/ui/icons";
import { SubNav } from "@/components/ui/sub-nav";
import { ADMIN_SECTION, ADMIN_SECTION_ORDER, type AdminSectionKey } from "./admin-sections";

const ITEMS = ADMIN_SECTION_ORDER.map((key) => ({
  href: ADMIN_SECTION[key].href,
  label: ADMIN_SECTION[key].title,
}));

export interface AdminSectionNavProps {
  readonly current: AdminSectionKey;
}

/**
 * The sections of Administração: a vertical SubNav down the side from 1024 px, and a native
 * select above the content below that (every section is one choice away on a phone). Only one
 * of them is displayed at a time; the links carry `aria-current="page"` for the current route.
 */
export function AdminSectionNav({ current }: AdminSectionNavProps) {
  const router = useRouter();
  return (
    <div>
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
      <div className="hidden lg:block">
        <SubNav label="Seções da administração" items={ITEMS} orientation="vertical" />
      </div>
    </div>
  );
}
