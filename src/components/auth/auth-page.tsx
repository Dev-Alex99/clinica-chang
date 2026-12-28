import { AppLink } from "@/components/ui/app-link";
import { useId } from "react";
import type { ReactNode } from "react";
import { CuraDeskLogo } from "@/components/brand/curadesk-logo";

export interface AuthPageProps {
  /** Platform name (`PLATFORM_NAME`): these pages belong to the account, not to a clinic. */
  readonly platformName: string;
  /** `sm` (400 px) for short forms; `md` (440 px) for MFA enrollment; `lg` (720 px) for legal terms. */
  readonly width?: "sm" | "md" | "lg";
  /** One or more {@link AuthCard}s, stacked. */
  readonly children: ReactNode;
}

const WIDTH_CLASS = {
  sm: "max-w-[400px]",
  md: "max-w-[440px]",
  lg: "max-w-[720px]",
} as const;

/**
 * The frame of the account screens (login, clinic picker, new password, MFA enrollment): the
 * cards centred on the paper background, and the platform line under them, with the link to
 * `/privacidade`, which explains where each clinic publishes its notice (it lists no clinic).
 */
export function AuthPage({ platformName, width = "sm", children }: AuthPageProps) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-neutral-50 px-4 py-10">
      <div className={`flex w-full flex-col gap-4 ${WIDTH_CLASS[width]}`}>{children}</div>
      <p className="mt-6 text-center text-xs text-neutral-600">
        {platformName} · Gestão clínica e prontuário eletrônico ·{" "}
        <AppLink
          href="/privacidade"
          className="text-neutral-700 underline underline-offset-2 hover:text-neutral-900"
        >
          Avisos de Privacidade
        </AppLink>
      </p>
    </main>
  );
}

export interface AuthCardProps {
  /** Sentence case. The first card of a page carries the brand and the page's h1. */
  readonly title: string;
  readonly level: 1 | 2;
  readonly description?: ReactNode;
  readonly children: ReactNode;
}

const CARD_CLASS =
  "w-full rounded-lg border border-neutral-200 bg-white px-6 pt-7 pb-6 sm:px-8 " +
  "shadow-[0_1px_2px_rgba(20,26,24,0.04),0_16px_40px_-20px_rgba(20,26,24,0.18)]";

/** One block of an account screen: the page's main task (level 1, with the brand) or a side task. */
export function AuthCard({ title, level, description, children }: AuthCardProps) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className={CARD_CLASS}>
      {level === 1 ? (
        <>
          <CuraDeskLogo className="h-9 w-auto" />
          <h1
            id={titleId}
            className="mt-8 font-display text-2xl font-semibold text-balance text-neutral-950"
          >
            {title}
          </h1>
        </>
      ) : (
        <h2 id={titleId} className="font-display text-lg font-semibold text-neutral-950">
          {title}
        </h2>
      )}
      {description === undefined ? null : (
        <div className="mt-1.5 text-sm text-neutral-600">{description}</div>
      )}
      <div className="mt-6">{children}</div>
    </section>
  );
}
