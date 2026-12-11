import type { ShellClinic } from "@/lib/client/clinic-context";

export interface ActiveClinicBadgeProps {
  readonly clinic: ShellClinic;
}

/**
 * The active clinic's name in the header, with the way to the clinic picker. Every member gets
 * the link: the picker is also where an invitation code from another clinic is typed (spec 02,
 * ticket 14), so a member of a single clinic needs it as much as one who can switch.
 */
export function ActiveClinicBadge({ clinic }: ActiveClinicBadgeProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-semibold text-neutral-900" title="Clínica ativa">
        {clinic.displayName}
      </span>
      {/* A full page load: the next clinic starts with no state from this one. */}
      <a
        href="/selecionar-clinica"
        className="rounded-lg px-2 py-1 text-xs font-semibold text-primary-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
      >
        {clinic.canSwitchClinic ? "Trocar clínica / Convites" : "Convites"}
      </a>
    </div>
  );
}
