"use client";

interface FeedbackMessageProps {
  readonly tone: "error" | "success";
  readonly message: string;
  readonly onClose: () => void;
}

/** A dismissible success or error line of the encounter workspace. */
export function FeedbackMessage({ tone, message, onClose }: FeedbackMessageProps) {
  const colors =
    tone === "error"
      ? "border-red-300 bg-red-50 text-red-900"
      : "border-emerald-300 bg-emerald-50 text-emerald-900";
  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium ${colors}`}
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={onClose}
        className={`shrink-0 font-semibold hover:underline ${tone === "error" ? "text-red-800" : "text-emerald-800"}`}
      >
        Fechar
      </button>
    </div>
  );
}
