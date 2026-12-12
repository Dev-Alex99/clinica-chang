import { useId } from "react";
import { CuraDeskLogo } from "@/components/brand/curadesk-logo";
import type { PainelCallItem } from "./tv-panel-api";
import { formatCalledTime } from "./tv-format";
import type { TvClock } from "./tv-format";
import { ArrowRightTvIcon } from "./tv-icons";
import { TvStage } from "./tv-stage";

export type StreamConnectionState = "connecting" | "live" | "reconnecting";

export interface TvLiveDisplayProps {
  readonly brandName: string;
  readonly clock: TvClock | null;
  readonly loading: boolean;
  readonly currentCall: PainelCallItem | null;
  readonly recentCalls: readonly PainelCallItem[];
  /** Initials unless the clinic allows full names and the reception switched privacy off. */
  readonly displayName: (item: PainelCallItem) => string;
  /** Bumps on every new call, replaying the entrance of the called name. */
  readonly callAnimationKey: number;
  readonly highlightCall: boolean;
  readonly connectionState: StreamConnectionState;
  readonly loadError: string | null;
  readonly deviceLabel: string | null;
}

function ConnectionStatus({ state }: { readonly state: StreamConnectionState }) {
  const live = state === "live";
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden="true"
        className={`h-2.5 w-2.5 rounded-full ${live ? "bg-primary-300" : "bg-warning-400 motion-safe:animate-pulse"}`}
      />
      {live ? "Ao vivo" : state === "connecting" ? "Conectando" : "Reconectando"}
    </span>
  );
}

function CurrentCall({ call, name }: { readonly call: PainelCallItem; readonly name: string }) {
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <p className="text-2xl font-semibold text-primary-200 tabular-nums 2xl:text-3xl">
          Senha {call.queueNumber}
        </p>
        <p className="text-lg text-neutral-300 tabular-nums 2xl:text-xl">
          Chamado às {formatCalledTime(call.calledAt)}
        </p>
      </div>

      <h1 className="my-auto py-6 text-[clamp(3rem,5.2vw,6rem)] leading-[1.05] font-semibold tracking-[-0.03em] text-balance break-words text-neutral-50">
        {name}
      </h1>

      <div className="inline-flex max-w-full items-center gap-4 self-start rounded-lg bg-primary-200 px-7 py-4 text-neutral-950 2xl:px-9 2xl:py-6">
        <ArrowRightTvIcon />
        <span className="truncate font-display text-3xl font-semibold tracking-[-0.02em] 2xl:text-5xl">
          Dirija-se ao {call.roomName}
        </span>
      </div>
    </>
  );
}

/** On air: the call in progress large on the left, the last ones on the right. */
export function TvLiveDisplay({
  brandName,
  clock,
  loading,
  currentCall,
  recentCalls,
  displayName,
  callAnimationKey,
  highlightCall,
  connectionState,
  loadError,
  deviceLabel,
}: TvLiveDisplayProps) {
  const recentHeadingId = useId();

  return (
    <TvStage
      brand={
        <p className="truncate font-display text-2xl font-semibold tracking-[-0.02em] text-neutral-50 2xl:text-3xl">
          {brandName}
        </p>
      }
      clock={clock}
      footer={
        <>
          <span className="inline-flex items-center gap-4">
            <CuraDeskLogo tone="dark" className="h-6 w-auto" />
            {deviceLabel === null ? null : <span>{deviceLabel}</span>}
          </span>
          {loadError === null ? (
            <ConnectionStatus state={connectionState} />
          ) : (
            <span role="status" className="font-medium text-warning-300">
              {loadError}
            </span>
          )}
        </>
      }
    >
      <main className="relative z-10 grid min-h-0 flex-1 grid-cols-12 gap-6 px-10 py-2 2xl:gap-8 2xl:px-14">
        <section
          aria-live="polite"
          aria-atomic="true"
          className={`col-span-8 flex min-h-0 flex-col rounded-lg border bg-neutral-900/70 p-10 transition-colors duration-500 2xl:p-14 ${
            highlightCall ? "animate-tv-spotlight-pulse border-primary-300" : "border-neutral-800"
          }`}
        >
          {loading ? (
            <p role="status" className="m-auto text-2xl text-neutral-300">
              Carregando painel…
            </p>
          ) : currentCall === null ? (
            <div className="m-auto max-w-3xl text-center">
              <h1 className="text-[clamp(2.5rem,4vw,4.5rem)] leading-tight font-semibold tracking-[-0.03em] text-balance text-neutral-50">
                Bem-vindo à {brandName}
              </h1>
              <p className="mt-5 text-2xl text-neutral-300 2xl:text-3xl">
                Aguarde ser chamado no painel
              </p>
            </div>
          ) : (
            <div key={callAnimationKey} className="animate-tv-call-enter flex flex-1 flex-col">
              <CurrentCall call={currentCall} name={displayName(currentCall)} />
            </div>
          )}
        </section>

        <aside
          aria-labelledby={recentHeadingId}
          className="col-span-4 flex min-h-0 flex-col rounded-lg border border-neutral-800 bg-neutral-900/50 p-7 2xl:p-9"
        >
          <div className="flex shrink-0 items-baseline justify-between gap-3 border-b border-neutral-800 pb-5">
            <h2
              id={recentHeadingId}
              className="text-2xl font-semibold tracking-[-0.02em] text-neutral-50 2xl:text-3xl"
            >
              Últimas chamadas
            </h2>
            <span className="text-lg text-neutral-400 tabular-nums">{recentCalls.length}</span>
          </div>

          {recentCalls.length === 0 ? (
            <p className="m-auto text-center text-lg text-neutral-400">
              Nenhuma chamada anterior hoje.
            </p>
          ) : (
            <ol
              aria-labelledby={recentHeadingId}
              className="flex min-h-0 flex-1 flex-col divide-y divide-neutral-800 overflow-hidden"
            >
              {recentCalls.map((item) => (
                <li
                  key={`${item.id}-${item.calledAt}`}
                  className="flex items-center justify-between gap-4 py-4 2xl:py-6"
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex items-baseline gap-3">
                      <span className="shrink-0 text-base text-neutral-400 tabular-nums 2xl:text-lg">
                        {item.queueNumber}
                      </span>
                      <span className="truncate text-xl font-semibold text-neutral-50 2xl:text-2xl">
                        {displayName(item)}
                      </span>
                    </p>
                    <p className="mt-1 truncate text-base text-primary-200 2xl:text-lg">
                      {item.roomName}
                    </p>
                  </div>
                  <span className="shrink-0 text-lg text-neutral-300 tabular-nums 2xl:text-xl">
                    {formatCalledTime(item.calledAt)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </aside>
      </main>
    </TvStage>
  );
}
