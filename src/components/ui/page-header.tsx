import type { ReactNode } from "react";

export interface PageHeaderProps {
  /** The page's only h1, in sentence case ("Sala de espera"). */
  readonly title: string;
  /** One line of context: the date, the clinic, what the page is for. */
  readonly description?: ReactNode;
  /** The page's actions: at most one primary Button, the rest secondary. */
  readonly actions?: ReactNode;
  /** A SubNav for the area's sections, under the title. */
  readonly subNav?: ReactNode;
}

/** The top of every page: h1, description, actions and the area's sub-navigation. */
export function PageHeader({ title, description, actions, subNav }: PageHeaderProps) {
  return (
    <header className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold text-neutral-900">{title}</h1>
          {description === undefined ? null : (
            <p className="mt-1 text-sm text-neutral-600">{description}</p>
          )}
        </div>
        {actions === undefined ? null : (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
      {subNav}
    </header>
  );
}
