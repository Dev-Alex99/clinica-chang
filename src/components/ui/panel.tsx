import { useId } from "react";
import type { ReactNode } from "react";

export interface PanelProps {
  /** The panel's h2, in sentence case; it also names the section. */
  readonly title?: string | undefined;
  /** Buttons for the header's right side: at most one primary. */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

/**
 * A white surface for one block of a page, with an optional header (h2 + actions). Panels sit
 * on the page, never inside another Panel: group inside a panel with spacing or a divider.
 */
export function Panel({ title, actions, children }: PanelProps) {
  const titleId = useId();
  const hasHeader = title !== undefined || actions !== undefined;
  return (
    <section
      aria-labelledby={title === undefined ? undefined : titleId}
      className="rounded-lg border border-neutral-200 bg-white"
    >
      {hasHeader ? (
        <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-neutral-200 px-4 py-3">
          {title === undefined ? null : (
            <h2
              id={titleId}
              className="min-w-0 flex-1 basis-40 text-base font-semibold text-neutral-900"
            >
              {title}
            </h2>
          )}
          {actions === undefined ? null : (
            <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>
          )}
        </header>
      ) : null}
      <div className="p-4">{children}</div>
    </section>
  );
}
