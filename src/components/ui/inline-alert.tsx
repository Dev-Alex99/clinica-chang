import type { ReactNode, Ref } from "react";
import { AlertCircleIcon, AlertTriangleIcon, CheckCircleIcon, InfoIcon } from "./icons";

export type InlineAlertTone = "info" | "success" | "warning" | "error";

export interface InlineAlertProps {
  readonly tone: InlineAlertTone;
  /** A short summary in bold, when the message needs one. */
  readonly title?: string | undefined;
  /** What happened and, for errors, what to do next. */
  readonly children: ReactNode;
  /** Makes the alert focusable from script (a form's error summary takes focus after a submit). */
  readonly focusRef?: Ref<HTMLDivElement> | undefined;
}

const TONE: Readonly<
  Record<InlineAlertTone, { readonly className: string; readonly icon: ReactNode }>
> = {
  info: { className: "border-info-border bg-info-bg text-info-text", icon: <InfoIcon size="lg" /> },
  success: {
    className: "border-success-border bg-success-bg text-success-text",
    icon: <CheckCircleIcon size="lg" />,
  },
  warning: {
    className: "border-warning-border bg-warning-bg text-warning-text",
    icon: <AlertTriangleIcon size="lg" />,
  },
  error: {
    className: "border-danger-border bg-danger-bg text-danger-text",
    icon: <AlertCircleIcon size="lg" />,
  },
};

/**
 * A message inside the page, next to what it is about. Errors are announced at once
 * (`role="alert"`); the other tones politely (`role="status"`). Icon and text, never colour
 * alone. Render it only when there is something to say: an empty live region says nothing.
 */
export function InlineAlert({ tone, title, children, focusRef }: InlineAlertProps) {
  const { className, icon } = TONE[tone];
  return (
    <div
      ref={focusRef}
      tabIndex={focusRef === undefined ? undefined : -1}
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 ${className}`}
    >
      {icon}
      <div className="min-w-0 flex-1">
        {title === undefined ? null : <p className="font-semibold">{title}</p>}
        <div>{children}</div>
      </div>
    </div>
  );
}
