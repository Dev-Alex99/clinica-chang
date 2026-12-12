/*
 * The TV's own icons: the interface's 24-unit grid and round strokes (src/components/ui/icons.tsx),
 * at the sizes a screen read from across a waiting room needs. Decorative: the text beside each
 * icon names the action.
 */
import type { ReactNode } from "react";

type TvIconSize = "dock" | "destination";

const SIZE_CLASS: Readonly<Record<TvIconSize, string>> = {
  dock: "h-5 w-5",
  destination: "h-8 w-8 xl:h-10 xl:w-10",
};

function TvSvg({
  size,
  strokeWidth = 2,
  children,
}: {
  readonly size: TvIconSize;
  readonly strokeWidth?: number;
  readonly children: ReactNode;
}) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className={`${SIZE_CLASS[size]} shrink-0`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

export function ArrowRightTvIcon() {
  return (
    <TvSvg size="destination" strokeWidth={2.5}>
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </TvSvg>
  );
}

export function FullscreenIcon({ active }: { readonly active: boolean }) {
  return (
    <TvSvg size="dock">
      {active ? (
        <>
          <path d="M4 14h6v6" />
          <path d="M20 10h-6V4" />
          <path d="m14 10 7-7" />
          <path d="m3 21 7-7" />
        </>
      ) : (
        <>
          <path d="M15 3h6v6" />
          <path d="M9 21H3v-6" />
          <path d="m21 3-7 7" />
          <path d="m3 21 7-7" />
        </>
      )}
    </TvSvg>
  );
}

export function VolumeIcon({ muted }: { readonly muted: boolean }) {
  return (
    <TvSvg size="dock">
      <path d="M11 5 6 9H2v6h4l5 4V5Z" />
      {muted ? (
        <>
          <path d="m23 9-6 6" />
          <path d="m17 9 6 6" />
        </>
      ) : (
        <>
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </>
      )}
    </TvSvg>
  );
}

export function MicIcon() {
  return (
    <TvSvg size="dock">
      <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3Z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <path d="M12 19v4" />
      <path d="M8 23h8" />
    </TvSvg>
  );
}

export function ShieldIcon() {
  return (
    <TvSvg size="dock">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
    </TvSvg>
  );
}
