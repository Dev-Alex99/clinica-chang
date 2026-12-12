/*
 * The look of the admin forms' labels and controls, the same as `Field` (src/components/ui), for
 * forms whose ids and labels predate it.
 */

export const LABEL_CLASS = "block text-sm font-medium text-neutral-800";

export const CONTROL_CLASS =
  "mt-1 block w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 " +
  "placeholder:text-neutral-500 pointer-coarse:min-h-11 " +
  "focus-visible:border-primary-600 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-600 " +
  "disabled:cursor-not-allowed disabled:bg-neutral-100";

export const HINT_CLASS = "mt-1 text-xs text-neutral-600";

/** Marks a required field next to its label; the control's `required` tells assistive tech. */
export function RequiredMark() {
  return (
    <span aria-hidden="true" className="text-neutral-500">
      {" *"}
    </span>
  );
}
