import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import type { FeedbackBanner } from "./workspace-model";

/** Outcome of the last action in the workspace (saved, signed, finished...). */
export function WorkspaceFeedback({ feedback }: { readonly feedback: FeedbackBanner }) {
  return <InlineAlert tone={feedback.kind}>{feedback.message}</InlineAlert>;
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
    <InlineAlert tone="error" title="Erro ao carregar o prontuário psicológico">
      <p>{message}</p>
      <p>A edição está bloqueada para não sobrescrever um registro existente.</p>
      <div className="mt-2">
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Tentar novamente
        </Button>
      </div>
    </InlineAlert>
  );
}
