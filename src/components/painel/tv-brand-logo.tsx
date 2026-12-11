export function TvBrandLogo({
  name,
  large = false,
}: {
  readonly name: string;
  readonly large?: boolean;
}) {
  return (
    <div className="inline-flex items-center gap-3 select-none">
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={
          large ? "h-11 w-11 shrink-0 text-primary-200" : "h-9 w-9 shrink-0 text-primary-200"
        }
        aria-hidden="true"
      >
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
        <path
          d="M20.5 13.4V20.5C20.5 29.8 27.3 36.8 36 36.8C44.7 36.8 51.5 29.8 51.5 20.5V13.4"
          stroke="currentColor"
          strokeWidth="3.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M36 36.8V45.8C36 52.3 30.8 57.5 24.2 57.5C17.6 57.5 12.5 52.3 12.5 45.8V39.2"
          stroke="currentColor"
          strokeWidth="3.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle
          cx="12.5"
          cy="33.2"
          r="6.2"
          stroke="currentColor"
          strokeWidth="3.2"
          fill="rgba(128, 218, 177, 0.2)"
        />
        <circle cx="12.5" cy="33.2" r="2.4" fill="#FFFFFF" />
      </svg>
      <span
        className={`font-bold tracking-[-0.025em] text-white ${
          large ? "text-2xl sm:text-3xl" : "text-xl sm:text-2xl"
        }`}
      >
        {name}
      </span>
    </div>
  );
}
