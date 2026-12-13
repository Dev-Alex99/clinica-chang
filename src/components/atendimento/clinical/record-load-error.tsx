interface RecordLoadErrorProps {
  readonly message: string;
  readonly onRetry: () => void;
}

/** The prontuário did not load: editing stays blocked so no existing record is overwritten. */
export function RecordLoadError({ message, onRetry }: RecordLoadErrorProps) {
  return (
    <div
      role="alert"
      className="rounded-2xl border border-danger-300 bg-danger-50 p-8 text-center text-sm text-danger-900"
    >
      <p className="font-bold">O prontuário não foi carregado</p>
      <p className="mt-1">{message}</p>
      <p className="mt-1 text-xs">
        A edição está bloqueada para não sobrescrever um registro existente.
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-3 min-h-10 rounded-xl bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
      >
        Tentar novamente
      </button>
    </div>
  );
}
