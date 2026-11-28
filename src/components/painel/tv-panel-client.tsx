"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ClinicaChangLogo } from "@/components/brand/clinica-chang-logo";

interface PainelCallItemDto {
  readonly id: string;
  readonly queueNumber: string;
  readonly fullDisplayName: string;
  readonly privacyDisplayName: string;
  readonly roomName: string;
  readonly status: "CALLED" | "IN_PROGRESS" | "FINISHED";
  readonly calledAt: string;
}

interface PainelCallsPayloadDto {
  readonly dateBahia: string;
  readonly currentCall: PainelCallItemDto | null;
  readonly recentCalls: readonly PainelCallItemDto[];
}

type StreamConnectionState = "connecting" | "live" | "reconnecting";

const FALLBACK_POLL_INTERVAL_MS = 30_000;
const CALL_HIGHLIGHT_DURATION_MS = 3_200;

function formatBahiaClock(date: Date): { readonly time: string; readonly dateLabel: string } {
  const time = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);

  const dateLabel = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    weekday: "short",
    day: "2-digit",
    month: "short",
  }).format(date);

  return { time, dateLabel };
}

function formatCalledTimeBahia(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "--:--";
  }
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function getAudioContextConstructor(): (new () => AudioContext) | null {
  if (typeof window === "undefined") {
    return null;
  }
  const win = window as Window & {
    readonly webkitAudioContext?: new () => AudioContext;
  };
  return window.AudioContext ?? win.webkitAudioContext ?? null;
}

