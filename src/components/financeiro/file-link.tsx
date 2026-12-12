import type { ReactNode } from "react";

/*
 * A link to a file the API serves (CSV, receipt PDF) with the look of a secondary or ghost
 * Button. `ButtonLink` is a Next.js `<Link>`, which would try a client-side navigation to an API
 * route, so files keep a plain `<a>` with the same classes as `src/components/ui/button.tsx`.
 */
const BASE =
  "inline-flex items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap " +
  "transition-colors pointer-coarse:min-h-11 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600";

const LOOK = {
  secondary:
    "h-10 px-4 text-sm border border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-100 active:bg-neutral-200",
  ghost:
    "h-8 px-3 text-sm bg-transparent text-neutral-700 hover:bg-neutral-100 active:bg-neutral-200",
} as const;

export interface FileLinkProps {
  readonly href: string;
  readonly look: keyof typeof LOOK;
  /** `download` saves the file; `open` shows it in a new tab (a PDF). */
  readonly mode: "download" | "open";
  readonly icon?: ReactNode;
  /** The accessible name when the visible label is not enough on its own. */
  readonly "aria-label"?: string;
  readonly children: ReactNode;
}

export function FileLink({
  href,
  look,
  mode,
  icon,
  children,
  "aria-label": ariaLabel,
}: FileLinkProps) {
  return (
    <a
      href={href}
      aria-label={ariaLabel}
      className={`${BASE} ${LOOK[look]}`}
      {...(mode === "download"
        ? { download: true }
        : { target: "_blank", rel: "noopener noreferrer" })}
    >
      {icon}
      {children}
    </a>
  );
}
