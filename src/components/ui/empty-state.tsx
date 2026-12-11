import type { ReactNode } from "react";

export interface EmptyStateProps {
  /** What is empty, in plain words ("Nenhum paciente aguardando"). */
  readonly title: string;
  /** Why, or what will make something appear here. */
  readonly description?: string | undefined;
  /** The next step, usually one Button or ButtonLink. */
  readonly action?: ReactNode;
}

/** The place of a list or panel with nothing in it: say so, and offer the next step. */
export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-neutral-300 px-6 py-8 text-center">
      <p className="text-sm font-semibold text-neutral-800">{title}</p>
      {description === undefined ? null : (
        <p className="max-w-prose text-sm text-neutral-600">{description}</p>
      )}
      {action === undefined ? null : <div className="mt-2">{action}</div>}
    </div>
  );
}
