"use client";

import { useEffect, useRef, useState } from "react";
import { useFeatureFlags } from "@/components/layout/feature-flags";

interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  readonly [index: number]: SpeechRecognitionResultLike | undefined;
}

interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  readonly error: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

type WindowWithSpeechRecognition = Window & {
  readonly SpeechRecognition?: SpeechRecognitionConstructor;
  readonly webkitSpeechRecognition?: SpeechRecognitionConstructor;
};

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") {
    return null;
  }
  const win = window as WindowWithSpeechRecognition;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export interface VoiceDictationButtonProps {
  readonly onTranscript: (text: string) => void;
  readonly disabled?: boolean;
  readonly label?: string;
  readonly ariaLabel?: string;
  readonly className?: string;
}

export function VoiceDictationButton({
  onTranscript,
  disabled = false,
  label = "Ditar",
  ariaLabel,
  className = "",
}: VoiceDictationButtonProps) {
  const { voiceDictation } = useFeatureFlags();
  const [isSupported, setIsSupported] = useState(false);
  const [isListening, setIsListening] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const onTranscriptRef = useRef(onTranscript);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  useEffect(() => {
    setIsSupported(getSpeechRecognitionConstructor() !== null);
    return () => {
      if (recognitionRef.current !== null) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore abort errors during unmount
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (disabled && recognitionRef.current !== null) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors when disabling
      }
      setIsListening(false);
    }
  }, [disabled]);

  if (!voiceDictation || !isSupported || disabled) {
    return null;
  }

  function handleToggle(): void {
    if (isListening) {
      if (recognitionRef.current !== null) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore stop errors
        }
      }
      setIsListening(false);
      return;
    }

    const SpeechCtor = getSpeechRecognitionConstructor();
    if (SpeechCtor === null) {
      return;
    }

    if (recognitionRef.current !== null) {
      try {
        recognitionRef.current.abort();
      } catch {
        // Ignore cleanup errors
      }
    }

    const recognition = new SpeechCtor();
    recognition.lang = "pt-BR";
    recognition.continuous = true;
    recognition.interimResults = false;

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      const parts: string[] = [];
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (result !== undefined && result.isFinal) {
          const alt = result[0];
          const text = alt?.transcript.trim() ?? "";
          if (text.length > 0) {
            parts.push(text);
          }
        }
      }
      if (parts.length > 0) {
        onTranscriptRef.current(parts.join(" "));
      }
    };

    recognition.onerror = () => {
      setIsListening(false);
      recognitionRef.current = null;
    };

    recognition.onend = () => {
      setIsListening(false);
      recognitionRef.current = null;
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setIsListening(true);
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
    }
  }

  const effectiveAriaLabel =
    ariaLabel ?? (isListening ? "Parar ditado por voz" : `${label} por voz`);

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label={effectiveAriaLabel}
      aria-pressed={isListening}
      title={isListening ? "Clique para encerrar o ditado (pt-BR)" : "Ditado por voz (pt-BR)"}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-accent ${
        isListening
          ? "border-danger-300 bg-danger-50 text-danger-800 hover:bg-danger-100"
          : "border-neutral-200 bg-neutral-50 text-primary-700 hover:border-primary-300 hover:bg-primary-50 hover:text-neutral-900"
      } ${className}`}
    >
      {isListening ? (
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-danger-600"
        />
      ) : (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-3 w-3 shrink-0"
        >
          <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
          <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
          <line x1="12" x2="12" y1="19" y2="22" />
        </svg>
      )}
      <span>{isListening ? "Ouvindo..." : label}</span>
    </button>
  );
}
