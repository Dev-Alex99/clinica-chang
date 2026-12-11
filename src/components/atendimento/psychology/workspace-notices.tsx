import type { FeedbackBanner } from "./workspace-model";

/** Outcome of the last action in the workspace (saved, signed, finished...). */
export function WorkspaceFeedback({ feedback }: { readonly feedback: FeedbackBanner }) {
  return (
    <div
      role="status"
      className={`rounded-xl border px-4 py-2.5 text-xs font-medium ${
        feedback.kind === "success"
          ? "border-emerald-200 bg-emerald-50 text-emerald-900"
          : feedback.kind === "error"
            ? "border-rose-200 bg-rose-50 text-rose-900"
            : "border-[var(--brand-aqua-border)] bg-[#E6F6F8] text-[#263547]"
      }`}
    >
      {feedback.message}
    </div>
  );
}

/** The record could not be loaded: editing stays blocked so an existing record is never overwritten. */
export function WorkspaceLoadError({ message, onRetry }: { readonly message: string; readonly onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-900"
    >
      <p className="font-semibold">Erro ao carregar prontuário psicológico</p>
      <p className="mt-0.5">{message}</p>
      <p className="mt-0.5">
        A edição está bloqueada para não sobrescrever um registro existente.
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-2 min-h-9 rounded-lg bg-[#263547] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1B2735]"
      >
        Tentar novamente
      </button>
    </div>
  );
}
