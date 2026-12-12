/*
 * Icons of the patient list that the shared set in `@/components/ui/icons` does not have yet.
 * Same grid and stroke as that set; decorative, the badge's text names the meaning.
 */

/** The legal priority star (Estatuto da Pessoa Idosa), as the queue's priority badge draws it. */
export function PriorityStarIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className="h-3.5 w-3.5 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
    </svg>
  );
}
