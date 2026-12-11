import type { FeedbackBanner } from "./workspace-model";

/** Outcome of the last action in the workspace (saved, signed, finished...). */
export function WorkspaceFeedback({ feedback }: { readonly feedback: FeedbackBanner }) {
  return (
    <div
      role="status"
      className={`rounded-xl border px-4 py-2.5 text-xs font-medium ${
        feedback.kind === "success"
          ? "border-success-200 bg-success-50 text-success-900"
          : feedback.kind === "error"
            ? "border-danger-200 bg-danger-50 text-danger-900"
            : "border-neutral-200 bg-primary-50 text-neutral-900"
      }`}
    >
      {feedback.message}
    </div>
  );
}

/** The record could not be loaded: editing stays blocked so an existing record is never overwritten. */
export function WorkspaceLoadError({
  message,
  onRetry,
}: {
  readonly message: string;
  readonly onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-danger-200 bg-danger-50 px-4 py-2.5 text-xs text-danger-900"
    >
      <p className="font-semibold">Erro ao carregar prontuário psicológico</p>
      <p className="mt-0.5">{message}</p>
      <p className="mt-0.5">A edição está bloqueada para não sobrescrever um registro existente.</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-2 min-h-9 rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700"
      >
        Tentar novamente
      </button>
    </div>
  );
}
