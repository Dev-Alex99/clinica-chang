"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface TvPanelClientProps {
  readonly initialPaired: boolean;
  readonly initialLabel: string | null;
  readonly initialPendingCode: string | null;
  readonly initialExpiresAt: string | null;
  /** The paired TV's clinic, or the platform name until one pairs it (the page then reloads). */
  readonly brandName: string;
}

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
  readonly fullNamesAllowed: boolean;
  readonly currentCall: PainelCallItemDto | null;
  readonly recentCalls: readonly PainelCallItemDto[];
}

interface PairRequestResponseDto {
  readonly data?: {
    readonly pairingCode: string;
    readonly expiresAt: string;
  };
  readonly error?: {
    readonly message?: string;
  };
}

interface PairStatusResponseDto {
  readonly data?: {
    readonly status: "PAIRED" | "PENDING" | "REVOKED" | "UNPAIRED";
    readonly label?: string;
    readonly pairingCode?: string;
    readonly expiresAt?: string;
    readonly viaStaffSession?: boolean;
  };
}

type StreamConnectionState = "connecting" | "live" | "reconnecting";

const PAIR_STATUS_POLL_INTERVAL_MS = 3_000;
const FALLBACK_POLL_INTERVAL_MS = 30_000;
const CALL_HIGHLIGHT_DURATION_MS = 3_200;
const DOCK_AUTO_HIDE_MS = 5_000;
const VOICE_DELAY_AFTER_CHIME_MS = 720;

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
    weekday: "long",
    day: "2-digit",
    month: "long",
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

function computeRemainingSeconds(expiresAtIso: string | null, nowMs: number): number {
  if (expiresAtIso === null) {
    return 0;
  }
  const expiresMs = Date.parse(expiresAtIso);
  if (Number.isNaN(expiresMs)) {
    return 0;
  }
  return Math.max(0, Math.ceil((expiresMs - nowMs) / 1000));
}

function formatCountdown(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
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

function playWarmHarmonicChime(audioCtxRef: { current: AudioContext | null }): void {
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

    const scheduleNote = (
      frequency: number,
      startOffset: number,
      duration: number,
      peakGain: number,
    ): void => {
      const fundamental = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const gain = ctx.createGain();
      const harmonicGain = ctx.createGain();

      fundamental.type = "sine";
      fundamental.frequency.setValueAtTime(frequency, now + startOffset);

      harmonic.type = "triangle";
      harmonic.frequency.setValueAtTime(frequency * 2, now + startOffset);

      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.linearRampToValueAtTime(peakGain, now + startOffset + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);

      harmonicGain.gain.setValueAtTime(0.0001, now + startOffset);
      harmonicGain.gain.linearRampToValueAtTime(peakGain * 0.16, now + startOffset + 0.02);
      harmonicGain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration * 0.6);

      fundamental.connect(gain);
      harmonic.connect(harmonicGain);
      harmonicGain.connect(gain);
      gain.connect(ctx.destination);

      fundamental.start(now + startOffset);
      harmonic.start(now + startOffset);
      fundamental.stop(now + startOffset + duration + 0.03);
      harmonic.stop(now + startOffset + duration + 0.03);
    };

    // Warm 3-note ascending harmonic chime: C5 -> E5 -> G5
    scheduleNote(523.25, 0, 0.55, 0.18);
    scheduleNote(659.25, 0.18, 0.62, 0.2);
    scheduleNote(783.99, 0.36, 0.95, 0.22);
  } catch {
    // Ignore audio errors when browser blocks autoplay before user interaction
  }
}

function speakPatientCall(patientName: string, roomName: string): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return;
  }

  try {
    const synth = window.speechSynthesis;
    synth.cancel();

    const utterance = new SpeechSynthesisUtterance(
      `Atenção, ${patientName}, dirija-se ao ${roomName}`,
    );
    utterance.lang = "pt-BR";
    utterance.rate = 0.94;
    utterance.pitch = 1;

    const voices = synth.getVoices();
    const ptBrVoice =
      voices.find((voice) => voice.lang.toLowerCase() === "pt-br") ??
      voices.find((voice) => voice.lang.toLowerCase().startsWith("pt"));

    if (ptBrVoice !== undefined) {
      utterance.voice = ptBrVoice;
    }

    synth.speak(utterance);
  } catch {
    // Ignore speech synthesis failures on unsupported TV browsers
  }
}

