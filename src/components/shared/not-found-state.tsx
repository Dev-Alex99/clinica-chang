import { AppLink } from "@/components/ui/app-link";

export interface NotFoundStateProps {
  readonly title: string;
  readonly description: string;
}

/**
 * The app's 404 state: a page heading, what happened and the way back home. Used by the 404 page
 * and by a page whose address is valid but whose record does not exist (a patient's chart).
 */
export function NotFoundState({ title, description }: NotFoundStateProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
      <h1 className="text-xl font-bold text-neutral-900">{title}</h1>
      <p className="text-sm text-neutral-900/80">{description}</p>
      <AppLink
        href="/"
        className="inline-flex min-h-10 items-center rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
      >
        Voltar ao início
      </AppLink>
    </div>
  );
}
