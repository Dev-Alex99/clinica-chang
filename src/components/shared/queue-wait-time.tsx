import { AlertTriangleIcon, ClockIcon } from "@/components/ui/icons";

/** How long a patient has waited, as a tone: calm, attention (15 min) or long (30 min). */
export type WaitTone = "calm" | "attention" | "long";

export function waitTone(minutes: number): WaitTone {
  if (minutes >= 30) {
    return "long";
  }
  if (minutes >= 15) {
    return "attention";
  }
  return "calm";
}

/** "agora", "há 20 min", "há 2h", "há 1h 5min": how long ago, in the queue's words. */
export function formatWaitDuration(minutes: number): string {
  if (minutes < 1) {
    return "agora";
  }
  if (minutes < 60) {
    return `há ${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (remainingMinutes === 0) {
    return `há ${hours}h`;
  }
  return `há ${hours}h ${remainingMinutes}min`;
}

/*
 * A long wait is something to act on, not clinical danger: it stays in the warning tone (red is
 * for critical values and allergies, DESIGN.md) and says so in words and with an icon. It is
 * text, not a pill, so a queue card keeps its pills for the status and the legal priority.
 */
const TONE_CLASS: Readonly<Record<WaitTone, string>> = {
  calm: "text-neutral-600",
  attention: "font-medium text-warning-text",
  long: "font-semibold text-warning-900",
};

/** How long the patient has waited since the check-in, on a reception card or a doctor's row. */
export function QueueWaitTime({ minutes }: { readonly minutes: number }) {
  const tone = waitTone(minutes);
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 text-xs whitespace-nowrap tabular-nums ${TONE_CLASS[tone]}`}
    >
      {tone === "long" ? <AlertTriangleIcon size="sm" /> : <ClockIcon size="sm" />}
      <span>{formatWaitDuration(minutes)}</span>
      {tone === "long" ? <span className="sr-only"> (espera longa)</span> : null}
    </span>
  );
}
