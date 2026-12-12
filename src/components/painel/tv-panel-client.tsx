"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cancelSpeech, playWarmHarmonicChime, speakPatientCall } from "./tv-audio";
import { TvControlDock } from "./tv-control-dock";
import { formatTvClock, remainingSecondsUntil } from "./tv-format";
import { TvLiveDisplay } from "./tv-live-display";
import type { StreamConnectionState } from "./tv-live-display";
import {
  apiErrorMessage,
  painelCallsResponseSchema,
  pairRequestResponseSchema,
  pairStatusResponseSchema,
  readJson,
} from "./tv-panel-api";
import type { PainelCallItem, PainelCalls } from "./tv-panel-api";
import { TvPairingScreen } from "./tv-pairing-screen";

export interface TvPanelClientProps {
  readonly initialPaired: boolean;
  readonly initialLabel: string | null;
  readonly initialPendingCode: string | null;
  readonly initialExpiresAt: string | null;
  /** The paired TV's clinic, or the platform name until one pairs it (the page then reloads). */
  readonly brandName: string;
}

const PAIR_STATUS_POLL_INTERVAL_MS = 3_000;
const FALLBACK_POLL_INTERVAL_MS = 30_000;
const CALL_HIGHLIGHT_DURATION_MS = 3_200;
const DOCK_AUTO_HIDE_MS = 5_000;
const VOICE_DELAY_AFTER_CHIME_MS = 720;
const RECENT_CALLS_SHOWN = 5;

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

  // Live TV display state
  const [calls, setCalls] = useState<PainelCalls | null>(null);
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

  // The wall clock starts on the client: a server-rendered second would never match it.
  const [now, setNow] = useState<Date | null>(null);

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

  // Live Bahia clock, which also drives the pairing countdown
  useEffect(() => {
    const tick = (): void => {
      setNow(new Date());
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);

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
      cancelSpeech();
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

      const payload = await readJson(response);
      const parsed = pairRequestResponseSchema.safeParse(payload);

      if (!response.ok || !parsed.success) {
        setPairingError(
          apiErrorMessage(payload, "Não foi possível gerar o código. Tente novamente."),
        );
        return;
      }

      setPairingCode(parsed.data.data.pairingCode);
      setPairingExpiresAt(parsed.data.data.expiresAt);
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
      pairingCode !== null && remainingSecondsUntil(pairingExpiresAt, Date.now()) > 0;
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

        const parsed = pairStatusResponseSchema.safeParse(await readJson(response));
        if (!parsed.success || cancelled) {
          return;
        }
        const statusData = parsed.data.data;

        if (statusData.status === "PAIRED") {
          window.location.reload();
          return;
        }

        const { pairingCode: pendingCode, expiresAt } = statusData;
        if (
          statusData.status === "PENDING" &&
          pendingCode !== undefined &&
          expiresAt !== undefined
        ) {
          setPairingCode((prev) => prev ?? pendingCode);
          setPairingExpiresAt((prev) => prev ?? expiresAt);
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

  const announceCall = useCallback((nextCall: PainelCallItem): void => {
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

      const parsed = response.ok
        ? painelCallsResponseSchema.safeParse(await readJson(response))
        : null;
      if (parsed === null || !parsed.success) {
        setLoadError("Não foi possível atualizar as chamadas do painel.");
        return;
      }

      const nextData = parsed.data.data;
      setCalls(nextData);
      setLoadError(null);

      const nextCall = nextData.currentCall;
      const nextKey = nextCall !== null ? `${nextCall.id}:${nextCall.calledAt}` : null;

      if (!hasInitializedCallRef.current) {
        hasInitializedCallRef.current = true;
        lastCallKeyRef.current = nextKey;
      } else if (nextCall !== null && nextKey !== null && nextKey !== lastCallKeyRef.current) {
        lastCallKeyRef.current = nextKey;
        announceCall(nextCall);
      } else if (nextKey === null) {
        lastCallKeyRef.current = null;
      }
    } catch {
      setLoadError("Falha de conexão com o servidor. Tentando reconectar…");
    } finally {
      setLoadingCalls(false);
    }
  }, [handleRevokedSession, announceCall]);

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
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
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
      if (!next) {
        cancelSpeech();
      }
      return next;
    });
  };

  const clock = now === null ? null : formatTvClock(now);

  if (!paired) {
    return (
      <TvPairingScreen
        clock={clock}
        pairingCode={pairingCode}
        remainingSeconds={
          now === null ? null : remainingSecondsUntil(pairingExpiresAt, now.getTime())
        }
        generatingCode={generatingCode}
        pairingError={pairingError}
        onRequestNewCode={() => {
          void requestNewPairingCode();
        }}
      />
    );
  }

  return (
    <>
      <TvLiveDisplay
        brandName={brandName}
        clock={clock}
        loading={loadingCalls}
        currentCall={calls?.currentCall ?? null}
        recentCalls={calls?.recentCalls.slice(0, RECENT_CALLS_SHOWN) ?? []}
        displayName={(item) => (privacyMode ? item.privacyDisplayName : item.fullDisplayName)}
        callAnimationKey={callAnimationKey}
        highlightCall={highlightCall}
        connectionState={connectionState}
        loadError={loadError}
        deviceLabel={deviceLabel}
      />
      <TvControlDock
        visible={dockVisible}
        isFullscreen={isFullscreen}
        soundEnabled={soundEnabled}
        voiceEnabled={voiceEnabled}
        privacyMode={calls?.fullNamesAllowed === true ? privacyMode : null}
        onToggleFullscreen={toggleFullscreen}
        onToggleSound={handleToggleSound}
        onToggleVoice={handleToggleVoice}
        onTogglePrivacy={() => setPrivacyMode((prev) => !prev)}
      />
    </>
  );
}