function playGentleDingDong(audioCtxRef: { current: AudioContext | null }): void {
  try {
    const AudioCtx = getAudioContextConstructor();
    if (AudioCtx === null) {
      return;
    }

    if (audioCtxRef.current === null) {
      audioCtxRef.current = new AudioCtx();
    }

    const ctx = audioCtxRef.current;
    if (ctx.state === "suspended") {
      void ctx.resume();
    }

    const now = ctx.currentTime;

    const scheduleTone = (frequency: number, startOffset: number, duration: number): void => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = "sine";
      osc.frequency.setValueAtTime(frequency, now + startOffset);

      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.linearRampToValueAtTime(0.22, now + startOffset + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    // Pleasant 2-tone waiting room chime: E5 -> C5
    scheduleTone(659.25, 0, 0.65);
    scheduleTone(523.25, 0.26, 0.9);
  } catch {
    // Ignore audio playback errors when browser blocks autoplay before interaction
  }
}

export function TvPanelClient() {
  const [calls, setCalls] = useState<PainelCallsPayloadDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<StreamConnectionState>("connecting");

  const [soundEnabled, setSoundEnabled] = useState(true);
  const [privacyMode, setPrivacyMode] = useState(true);
  const [highlightCall, setHighlightCall] = useState(false);

  const [clock, setClock] = useState<{ readonly time: string; readonly dateLabel: string }>(() =>
    formatBahiaClock(new Date()),
  );

  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastCallKeyRef = useRef<string | null>(null);
  const hasInitializedCallRef = useRef(false);
  const soundEnabledRef = useRef(soundEnabled);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    const tick = (): void => {
      setClock(formatBahiaClock(new Date()));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const audioContextContainer = audioCtxRef;
    return () => {
      if (highlightTimerRef.current !== null) {
        clearTimeout(highlightTimerRef.current);
      }
      if (audioContextContainer.current !== null) {
        void audioContextContainer.current.close().catch(() => undefined);
      }
    };
  }, []);

  const fetchCalls = useCallback(async (): Promise<void> => {
    try {
      const response = await fetch("/api/v1/painel/calls", {
        method: "GET",
        cache: "no-store",
      });

      if (response.status === 401) {
        window.location.href = "/login";
        return;
      }

      if (!response.ok) {
        setLoadError("Não foi possível atualizar as chamadas do painel.");
        return;
      }

      const payload: unknown = await response.json();
      const wrapper = payload as { readonly data?: PainelCallsPayloadDto } | null;
      if (wrapper?.data === undefined) {
        return;
      }

      const nextData = wrapper.data;
      setCalls(nextData);
      setLoadError(null);

      const nextKey =
        nextData.currentCall !== null
          ? `${nextData.currentCall.id}:${nextData.currentCall.calledAt}`
          : null;

      if (!hasInitializedCallRef.current) {
        hasInitializedCallRef.current = true;
        lastCallKeyRef.current = nextKey;
      } else if (nextKey !== null && nextKey !== lastCallKeyRef.current) {
        lastCallKeyRef.current = nextKey;

        if (soundEnabledRef.current) {
          playGentleDingDong(audioCtxRef);
        }

        setHighlightCall(true);
        if (highlightTimerRef.current !== null) {
          clearTimeout(highlightTimerRef.current);
        }
        highlightTimerRef.current = setTimeout(() => {
          setHighlightCall(false);
        }, CALL_HIGHLIGHT_DURATION_MS);
      } else if (nextKey === null) {
        lastCallKeyRef.current = null;
      }
    } catch {
      setLoadError("Falha de conexão com o servidor. Tentando reconectar...");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchCalls();

    const eventSource = new EventSource("/api/v1/encounters/stream");

    const handleQueueEvent = (): void => {
      void fetchCalls();
    };

    eventSource.onopen = () => {
      setConnectionState("live");
    };

    eventSource.onerror = () => {
      setConnectionState("reconnecting");
    };

    eventSource.addEventListener("ENCOUNTER_CREATED", handleQueueEvent);
    eventSource.addEventListener("ENCOUNTER_UPDATED", handleQueueEvent);
    eventSource.addEventListener("ENCOUNTER_REASSIGNED", handleQueueEvent);
    eventSource.onmessage = handleQueueEvent;

    const fallbackInterval = setInterval(() => {
      void fetchCalls();
    }, FALLBACK_POLL_INTERVAL_MS);

    return () => {
      eventSource.removeEventListener("ENCOUNTER_CREATED", handleQueueEvent);
      eventSource.removeEventListener("ENCOUNTER_UPDATED", handleQueueEvent);
      eventSource.removeEventListener("ENCOUNTER_REASSIGNED", handleQueueEvent);
      eventSource.close();
      clearInterval(fallbackInterval);
    };
  }, [fetchCalls]);

  const handleToggleSound = (): void => {
    setSoundEnabled((prev) => {
      const next = !prev;
      if (next) {
        // Unlock AudioContext on explicit user gesture and play a confirmation chime
        playGentleDingDong(audioCtxRef);
      }
      return next;
    });
  };

  const currentCall = calls?.currentCall ?? null;
  const recentCalls = calls?.recentCalls.slice(0, 5) ?? [];

  const getDisplayName = (item: PainelCallItemDto): string =>
    privacyMode ? item.privacyDisplayName : item.fullDisplayName;

  return (
    <div className="flex min-h-screen w-full flex-col bg-[#f4fafb] text-[#263547] lg:h-screen lg:overflow-hidden">
      {/* Top Bar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-[#c3e7ec] bg-white px-6 py-4 xl:px-10 xl:py-5">
        <div className="flex items-center gap-4">
          <ClinicaChangLogo variant="full" aquaAccent subtitle="Painel de Chamadas" />
        </div>

        <div className="flex flex-wrap items-center gap-3 xl:gap-5">
          {/* Subtle controls */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleSound}
              aria-pressed={soundEnabled}
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1e7a84] xl:text-sm ${
                soundEnabled
                  ? "border-[#c3e7ec] bg-[#e6f6f8] text-[#1e7a84] hover:bg-[#d5eff3]"
                  : "border-[#d8e4ea] bg-[#f4fafb] text-[#476072] hover:bg-[#e6f6f8]"
              }`}
            >
              {soundEnabled ? (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  className="h-4 w-4"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                </svg>
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  className="h-4 w-4"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <line x1="23" y1="9" x2="17" y2="15" />
                  <line x1="17" y1="9" x2="23" y2="15" />
                </svg>
              )}
              <span>Som: {soundEnabled ? "Ativo" : "Mudo"}</span>
            </button>

            <button
              type="button"
              onClick={() => setPrivacyMode((prev) => !prev)}
              aria-pressed={privacyMode}
              className="inline-flex items-center gap-2 rounded-xl border border-[#c3e7ec] bg-[#f4fafb] px-3.5 py-2 text-xs font-semibold text-[#263547] transition-colors hover:bg-[#e6f6f8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1e7a84] xl:text-sm"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                className="h-4 w-4 text-[#1e7a84]"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
              <span>Privacidade: {privacyMode ? "Iniciais" : "Nome"}</span>
            </button>
          </div>

          <div className="hidden h-8 w-px bg-[#c3e7ec] sm:block" aria-hidden="true" />

          {/* Live Salvador Clock */}
          <div className="flex items-center gap-3">
            <span
              title={
                connectionState === "live"
                  ? "Conectado em tempo real"
                  : "Reconectando ao servidor"
              }
              className={`h-2.5 w-2.5 rounded-full ${
                connectionState === "live" ? "bg-[#1e7a84]" : "animate-pulse bg-amber-500"
              }`}
              aria-hidden="true"
            />
            <div className="text-right leading-tight">
              <div className="text-2xl font-extrabold tracking-tight text-[#263547] tabular-nums xl:text-3xl">
                {clock.time}
              </div>
              <div className="text-xs font-medium capitalize text-[#476072]">
                Salvador · {clock.dateLabel}
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Main 16:9 Stage */}
      <main className="grid flex-1 grid-cols-1 gap-6 p-6 lg:grid-cols-12 lg:overflow-hidden xl:gap-8 xl:p-10">
        {/* Left Panel (8 cols): Current Call */}
        <section
          aria-live="polite"
          aria-atomic="true"
          className={`relative flex flex-col justify-between rounded-3xl bg-[#263547] p-8 text-white shadow-[0_18px_48px_rgba(38,53,71,0.22)] transition-all duration-500 lg:col-span-8 xl:p-12 ${
            highlightCall ? "ring-4 ring-[#9ed8df]" : "ring-1 ring-[#355163]"
          }`}
        >
          <div className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-2.5 rounded-full bg-white/10 px-4 py-1.5 text-sm font-semibold text-[#9ed8df] xl:text-base">
              <span
                className={`h-2.5 w-2.5 rounded-full bg-[#9ed8df] ${
                  currentCall !== null ? "animate-pulse" : "opacity-50"
                }`}
                aria-hidden="true"
              />
              <span>Chamada Atual</span>
            </span>

            {currentCall !== null && (
              <span className="text-sm font-medium text-[#c3e7ec] tabular-nums xl:text-base">
                Chamado às {formatCalledTimeBahia(currentCall.calledAt)}
              </span>
            )}
          </div>

          {loading ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 py-12 text-center">
              <span
                aria-hidden="true"
                className="h-12 w-12 animate-spin rounded-full border-4 border-white/15 border-t-[#9ed8df]"
              />
              <p className="text-xl font-medium text-[#c3e7ec]">Carregando painel...</p>
            </div>
          ) : currentCall === null ? (
            <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
              <h1 className="text-4xl font-bold tracking-[-0.025em] text-white xl:text-5xl">
                Aguardando próxima chamada
              </h1>
              <p className="mt-4 max-w-xl text-lg text-[#c3e7ec] xl:text-xl">
                Por favor, aguarde na sala de espera. Seu nome e consultório aparecerão aqui assim
                que o profissional estiver pronto.
              </p>
            </div>
          ) : (
            <div className="my-auto flex flex-col justify-center py-6">
              <div className="mb-5 flex items-center gap-4">
                <span className="inline-flex items-center rounded-2xl bg-[#9ed8df] px-6 py-2.5 text-4xl font-extrabold tracking-tight text-[#263547] tabular-nums xl:px-7 xl:py-3 xl:text-5xl">
                  {currentCall.queueNumber}
                </span>
              </div>

              <h1 className="break-words text-5xl font-extrabold leading-[1.08] tracking-[-0.03em] text-white sm:text-6xl xl:text-[5rem]">
                {getDisplayName(currentCall)}
              </h1>

              <div className="mt-8 inline-flex w-fit items-center gap-4 rounded-2xl border border-[#9ed8df]/35 bg-[#1e7a84]/35 px-6 py-4 xl:mt-10 xl:px-8 xl:py-5">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  className="h-8 w-8 shrink-0 text-[#9ed8df] xl:h-10 xl:w-10"
                  stroke="currentColor"
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <line x1="5" y1="12" x2="19" y2="12" />
                  <polyline points="12 5 19 12 12 19" />
                </svg>
                <span className="text-3xl font-bold tracking-[-0.02em] text-[#e6f6f8] xl:text-4xl">
                  Dirija-se ao {currentCall.roomName}
                </span>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between text-xs text-[#9ed8df]/85 xl:text-sm">
            <span>Clínica Chang · Atendimento com hora marcada e ordem de chegada</span>
            {loadError !== null && (
              <span role="status" className="font-medium text-amber-200">
                {loadError}
              </span>
            )}
          </div>
        </section>

        {/* Right Panel (4 cols): Recent Calls */}
        <aside className="flex flex-col rounded-3xl border border-[#c3e7ec] bg-white p-6 shadow-[0_8px_28px_rgba(38,53,71,0.06)] lg:col-span-4 lg:overflow-hidden xl:p-7">
          <div className="mb-5 flex items-center justify-between border-b border-[#e6f6f8] pb-4">
            <h2 className="text-xl font-bold tracking-[-0.02em] text-[#263547] xl:text-2xl">
              Últimas Chamadas
            </h2>
            <span className="rounded-full bg-[#e6f6f8] px-3 py-1 text-xs font-bold text-[#1e7a84] tabular-nums">
              {recentCalls.length}
            </span>
          </div>

          {recentCalls.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-2xl bg-[#f4fafb] p-6 text-center">
              <p className="text-base font-medium text-[#476072]">
                Nenhuma chamada anterior hoje.
              </p>
            </div>
          ) : (
            <ol className="flex flex-1 flex-col gap-3 overflow-y-auto">
              {recentCalls.map((item) => (
                <li
                  key={`${item.id}-${item.calledAt}`}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-[#e6f6f8] bg-[#f4fafb] px-4 py-3.5 xl:px-5 xl:py-4"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex shrink-0 items-center rounded-lg bg-[#263547] px-2.5 py-0.5 text-sm font-bold text-white tabular-nums xl:text-base">
                        {item.queueNumber}
                      </span>
                      <span className="truncate text-lg font-bold text-[#263547] xl:text-xl">
                        {getDisplayName(item)}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-sm font-semibold text-[#1e7a84] xl:text-base">
                      {item.roomName}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold text-[#476072] tabular-nums xl:text-base">
                    {formatCalledTimeBahia(item.calledAt)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </aside>
      </main>
    </div>
  );
}