function TvBrandLogo({ name, large = false }: { readonly name: string; readonly large?: boolean }) {
  return (
    <div className="inline-flex items-center gap-3 select-none">
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={large ? "h-11 w-11 shrink-0 text-[#9ED8DF]" : "h-9 w-9 shrink-0 text-[#9ED8DF]"}
        aria-hidden="true"
      >
        <path
          d="M24.5 9.5C22.2 9.5 20.5 11.1 20.5 13.4"
          stroke="currentColor"
          strokeWidth="3.4"
          strokeLinecap="round"
        />
        <circle cx="25.2" cy="9.5" r="2.6" fill="currentColor" />
        <path
          d="M47.5 9.5C49.8 9.5 51.5 11.1 51.5 13.4"
          stroke="currentColor"
          strokeWidth="3.4"
          strokeLinecap="round"
        />
        <circle cx="46.8" cy="9.5" r="2.6" fill="currentColor" />
        <path
          d="M20.5 13.4V20.5C20.5 29.8 27.3 36.8 36 36.8C44.7 36.8 51.5 29.8 51.5 20.5V13.4"
          stroke="currentColor"
          strokeWidth="3.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M36 36.8V45.8C36 52.3 30.8 57.5 24.2 57.5C17.6 57.5 12.5 52.3 12.5 45.8V39.2"
          stroke="currentColor"
          strokeWidth="3.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle
          cx="12.5"
          cy="33.2"
          r="6.2"
          stroke="currentColor"
          strokeWidth="3.2"
          fill="rgba(158, 216, 223, 0.2)"
        />
        <circle cx="12.5" cy="33.2" r="2.4" fill="#FFFFFF" />
      </svg>
      <span
        className={`font-bold tracking-[-0.025em] text-white ${
          large ? "text-2xl sm:text-3xl" : "text-xl sm:text-2xl"
        }`}
      >
        {name}
      </span>
    </div>
  );
}

