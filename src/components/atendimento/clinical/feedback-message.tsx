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
      ? "border-danger-300 bg-danger-50 text-danger-900"
      : "border-success-300 bg-success-50 text-success-900";
  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium ${colors}`}
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={onClose}
        className={`shrink-0 font-semibold hover:underline ${tone === "error" ? "text-danger-800" : "text-success-800"}`}
      >
        Fechar
      </button>
    </div>
  );
}
