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

/**
 * A long wait is something to act on, not clinical danger: it stays in the warning tone (red is
 * for critical values and allergies, DESIGN.md) and says so in words and with an icon.
 */
export const WAIT_TONE_CLASS: Readonly<Record<WaitTone, string>> = {
  calm: "border-neutral-200 bg-neutral-100 text-neutral-700",
  attention: "border-warning-border bg-warning-bg text-warning-text",
  long: "border-warning-300 bg-warning-100 text-warning-900",
};