export function TvPanelClient({
  initialPaired,
  initialLabel,
  initialPendingCode,
  initialExpiresAt,
  brandName,
}: TvPanelClientProps) {
  const [paired, setPaired] = useState(initialPaired);
  const [deviceLabel, setDeviceLabel] = useState<string | null>(initialLabel);

  // Pairing screen state
  const [pairingCode, setPairingCode] = useState<string | null>(initialPendingCode);
  const [pairingExpiresAt, setPairingExpiresAt] = useState<string | null>(initialExpiresAt);
  const [generatingCode, setGeneratingCode] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(() =>
    computeRemainingSeconds(initialExpiresAt, Date.now()),
  );

  // Live TV display state
  const [calls, setCalls] = useState<PainelCallsPayloadDto | null>(null);
  const [loadingCalls, setLoadingCalls] = useState(initialPaired);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<StreamConnectionState>("connecting");
  const [callAnimationKey, setCallAnimationKey] = useState(0);
  const [highlightCall, setHighlightCall] = useState(false);

  // Controls state
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [privacyMode, setPrivacyMode] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [dockVisible, setDockVisible] = useState(true);

  const [clock, setClock] = useState<{ readonly time: string; readonly dateLabel: string }>(() =>
    formatBahiaClock(new Date()),
  );

  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastCallKeyRef = useRef<string | null>(null);
  const hasInitializedCallRef = useRef(false);
  const soundEnabledRef = useRef(soundEnabled);
  const voiceEnabledRef = useRef(voiceEnabled);
  const privacyModeRef = useRef(privacyMode);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pairRequestInFlightRef = useRef(false);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);

  useEffect(() => {
    privacyModeRef.current = privacyMode;
  }, [privacyMode]);

  // Live Bahia clock + pairing countdown
  useEffect(() => {
    const tick = (): void => {
      const now = new Date();
      setClock(formatBahiaClock(now));
      if (!paired) {
        setRemainingSeconds(computeRemainingSeconds(pairingExpiresAt, now.getTime()));
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [paired, pairingExpiresAt]);

  // Cleanup timers, audio, and speech synthesis on unmount
  useEffect(() => {
    const audioContextContainer = audioCtxRef;
    return () => {
      if (highlightTimerRef.current !== null) {
        clearTimeout(highlightTimerRef.current);
      }
      if (voiceTimerRef.current !== null) {
        clearTimeout(voiceTimerRef.current);
      }
      if (dockTimerRef.current !== null) {
        clearTimeout(dockTimerRef.current);
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore speech cleanup errors
        }
      }
      if (audioContextContainer.current !== null) {
        void audioContextContainer.current.close().catch(() => undefined);
      }
    };
  }, []);

  const requestNewPairingCode = useCallback(async (): Promise<void> => {
    if (pairRequestInFlightRef.current) {
      return;
    }
    pairRequestInFlightRef.current = true;
    setGeneratingCode(true);
    setPairingError(null);

    try {
      const response = await fetch("/api/public/painel/pair", {
        method: "POST",
        cache: "no-store",
      });

      const payload: unknown = await response.json().catch(() => null);
      const parsed = payload as PairRequestResponseDto | null;

      if (!response.ok || parsed?.data === undefined) {
        setPairingError(
          parsed?.error?.message ?? "Não foi possível gerar o código. Tente novamente.",
        );
        return;
      }

      setPairingCode(parsed.data.pairingCode);
      setPairingExpiresAt(parsed.data.expiresAt);
      setRemainingSeconds(computeRemainingSeconds(parsed.data.expiresAt, Date.now()));
    } catch {
      setPairingError("Sem conexão com o servidor. Verifique a rede e tente novamente.");
    } finally {
      pairRequestInFlightRef.current = false;
      setGeneratingCode(false);
    }
  }, []);

  // Automatically request a pairing code when unpaired and no valid code exists
  useEffect(() => {
    if (paired) {
      return;
    }
    const hasActiveCode =
      pairingCode !== null && computeRemainingSeconds(pairingExpiresAt, Date.now()) > 0;
    if (!hasActiveCode) {
      void requestNewPairingCode();
    }
  }, [paired, pairingCode, pairingExpiresAt, requestNewPairingCode]);

  // Poll /api/public/painel/status every 3 seconds while unpaired
  useEffect(() => {
    if (paired) {
      return;
    }

    let cancelled = false;

    const checkPairingStatus = async (): Promise<void> => {
      try {
        const response = await fetch("/api/public/painel/status", {
          method: "GET",
          cache: "no-store",
        });
        if (!response.ok || cancelled) {
          return;
        }

        const payload: unknown = await response.json();
        const parsed = payload as PairStatusResponseDto | null;
        const statusData = parsed?.data;
        if (statusData === undefined || cancelled) {
          return;
        }

        if (statusData.status === "PAIRED") {
          window.location.reload();
          return;
        }

        if (
          statusData.status === "PENDING" &&
          statusData.pairingCode !== undefined &&
          statusData.expiresAt !== undefined
        ) {
          setPairingCode((prev) => prev ?? statusData.pairingCode ?? null);
          setPairingExpiresAt((prev) => prev ?? statusData.expiresAt ?? null);
        }
      } catch {
        // Silent retry on next poll tick
      }
    };

    const interval = setInterval(() => {
      void checkPairingStatus();
    }, PAIR_STATUS_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [paired]);

  // Reset to pairing screen if TV device is revoked (401)
  const handleRevokedSession = useCallback((): void => {
    hasInitializedCallRef.current = false;
    lastCallKeyRef.current = null;
    setCalls(null);
    setLoadError(null);
    setConnectionState("connecting");
    setDeviceLabel(null);
    setPairingCode(null);
    setPairingExpiresAt(null);
    setPaired(false);
  }, []);

  const fetchCalls = useCallback(async (): Promise<void> => {
    try {
      const response = await fetch("/api/v1/painel/calls", {
        method: "GET",
        cache: "no-store",
      });

      if (response.status === 401) {
        handleRevokedSession();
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

      const nextCall = nextData.currentCall;
      const nextKey = nextCall !== null ? `${nextCall.id}:${nextCall.calledAt}` : null;

      if (!hasInitializedCallRef.current) {
        hasInitializedCallRef.current = true;
        lastCallKeyRef.current = nextKey;
      } else if (nextCall !== null && nextKey !== null && nextKey !== lastCallKeyRef.current) {
        lastCallKeyRef.current = nextKey;

        if (soundEnabledRef.current) {
          playWarmHarmonicChime(audioCtxRef);
        }

        if (voiceTimerRef.current !== null) {
          clearTimeout(voiceTimerRef.current);
        }

        if (voiceEnabledRef.current) {
          const spokenName = privacyModeRef.current
            ? nextCall.privacyDisplayName
            : nextCall.fullDisplayName;
          const roomName = nextCall.roomName;
          const delayMs = soundEnabledRef.current ? VOICE_DELAY_AFTER_CHIME_MS : 0;

          voiceTimerRef.current = setTimeout(() => {
            speakPatientCall(spokenName, roomName);
          }, delayMs);
        }

        setCallAnimationKey((prev) => prev + 1);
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
      setLoadingCalls(false);
    }
  }, [handleRevokedSession]);

  // Live SSE + fallback polling when paired
  useEffect(() => {
    if (!paired) {
      return;
    }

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
  }, [paired, fetchCalls]);

  // Fullscreen toggle + sync + keyboard shortcut `F`
  const toggleFullscreen = useCallback((): void => {
    if (typeof document === "undefined") {
      return;
    }
    if (document.fullscreenElement === null) {
      void document.documentElement.requestFullscreen().catch(() => undefined);
    } else {
      void document.exitFullscreen().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    const handleFullscreenChange = (): void => {
      setIsFullscreen(document.fullscreenElement !== null);
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "f" || event.key === "F") {
        event.preventDefault();
        toggleFullscreen();
      }
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [toggleFullscreen]);

  // Auto-hiding floating control dock (5s inactivity) when paired
  useEffect(() => {
    if (!paired) {
      return;
    }

    const revealDock = (): void => {
      setDockVisible(true);
      if (dockTimerRef.current !== null) {
        clearTimeout(dockTimerRef.current);
      }
      dockTimerRef.current = setTimeout(() => {
        setDockVisible(false);
      }, DOCK_AUTO_HIDE_MS);
    };

    revealDock();

    window.addEventListener("mousemove", revealDock, { passive: true });
    window.addEventListener("mousedown", revealDock, { passive: true });
    window.addEventListener("touchstart", revealDock, { passive: true });
    window.addEventListener("keydown", revealDock);

    return () => {
      window.removeEventListener("mousemove", revealDock);
      window.removeEventListener("mousedown", revealDock);
      window.removeEventListener("touchstart", revealDock);
      window.removeEventListener("keydown", revealDock);
      if (dockTimerRef.current !== null) {
        clearTimeout(dockTimerRef.current);
      }
    };
  }, [paired]);

  const handleToggleSound = (): void => {
    setSoundEnabled((prev) => {
      const next = !prev;
      if (next) {
        playWarmHarmonicChime(audioCtxRef);
      }
      return next;
    });
  };

  const handleToggleVoice = (): void => {
    setVoiceEnabled((prev) => {
      const next = !prev;
      if (!next && typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore cancel error
        }
      }
      return next;
    });
  };

  const currentCall = calls?.currentCall ?? null;
  const recentCalls = calls?.recentCalls.slice(0, 5) ?? [];

  const getDisplayName = (item: PainelCallItemDto): string =>
    privacyMode ? item.privacyDisplayName : item.fullDisplayName;

  // =========================================================================
  // STATE A — UNPAIRED / PAIRING SCREEN
  // =========================================================================
  if (!paired) {
    const isCodeExpired = pairingCode !== null && remainingSeconds === 0;

    return (
      <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[radial-gradient(ellipse_at_top,#263547_0%,#16212E_72%)] text-white select-none">
        {/* Breathing ambient coastal-aqua glow */}
        <div
          aria-hidden="true"
          className="animate-tv-ambient-breathe pointer-events-none absolute -top-40 left-1/2 h-[34rem] w-[52rem] -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgba(158,216,223,0.22)_0%,rgba(158,216,223,0)_70%)] blur-3xl"
        />

        {/* Minimal top bar */}
        <header className="relative z-10 flex shrink-0 items-center justify-between px-8 py-6 sm:px-10">
          <TvBrandLogo large name={brandName} />
          <div className="text-right leading-tight">
            <div className="text-2xl font-bold tracking-tight text-white tabular-nums sm:text-3xl">
              {clock.time}
            </div>
            <div className="mt-0.5 text-xs font-medium capitalize text-[#9ED8DF]/80 sm:text-sm">
              {clock.dateLabel}
            </div>
          </div>
        </header>

        {/* Centered luminous pairing card */}
        <main className="relative z-10 flex flex-1 items-center justify-center px-6 py-4">
          <section className="w-full max-w-2xl rounded-3xl border border-[#9ED8DF]/25 bg-white/[0.06] p-8 shadow-[0_28px_72px_rgba(6,11,18,0.55)] backdrop-blur-xl sm:p-10">
            <div className="text-center">
              <h1 className="text-2xl font-bold tracking-[-0.02em] text-white sm:text-3xl">
                Conectar TV da Sala de Espera
              </h1>
              <p className="mt-2 text-sm text-[#C3E7EC]/85 sm:text-base">
                Vincule esta tela na recepção para exibir as chamadas de pacientes ao vivo.
              </p>
            </div>

            {/* Giant 6-character pairing code */}
            <div className="mt-8 flex flex-col items-center rounded-2xl border border-[#9ED8DF]/30 bg-[#111B27]/75 px-6 py-7 shadow-[inset_0_2px_16px_rgba(0,0,0,0.35)]">
              {generatingCode && pairingCode === null ? (
                <div className="flex flex-col items-center gap-3 py-4">
                  <span
                    aria-hidden="true"
                    className="h-10 w-10 animate-spin rounded-full border-4 border-white/15 border-t-[#9ED8DF]"
                  />
                  <span className="text-sm font-medium text-[#C3E7EC]">
                    Gerando código de pareamento...
                  </span>
                </div>
              ) : (
                <>
                  <div
                    aria-live="polite"
                    className={`font-extrabold tracking-[0.22em] tabular-nums transition-opacity ${
                      isCodeExpired
                        ? "text-6xl text-white/40 line-through sm:text-7xl"
                        : "text-6xl text-white sm:text-7xl"
                    }`}
                  >
                    {pairingCode ?? "--- ---"}
                  </div>

                  <div className="mt-5 flex flex-wrap items-center justify-center gap-4">
                    <span
                      className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm font-semibold tabular-nums ${
                        isCodeExpired
                          ? "border border-amber-300/35 bg-amber-400/15 text-amber-200"
                          : "border border-[#9ED8DF]/25 bg-[#9ED8DF]/10 text-[#C3E7EC]"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-2 w-2 rounded-full ${
                          isCodeExpired ? "bg-amber-300" : "animate-pulse bg-[#9ED8DF]"
                        }`}
                      />
                      {isCodeExpired
                        ? "Código expirado"
                        : `Expira em ${formatCountdown(remainingSeconds)}`}
                    </span>

                    <button
                      type="button"
                      onClick={() => {
                        void requestNewPairingCode();
                      }}
                      disabled={generatingCode}
                      className="inline-flex items-center gap-2 rounded-full border border-[#9ED8DF]/35 bg-[#9ED8DF]/15 px-4 py-1.5 text-sm font-semibold text-[#E6F6F8] transition-colors hover:bg-[#9ED8DF]/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9ED8DF] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        className={`h-4 w-4 ${generatingCode ? "animate-spin" : ""}`}
                        stroke="currentColor"
                        strokeWidth={2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                        <polyline points="21 3 21 9 15 9" />
                      </svg>
                      <span>{generatingCode ? "Gerando..." : "Gerar novo código"}</span>
                    </button>
                  </div>
                </>
              )}

              {pairingError !== null && (
                <p
                  role="alert"
                  className="mt-4 text-center text-sm font-medium text-amber-200"
                >
                  {pairingError}
                </p>
              )}
            </div>

            {/* 3 concise pairing steps */}
            <ol className="mt-7 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <li className="flex items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#9ED8DF] text-xs font-extrabold text-[#16212E] tabular-nums">
                  1
                </span>
                <span className="text-sm leading-snug text-[#E6F6F8]">
                  Na recepção, clique em <strong className="font-semibold text-white">Painel TV</strong>
                </span>
              </li>
              <li className="flex items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#9ED8DF] text-xs font-extrabold text-[#16212E] tabular-nums">
                  2
                </span>
                <span className="text-sm leading-snug text-[#E6F6F8]">
                  Digite o código acima
                </span>
              </li>
              <li className="flex items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#9ED8DF] text-xs font-extrabold text-[#16212E] tabular-nums">
                  3
                </span>
                <span className="text-sm leading-snug text-[#E6F6F8]">
                  A tela entrará ao vivo automaticamente
                </span>
              </li>
            </ol>
          </section>
        </main>

        {/* Slim footer */}
        <footer className="relative z-10 flex shrink-0 items-center justify-between px-8 py-4 text-xs text-[#9ED8DF]/65 sm:px-10">
          <span>{brandName}</span>
          <span>Aguardando vínculo da recepção</span>
        </footer>
      </div>
    );
  }

  // =========================================================================
  // STATE B — LIVE FULLSCREEN AMBIENT WAITING ROOM DISPLAY
  // =========================================================================
  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[radial-gradient(ellipse_at_top,#263547_0%,#16212E_72%)] text-white select-none">
      {/* Soft breathing coastal-aqua ambient glow */}
      <div
        aria-hidden="true"
        className="animate-tv-ambient-breathe pointer-events-none absolute -top-44 left-1/3 h-[34rem] w-[54rem] -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgba(158,216,223,0.18)_0%,rgba(158,216,223,0)_70%)] blur-3xl"
      />

      {/* Minimal Top Header */}
      <header className="relative z-10 flex shrink-0 items-center justify-between px-8 py-5">
        <TvBrandLogo name={brandName} />

        <div className="flex items-center gap-4">
          <span
            title={
              connectionState === "live"
                ? "Conectado em tempo real"
                : "Reconectando ao servidor"
            }
            aria-hidden="true"
            className={`h-2.5 w-2.5 rounded-full ${
              connectionState === "live"
                ? "bg-[#9ED8DF]"
                : "animate-pulse bg-amber-400"
            }`}
          />
          <div className="text-right leading-tight">
            <div className="text-3xl font-bold tracking-tight text-white tabular-nums">
              {clock.time}
            </div>
            <div className="mt-0.5 text-sm font-medium capitalize text-[#C3E7EC]/80">
              {clock.dateLabel}
            </div>
          </div>
        </div>
      </header>

      {/* 12-Column Focal Stage */}
      <main className="relative z-10 grid min-h-0 flex-1 grid-cols-1 gap-6 px-8 py-4 lg:grid-cols-12">
        {/* Left 8 columns: Current Call Hero */}
        <section
          aria-live="polite"
          aria-atomic="true"
          className={`relative flex min-h-0 flex-col justify-between overflow-hidden rounded-3xl border bg-white/[0.05] p-8 shadow-[0_24px_60px_rgba(8,14,22,0.45)] backdrop-blur-md transition-colors duration-500 lg:col-span-8 xl:p-12 ${
            highlightCall
              ? "animate-tv-spotlight-pulse border-[#9ED8DF]/80"
              : "border-[#9ED8DF]/25"
          }`}
        >
          {loadingCalls ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
              <span
                aria-hidden="true"
                className="h-12 w-12 animate-spin rounded-full border-4 border-white/15 border-t-[#9ED8DF]"
              />
              <p className="text-xl font-medium text-[#C3E7EC]">Carregando painel...</p>
            </div>
          ) : currentCall === null ? (
            <div className="flex flex-1 flex-col items-center justify-center text-center">
              <div className="mb-8 flex h-24 w-24 items-center justify-center rounded-full border border-[#9ED8DF]/30 bg-[#9ED8DF]/10 shadow-[0_12px_36px_rgba(8,14,22,0.35)]">
                <svg
                  viewBox="0 0 64 64"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-12 w-12 text-[#9ED8DF]"
                  aria-hidden="true"
                >
                  <path
                    d="M24.5 9.5C22.2 9.5 20.5 11.1 20.5 13.4"
                    stroke="currentColor"
                    strokeWidth="3.4"
                    strokeLinecap="round"
                  />
                  <circle cx="25.2" cy="9.5" r="2.6" fill="currentColor" />
                  <path
                    d="M47.5 9.5C49.8 9.5 51.5 11.1 51.5 13.4"
                    stroke="currentColor"
                    strokeWidth="3.4"
                    strokeLinecap="round"
                  />
                  <circle cx="46.8" cy="9.5" r="2.6" fill="currentColor" />
                  <path
                    d="M20.5 13.4V20.5C20.5 29.8 27.3 36.8 36 36.8C44.7 36.8 51.5 29.8 51.5 20.5V13.4"
                    stroke="currentColor"
                    strokeWidth="3.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M36 36.8V45.8C36 52.3 30.8 57.5 24.2 57.5C17.6 57.5 12.5 52.3 12.5 45.8V39.2"
                    stroke="currentColor"
                    strokeWidth="3.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <circle
                    cx="12.5"
                    cy="33.2"
                    r="6.2"
                    stroke="currentColor"
                    strokeWidth="3.2"
                    fill="rgba(158, 216, 223, 0.2)"
                  />
                  <circle cx="12.5" cy="33.2" r="2.4" fill="#FFFFFF" />
                </svg>
              </div>
              <h1 className="text-[clamp(2.25rem,4.2vw,4rem)] font-extrabold leading-tight tracking-[-0.03em] text-white">
                Bem-vindo à {brandName}
              </h1>
              <p className="mt-4 max-w-2xl text-xl font-medium text-[#C3E7EC]/85 xl:text-2xl">
                Aguarde ser chamado no painel
              </p>
            </div>
          ) : (
            <div
              key={callAnimationKey}
              className="animate-tv-call-enter flex flex-1 flex-col justify-between"
            >
              {/* Queue number pill & call timestamp */}
              <div className="flex flex-wrap items-center justify-between gap-4">
                <span className="inline-flex items-center gap-3 rounded-2xl border border-[#9ED8DF]/35 bg-[#9ED8DF]/15 px-5 py-2 text-xl font-extrabold tracking-[0.06em] text-[#E6F6F8] tabular-nums xl:text-2xl">
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 rounded-full bg-[#9ED8DF]"
                  />
                  <span>SENHA {currentCall.queueNumber}</span>
                </span>

                <span className="text-base font-medium text-[#C3E7EC]/85 tabular-nums xl:text-lg">
                  Chamado às {formatCalledTimeBahia(currentCall.calledAt)}
                </span>
              </div>

              {/* Massive ultra-legible Patient Name */}
              <div className="my-auto py-4">
                <h1 className="break-words text-[clamp(2.5rem,5.5vw,5.25rem)] font-extrabold leading-[1.06] tracking-[-0.03em] text-white">
                  {getDisplayName(currentCall)}
                </h1>
              </div>

              {/* High-contrast coastal-aqua destination pill */}
              <div>
                <div className="inline-flex max-w-full items-center gap-4 rounded-2xl bg-[#9ED8DF] px-7 py-4 text-[#16212E] shadow-[0_12px_32px_rgba(8,14,22,0.35)] xl:px-9 xl:py-5">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    className="h-8 w-8 shrink-0 xl:h-10 xl:w-10"
                    stroke="currentColor"
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <line x1="5" y1="12" x2="19" y2="12" />
                    <polyline points="12 5 19 12 12 19" />
                  </svg>
                  <span className="truncate text-2xl font-extrabold tracking-[-0.02em] sm:text-3xl xl:text-4xl">
                    Dirija-se ao {currentCall.roomName}
                  </span>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Right 4 columns: Últimas Chamadas */}
        <aside className="flex min-h-0 flex-col rounded-3xl border border-white/12 bg-white/[0.04] p-6 shadow-[0_20px_50px_rgba(8,14,22,0.38)] backdrop-blur-md lg:col-span-4 xl:p-7">
          <div className="mb-5 flex shrink-0 items-center justify-between border-b border-white/10 pb-4">
            <h2 className="text-xl font-bold tracking-[-0.02em] text-white xl:text-2xl">
              Últimas Chamadas
            </h2>
            <span className="rounded-full border border-[#9ED8DF]/25 bg-[#9ED8DF]/12 px-3 py-1 text-sm font-bold text-[#9ED8DF] tabular-nums">
              {recentCalls.length}
            </span>
          </div>

          {recentCalls.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-2xl border border-white/8 bg-white/[0.02] p-6 text-center">
              <p className="text-base font-medium text-[#C3E7EC]/75">
                Nenhuma chamada anterior hoje.
              </p>
            </div>
          ) : (
            <ol className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
              {recentCalls.map((item) => (
                <li
                  key={`${item.id}-${item.calledAt}`}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#16212E]/65 px-4 py-3.5 xl:px-5 xl:py-4"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex shrink-0 items-center rounded-lg bg-white/10 px-2.5 py-0.5 text-sm font-bold text-[#C3E7EC] tabular-nums">
                        {item.queueNumber}
                      </span>
                      <span className="truncate text-lg font-bold text-white xl:text-xl">
                        {getDisplayName(item)}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="inline-flex max-w-full truncate rounded-lg border border-[#9ED8DF]/25 bg-[#9ED8DF]/12 px-2.5 py-0.5 text-sm font-semibold text-[#9ED8DF]">
                        {item.roomName}
                      </span>
                    </div>
                  </div>
                  <span className="shrink-0 text-base font-semibold text-[#C3E7EC]/80 tabular-nums">
                    {formatCalledTimeBahia(item.calledAt)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </aside>
      </main>

      {/* Auto-Hiding Floating Control Dock */}
      <nav
        aria-label="Controles do painel da TV"
        className={`fixed bottom-12 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-[#9ED8DF]/25 bg-[#0F1822]/90 p-1.5 shadow-[0_18px_48px_rgba(0,0,0,0.55)] backdrop-blur-xl transition-all duration-300 ${
          dockVisible
            ? "translate-y-0 opacity-100"
            : "pointer-events-none translate-y-2 opacity-0"
        }`}
      >
        <button
          type="button"
          onClick={toggleFullscreen}
          aria-pressed={isFullscreen}
          className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold text-[#E6F6F8] transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9ED8DF]"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            className="h-4 w-4 text-[#9ED8DF]"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            {isFullscreen ? (
              <>
                <polyline points="4 14 10 14 10 20" />
                <polyline points="20 10 14 10 14 4" />
                <line x1="14" y1="10" x2="21" y2="3" />
                <line x1="3" y1="21" x2="10" y2="14" />
              </>
            ) : (
              <>
                <polyline points="15 3 21 3 21 9" />
                <polyline points="9 21 3 21 3 15" />
                <line x1="21" y1="3" x2="14" y2="10" />
                <line x1="3" y1="21" x2="10" y2="14" />
              </>
            )}
          </svg>
          <span>{isFullscreen ? "Sair (F)" : "Tela Cheia (F)"}</span>
        </button>

        <span aria-hidden="true" className="h-5 w-px bg-white/15" />

        <button
          type="button"
          onClick={handleToggleSound}
          aria-pressed={soundEnabled}
          className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9ED8DF] ${
            soundEnabled
              ? "bg-[#9ED8DF]/18 text-[#E6F6F8] hover:bg-[#9ED8DF]/26"
              : "text-[#C3E7EC]/65 hover:bg-white/10"
          }`}
        >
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
            {soundEnabled ? (
              <>
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
              </>
            ) : (
              <>
                <line x1="23" y1="9" x2="17" y2="15" />
                <line x1="17" y1="9" x2="23" y2="15" />
              </>
            )}
          </svg>
          <span>Som</span>
        </button>

        <button
          type="button"
          onClick={handleToggleVoice}
          aria-pressed={voiceEnabled}
          className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9ED8DF] ${
            voiceEnabled
              ? "bg-[#9ED8DF]/18 text-[#E6F6F8] hover:bg-[#9ED8DF]/26"
              : "text-[#C3E7EC]/65 hover:bg-white/10"
          }`}
        >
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
            <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
            <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
            <line x1="12" y1="19" x2="12" y2="23" />
            <line x1="8" y1="23" x2="16" y2="23" />
          </svg>
          <span>Voz</span>
        </button>

        {calls?.fullNamesAllowed === true && (
          <button
            type="button"
            onClick={() => setPrivacyMode((prev) => !prev)}
            aria-pressed={privacyMode}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9ED8DF] ${
              privacyMode
                ? "bg-[#9ED8DF]/18 text-[#E6F6F8] hover:bg-[#9ED8DF]/26"
                : "text-[#C3E7EC]/65 hover:bg-white/10"
            }`}
          >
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
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
            <span>Privacidade: {privacyMode ? "Iniciais" : "Nome"}</span>
          </button>
        )}
      </nav>

      {/* Sleek Slim Footer */}
      <footer className="relative z-10 flex shrink-0 items-center justify-between px-8 py-3 text-xs text-[#9ED8DF]/65">
        <span>{brandName}</span>
        <div className="flex items-center gap-4">
          {loadError !== null ? (
            <span role="status" className="font-medium text-amber-200">
              {loadError}
            </span>
          ) : (
            deviceLabel !== null && <span>{deviceLabel}</span>
          )}
        </div>
      </footer>
    </div>
  );
}
