import type { SVGProps } from "react";

export type ClinicaChangLogoVariant = "full" | "compact" | "mark";

export interface ClinicaChangLogoProps {
  variant?: ClinicaChangLogoVariant;
  /** Subtle coastal-aqua accent dot/highlight paired with the wordmark. */
  aquaAccent?: boolean;
  /** Optional subtitle displayed below the wordmark in full variant. */
  subtitle?: string;
  /**
   * Wordmark text, always given: the active clinic's name inside a clinic, the clinic that issued
   * the link on public pages, the platform name (`getPlatformName()`) where no clinic applies.
   */
  name: string;
  className?: string;
}

interface StethoscopeMarkProps extends SVGProps<SVGSVGElement> {
  accentDot?: boolean;
}

function StethoscopeMark({
  accentDot = false,
  className,
  ...props
}: StethoscopeMarkProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      {...props}
    >
      {/* Left & right ear tips */}
      <path
        d="M24.5 9.5C22.2 9.5 20.5 11.1 20.5 13.4"
        stroke="currentColor"
        strokeWidth="3.4"
        strokeLinecap="round"
      />
      <circle cx="25.2" cy="9.5" r="2.6" fill="currentColor" />

      <path
        d="M47.5 9.5C49.8 9.5 51.5 11.1 51.5 13.4"
        stroke="currentColor"
        strokeWidth="3.4"
        strokeLinecap="round"
      />
      <circle cx="46.8" cy="9.5" r="2.6" fill="currentColor" />

      {/* Binaural U-shaped headset */}
      <path
        d="M20.5 13.4V20.5C20.5 29.8 27.3 36.8 36 36.8C44.7 36.8 51.5 29.8 51.5 20.5V13.4"
        stroke="currentColor"
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Lower stem curving left to the chestpiece */}
      <path
        d="M36 36.8V45.8C36 52.3 30.8 57.5 24.2 57.5C17.6 57.5 12.5 52.3 12.5 45.8V39.2"
        stroke="currentColor"
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Circular chestpiece (outer ring + inner diaphragm dot) */}
      <circle
        cx="12.5"
        cy="33.2"
        r="6.2"
        stroke="currentColor"
        strokeWidth="3.2"
        fill={accentDot ? "#E6F6F8" : "none"}
      />
      <circle
        cx="12.5"
        cy="33.2"
        r="2.4"
        fill={accentDot ? "#1E7A84" : "currentColor"}
      />
    </svg>
  );
}

export function ClinicaChangLogo({
  variant = "full",
  aquaAccent = false,
  subtitle,
  name,
  className = "",
}: ClinicaChangLogoProps) {
  if (variant === "mark") {
    return (
      <span
        role="img"
        aria-label={name}
        className={`inline-flex items-center justify-center text-[#263547] ${className}`.trim()}
      >
        <StethoscopeMark
          accentDot={aquaAccent}
          aria-hidden="true"
          className="h-9 w-9 shrink-0"
        />
      </span>
    );
  }

  const isCompact = variant === "compact";

  return (
    <span
      className={`inline-flex items-center ${isCompact ? "gap-2" : "gap-2.5"} text-[#263547] select-none ${className}`.trim()}
    >
      <StethoscopeMark
        accentDot={aquaAccent}
        aria-hidden="true"
        className={isCompact ? "h-7 w-7 shrink-0" : "h-9 w-9 shrink-0"}
      />
      <span className="flex flex-col leading-none">
        <span
          className={`inline-flex items-baseline font-bold tracking-[-0.025em] text-[#263547] ${
            isCompact ? "text-base sm:text-lg" : "text-xl sm:text-[1.35rem]"
          }`}
        >
          <span>{name}</span>
          {aquaAccent && (
            <span
              aria-hidden="true"
              className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-[#1E7A84]"
            />
          )}
        </span>
        {!isCompact && subtitle !== undefined && subtitle.length > 0 && (
          <span className="mt-0.5 text-[11px] font-medium tracking-normal text-[#476072]">
            {subtitle}
          </span>
        )}
      </span>
    </span>
  );
}
