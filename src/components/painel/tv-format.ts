import { formatLongDatePtBr } from "@/lib/format/dates";

const BAHIA_CLOCK = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Bahia",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const BAHIA_TIME = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Bahia",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export interface TvClock {
  /** "14:05:09", Bahia wall clock. */
  readonly time: string;
  /** "Sábado, 12 de dezembro": the date stands on its own line, so it opens with a capital. */
  readonly dateLabel: string;
}

export function formatTvClock(date: Date): TvClock {
  return { time: BAHIA_CLOCK.format(date), dateLabel: formatLongDatePtBr(date, "sentence-start") };
}

/** "14:05", or "--:--" when the timestamp does not parse. */
export function formatCalledTime(isoString: string): string {
  const date = new Date(isoString);
  return Number.isNaN(date.getTime()) ? "--:--" : BAHIA_TIME.format(date);
}

export function remainingSecondsUntil(expiresAtIso: string | null, nowMs: number): number {
  if (expiresAtIso === null) {
    return 0;
  }
  const expiresMs = Date.parse(expiresAtIso);
  if (Number.isNaN(expiresMs)) {
    return 0;
  }
  return Math.max(0, Math.ceil((expiresMs - nowMs) / 1000));
}

/** "04:07" */
export function formatCountdown(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
