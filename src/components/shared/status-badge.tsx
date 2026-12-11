/*
 * Clinical status signals. Red is reserved for danger, and a critical value always carries three
 * cues at once: solid red fill, the octagon icon and the word "Crítico" (never colour alone).
 */

function OctagonAlertIcon({ className }: { readonly className: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      data-icon="octagon"
      className={className}
    >
      <path
        d="M5.3 1.5h5.4l3.8 3.8v5.4l-3.8 3.8H5.3l-3.8-3.8V5.3z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M8 4.8v3.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="8" cy="10.9" r="0.9" fill="currentColor" />
    </svg>
  );
}

/** A value beyond a panic limit: solid red, octagon, "Crítico". */
export function CriticalBadge({ className = "" }: { readonly className?: string }) {
  return (
    <span
      data-status="critical"
      className={`inline-flex items-center gap-1 rounded-full bg-danger-solid px-1.5 py-px text-[10px] font-bold text-white ${className}`.trim()}
    >
      <OctagonAlertIcon className="h-3 w-3 shrink-0" />
      Crítico
    </span>
  );
}
