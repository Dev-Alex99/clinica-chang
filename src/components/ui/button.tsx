import { AppLink } from "./app-link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { SpinnerIcon } from "./icons";

/**
 * - `primary`: the one main action of a context (jade). Never two on the same panel.
 * - `secondary`: every other action (neutral border).
 * - `ghost`: low-weight actions inside dense rows and toolbars.
 * - `danger`: only inside a confirmation or an ActionMenu, never as a row's visible default.
 */
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

/** `sm` is 32 px for dense rows; `md` is 40 px. Both grow to 44 px on touch screens. */
export type ButtonSize = "sm" | "md";

interface ButtonLookProps {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  /** A leading icon from `./icons`; decorative, the label names the action. */
  readonly icon?: ReactNode;
  readonly children: ReactNode;
}

const BASE =
  "inline-flex items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap " +
  "transition-colors pointer-coarse:min-h-11 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 " +
  "disabled:cursor-not-allowed disabled:opacity-60";

const VARIANT_CLASS: Readonly<Record<ButtonVariant, string>> = {
  primary: "bg-primary-600 text-white hover:bg-primary-700 active:bg-primary-800",
  secondary:
    "border border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-100 active:bg-neutral-200",
  ghost: "bg-transparent text-neutral-700 hover:bg-neutral-100 active:bg-neutral-200",
  danger: "bg-danger-solid text-white hover:bg-danger-700 active:bg-danger-800",
};

const SIZE_CLASS: Readonly<Record<ButtonSize, string>> = {
  sm: "h-8 px-3 text-sm",
  md: "h-10 px-4 text-sm",
};

function buttonClass(variant: ButtonVariant, size: ButtonSize): string {
  return `${BASE} ${VARIANT_CLASS[variant]} ${SIZE_CLASS[size]}`;
}

export interface ButtonProps
  extends
    ButtonLookProps,
    Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "style" | "children"> {
  /** Disables the button and shows a spinner in place of the icon; the label stays. */
  readonly loading?: boolean;
}

export function Button({
  variant = "secondary",
  size = "md",
  icon,
  loading = false,
  disabled = false,
  type = "button",
  children,
  ...rest
}: ButtonProps) {
  const leading = loading ? <SpinnerIcon /> : icon;
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClass(variant, size)}
    >
      {leading}
      {children}
    </button>
  );
}

export interface ButtonLinkProps extends ButtonLookProps {
  readonly href: string;
  /**
   * - `page` (default): a route of the app, followed with a client-side navigation.
   * - `download`: a file the API serves (a CSV), saved instead of opened.
   * - `external`: a document or another site in a new tab (a receipt PDF), without the opener.
   */
  readonly target?: "page" | "download" | "external";
  /** `"page"` when the link points at the current route. */
  readonly "aria-current"?: "page";
  /** The accessible name when the visible label is not enough on its own ("Recibo" in a row). */
  readonly "aria-label"?: string;
}

/** A navigation that looks like a Button: it changes the URL, so it is a link. */
export function ButtonLink({
  variant = "secondary",
  size = "md",
  icon,
  href,
  target = "page",
  children,
  "aria-current": ariaCurrent,
  "aria-label": ariaLabel,
}: ButtonLinkProps) {
  const className = buttonClass(variant, size);
  if (target === "page") {
    return (
      <AppLink href={href} aria-current={ariaCurrent} aria-label={ariaLabel} className={className}>
        {icon}
        {children}
      </AppLink>
    );
  }
  // A file or another site is not a route: a Next.js <Link> would try a client-side navigation.
  return (
    <a
      href={href}
      aria-label={ariaLabel}
      className={className}
      {...(target === "download"
        ? { download: true }
        : { target: "_blank", rel: "noopener noreferrer" })}
    >
      {icon}
      {children}
    </a>
  );
}
