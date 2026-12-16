import { LoadingState } from "@/components/ui/loading-state";

interface RecordLoadErrorProps {
  readonly message: string;
  readonly onRetry: () => void;
}

/** The prontuário did not load: editing stays blocked so no existing record is overwritten. */
export function RecordLoadError({ message, onRetry }: RecordLoadErrorProps) {
  return (
    <div
      role="alert"
      className="rounded-lg border border-danger-300 bg-danger-50 p-8 text-center text-sm text-danger-900"
    >
      <p className="font-bold">O prontuário não foi carregado</p>
      <p className="mt-1">{message}</p>
      <p className="mt-1 text-xs">
        A edição está bloqueada para não sobrescrever um registro existente.
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-3 min-h-10 rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
      >
        Tentar novamente
      </button>
    </div>
  );
}

/**
 * The prontuário is on its way. It announces itself busy (`aria-busy`): the page grows by the
 * whole SOAP form when the record arrives, so nothing should be measured or scrolled before.
 */
export function RecordLoading() {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-6">
      <LoadingState label="Carregando prontuário do atendimento" rows={5} />
    </div>
  );
}
