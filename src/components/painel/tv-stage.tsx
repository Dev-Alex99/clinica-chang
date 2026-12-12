import type { ReactNode } from "react";
import type { TvClock } from "./tv-format";

export interface TvStageProps {
  /** Left of the header: the CuraDesk lockup before pairing, the clinic's name on air. */
  readonly brand: ReactNode;
  /** `null` until the first tick on the client, so the server never renders a stale second. */
  readonly clock: TvClock | null;
  readonly footer: ReactNode;
  readonly children: ReactNode;
}

/**
 * The TV's frame at 1920×1080 (and down to 1280×720): the dark Acolhida ground, a soft jade light
 * from above, the Bahia clock in the header and a thin footer. Built from the palette tokens only.
 */
export function TvStage({ brand, clock, footer, children }: TvStageProps) {
  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-neutral-950 bg-[radial-gradient(ellipse_at_top,var(--color-primary-950)_0%,var(--color-neutral-950)_70%)] text-neutral-50 select-none selection:bg-accent selection:text-neutral-950">
      <div
        aria-hidden="true"
        className="animate-tv-ambient-breathe pointer-events-none absolute -top-56 left-1/2 h-[30rem] w-[60rem] -translate-x-1/2 rounded-full bg-primary-500/15 blur-3xl"
      />

      <header className="relative z-10 flex shrink-0 items-center justify-between gap-8 px-10 pt-7 pb-5 2xl:px-14 2xl:pt-10">
        <div className="min-w-0">{brand}</div>
        <div className="shrink-0 text-right">
          <p className="text-3xl leading-none font-semibold text-neutral-50 tabular-nums 2xl:text-4xl">
            {clock?.time ?? " "}
          </p>
          <p className="mt-2 text-base text-neutral-300 2xl:text-lg">{clock?.dateLabel ?? " "}</p>
        </div>
      </header>

      {children}

      <footer className="relative z-10 flex shrink-0 items-center justify-between gap-6 px-10 py-4 text-sm text-neutral-400 2xl:px-14 2xl:py-6">
        {footer}
      </footer>
    </div>
  );
}
