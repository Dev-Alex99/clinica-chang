import type { ReactNode } from "react";
import { CuraDeskLogo, CuraDeskMark } from "@/components/brand/curadesk-logo";

/**
 * Added to a `Field` control on these pages: phones zoom into inputs under 16 px, and the
 * patient fills these forms on a phone.
 */
export const TOUCH_CONTROL_TEXT = "pointer-coarse:text-base";

/** `sm` for a single short task (download), `md` for forms, `lg` for reading a term. */
export type PublicPageWidth = "sm" | "md" | "lg";

const WIDTH_CLASS: Readonly<Record<PublicPageWidth, string>> = {
  sm: "max-w-md",
  md: "max-w-xl",
  lg: "max-w-2xl",
};

export interface PublicPageShellProps {
  /** The clinic that issued the link; `null` when the link finds none (invalid or unknown). */
  readonly clinicName: string | null;
  /** `getPlatformName()`, read on the server. */
  readonly platformName: string;
  readonly width?: PublicPageWidth;
  /** The clinic's public privacy notice (`/privacidade/<slug>`), linked in the footer. */
  readonly privacyNoticeHref?: string | null;
  readonly children: ReactNode;
}

/**
 * Frame of the pages a patient opens from a link (pré-cadastro, documento, termo): the issuing
 * clinic heads the page in its own name, and the footer says the platform delivered it (spec 05,
 * decision D-B). With no clinic to name, the platform's own brand heads the page instead.
 */
export function PublicPageShell({
  clinicName,
  platformName,
  width = "md",
  privacyNoticeHref = null,
  children,
}: PublicPageShellProps) {
  const column = `mx-auto w-full ${WIDTH_CLASS[width]} px-4`;
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-neutral-200 bg-white">
        <div className={`${column} flex min-h-14 items-center py-3`}>
          {clinicName === null ? (
            <CuraDeskLogo className="h-8 w-auto" />
          ) : (
            <p className="font-display text-lg font-semibold tracking-[-0.015em] text-balance text-neutral-900">
              {clinicName}
            </p>
          )}
        </div>
      </header>
      <main className={`${column} flex-1 py-6 sm:py-10`}>{children}</main>
      {clinicName === null ? null : (
        <footer
          className={`${column} flex flex-wrap items-center gap-x-2 gap-y-1 pb-8 text-xs text-neutral-600`}
        >
          <CuraDeskMark tone="mono" className="h-4 w-4 text-neutral-500" decorative />
          <span>Enviado por meio do {platformName}</span>
          {privacyNoticeHref === null ? null : (
            <>
              <span aria-hidden="true">·</span>
              <a
                href={privacyNoticeHref}
                target="_blank"
                rel="noopener"
                className="text-neutral-700 underline underline-offset-2 hover:text-neutral-900"
              >
                Aviso de Privacidade
              </a>
            </>
          )}
        </footer>
      )}
    </div>
  );
}
