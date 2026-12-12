import { CuraDeskLogo } from "@/components/brand/curadesk-logo";
import { AlertTriangleIcon, ClockIcon, RotateCcwIcon } from "@/components/ui/icons";
import { formatCountdown } from "./tv-format";
import type { TvClock } from "./tv-format";
import { TvStage } from "./tv-stage";

export interface TvPairingScreenProps {
  readonly clock: TvClock | null;
  readonly pairingCode: string | null;
  /** `null` until the first tick on the client. */
  readonly remainingSeconds: number | null;
  readonly generatingCode: boolean;
  readonly pairingError: string | null;
  readonly onRequestNewCode: () => void;
}

const STEPS = [
  <>
    Na recepção, abra{" "}
    <strong className="font-semibold text-neutral-50">TVs da sala de espera</strong>
  </>,
  <>Digite o código acima</>,
  <>A tela entra ao vivo sozinha</>,
] as const;

/** Before pairing: no clinic is known yet, so the TV carries the platform's own brand. */
export function TvPairingScreen({
  clock,
  pairingCode,
  remainingSeconds,
  generatingCode,
  pairingError,
  onRequestNewCode,
}: TvPairingScreenProps) {
  const isCodeExpired = pairingCode !== null && remainingSeconds === 0;

  return (
    <TvStage
      brand={<CuraDeskLogo tone="dark" className="h-10 w-auto 2xl:h-12" />}
      clock={clock}
      footer={<span className="ml-auto">Aguardando vínculo da recepção</span>}
    >
      <main className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center px-10 text-center">
        <h1 className="text-3xl font-semibold tracking-[-0.02em] text-balance text-neutral-50 2xl:text-4xl">
          Conectar TV da sala de espera
        </h1>
        <p className="mt-3 max-w-3xl text-lg text-neutral-300 2xl:text-xl">
          Vincule esta tela na recepção para exibir as chamadas de pacientes ao vivo.
        </p>

        <div className="mt-10 flex min-h-[clamp(5rem,9vw,9rem)] items-center 2xl:mt-14">
          {generatingCode && pairingCode === null ? (
            <p role="status" className="text-xl text-neutral-300">
              Gerando código de pareamento…
            </p>
          ) : (
            <p
              aria-live="polite"
              className={`text-[clamp(4rem,8vw,8.5rem)] leading-none font-semibold tracking-[0.12em] tabular-nums ${
                isCodeExpired ? "text-neutral-500 line-through" : "text-neutral-50"
              }`}
            >
              {pairingCode ?? "--- ---"}
            </p>
          )}
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-4 2xl:mt-10">
          {pairingCode === null || remainingSeconds === null ? null : isCodeExpired ? (
            <span className="inline-flex items-center gap-2 text-lg font-medium text-warning-300">
              <AlertTriangleIcon size="lg" />
              Código expirado
            </span>
          ) : (
            <span className="inline-flex items-center gap-2 text-lg text-neutral-300 tabular-nums">
              <ClockIcon size="lg" />
              Expira em {formatCountdown(remainingSeconds)}
            </span>
          )}
          <button
            type="button"
            onClick={onRequestNewCode}
            disabled={generatingCode}
            aria-busy={generatingCode || undefined}
            className="inline-flex h-11 items-center gap-2 rounded-full border border-neutral-700 px-5 text-base font-medium text-neutral-100 transition-colors hover:border-neutral-500 hover:bg-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RotateCcwIcon size="md" />
            {generatingCode ? "Gerando…" : "Gerar novo código"}
          </button>
        </div>

        {pairingError === null ? null : (
          <p
            role="alert"
            className="mt-6 inline-flex items-center gap-2 text-base font-medium text-warning-300"
          >
            <AlertTriangleIcon size="lg" />
            {pairingError}
          </p>
        )}

        <ol className="mt-14 grid w-full max-w-4xl grid-cols-3 gap-8 border-t border-neutral-800 pt-8 text-left 2xl:mt-20">
          {STEPS.map((step, index) => (
            <li
              key={index}
              className="flex items-start gap-3 text-base text-neutral-300 2xl:text-lg"
            >
              <span
                aria-hidden="true"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary-200 text-sm font-semibold text-neutral-950 tabular-nums"
              >
                {index + 1}
              </span>
              <span className="pt-0.5">{step}</span>
            </li>
          ))}
        </ol>
      </main>
    </TvStage>
  );
}
