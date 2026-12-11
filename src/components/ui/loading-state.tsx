export interface LoadingStateProps {
  /** What is loading, read by screen readers ("Carregando pacientes"). */
  readonly label: string;
  /** Skeleton rows, roughly the number of lines that will appear (default 3). */
  readonly rows?: 1 | 2 | 3 | 4 | 5 | 6;
}

const ROW_WIDTHS = ["w-11/12", "w-9/12", "w-10/12", "w-8/12", "w-11/12", "w-7/12"];

/**
 * A skeleton in the shape of the content it stands for, not a spinner in the middle of the
 * page: the layout does not jump when the data arrives. The pulse stops under reduced motion.
 */
export function LoadingState({ label, rows = 3 }: LoadingStateProps) {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-3 py-2">
      <span className="sr-only">{label}</span>
      {ROW_WIDTHS.slice(0, rows).map((width, index) => (
        <span
          // The rows never reorder: the index is their identity.
          key={index}
          data-skeleton-row
          aria-hidden="true"
          className={`block h-4 rounded-md bg-neutral-200 motion-safe:animate-pulse ${width}`}
        />
      ))}
    </div>
  );
}
