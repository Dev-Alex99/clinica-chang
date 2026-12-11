import Link from "next/link";

export interface QueueAlert {
  readonly kind: "conflict" | "error" | "info";
  readonly message: string;
  /** Where the professional fixes the problem, e.g. the prontuário that still needs a signature. */
  readonly action?: { readonly href: string; readonly label: string };
}

const KIND_CLASSES: Record<QueueAlert["kind"], string> = {
  conflict: "border-amber-200 bg-amber-50 text-amber-900",
  error: "border-rose-200 bg-rose-50 text-rose-900",
  info: "border-[#C3E7EC] bg-[#E6F6F8] text-[#263547]",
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
      className={`flex items-start justify-between gap-4 rounded-xl border px-4 py-2.5 text-xs ${KIND_CLASSES[alert.kind]}`}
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
              <Link href={alert.action.href} className="font-semibold underline underline-offset-2">
                {alert.action.label}
              </Link>
            </>
          )}
        </p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium opacity-75 transition hover:opacity-100"
        aria-label="Fechar aviso"
      >
        Fechar
      </button>
    </div>
  );
}
