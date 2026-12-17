import { AppLink } from "@/components/ui/app-link";

export interface QueueAlert {
  readonly kind: "conflict" | "error" | "info";
  readonly message: string;
  /** Where the professional fixes the problem, e.g. the prontuário that still needs a signature. */
  readonly action?: { readonly href: string; readonly label: string };
}

const KIND_CLASSES: Record<QueueAlert["kind"], string> = {
  conflict: "border-warning-200 bg-warning-50 text-warning-900",
  error: "border-danger-200 bg-danger-50 text-danger-900",
  info: "border-neutral-200 bg-primary-50 text-neutral-900",
};

/** Conflict / error banner of the professional's queue. */
export function QueueAlertBanner({
  alert,
  onDismiss,
}: {
  readonly alert: QueueAlert;
  readonly onDismiss: () => void;
}) {
  return (
    <div
      role="alert"
      className={`flex items-start justify-between gap-4 rounded-lg border px-4 py-2.5 text-sm ${KIND_CLASSES[alert.kind]}`}
    >
      <div className="flex items-start gap-2">
        <svg
          className="mt-0.5 h-4 w-4 shrink-0"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-8-5a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-1.5 0v-4.5A.75.75 0 0 1 10 5Zm0 10a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
            clipRule="evenodd"
          />
        </svg>
        <p className="font-medium">
          {alert.message}
          {alert.action !== undefined && (
            <>
              {" "}
              <AppLink
                href={alert.action.href}
                className="font-semibold underline underline-offset-2"
              >
                {alert.action.label}
              </AppLink>
            </>
          )}
        </p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="shrink-0 rounded-md px-2 py-0.5 text-sm font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent-600"
        aria-label="Fechar aviso"
      >
        Fechar
      </button>
    </div>
  );
}
