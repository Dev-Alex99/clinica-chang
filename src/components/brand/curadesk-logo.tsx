/*
 * CuraDesk platform logo, direction "B · Acolhida" (wiki/decisions/brand-identity-and-theme.md):
 * an entrance arch (jade) with its lit doorway (lavender). The wordmark is Sora 600 at 26px with
 * -0.03em tracking, converted to outlines so it renders the same without the font.
 */

/** `light` on white or light surfaces, `dark` on dark ones, `mono` in the current text colour. */
export type CuraDeskTone = "light" | "dark" | "mono";

const ARCH = "M5 44V25A19 19 0 0 1 43 25V44Z";
const DOOR = "M17 44V30A7 7 0 0 1 31 30V44Z";
const WORDMARK_CURA =
  "M58.31 33.99Q56.47 33.99 55.13 33.38Q53.78 32.76 52.89 31.71Q52 30.67 51.56 29.37Q51.12 28.07 51.12 26.71V26.22Q51.12 24.8 51.57 23.49Q52.03 22.18 52.93 21.14Q53.84 20.11 55.17 19.5Q56.51 18.89 58.28 18.89Q60.14 18.89 61.59 19.6Q63.04 20.32 63.91 21.59Q64.78 22.87 64.89 24.56H61.38Q61.24 23.48 60.46 22.74Q59.67 22.01 58.28 22.01Q57.09 22.01 56.3 22.58Q55.51 23.15 55.12 24.15Q54.73 25.15 54.73 26.47Q54.73 27.71 55.1 28.72Q55.47 29.73 56.27 30.3Q57.06 30.87 58.31 30.87Q59.26 30.87 59.93 30.54Q60.61 30.2 61.01 29.61Q61.41 29.02 61.5 28.25H65.02Q64.92 29.98 64.03 31.26Q63.13 32.55 61.65 33.27Q60.18 33.99 58.31 33.99ZM71.94 33.94Q69.49 33.94 68.15 32.34Q66.82 30.73 66.82 27.56V19.37H70.44V27.87Q70.44 29.17 71.16 29.93Q71.89 30.69 73.13 30.69Q74.39 30.69 75.18 29.89Q75.97 29.09 75.97 27.71V19.37H79.59V33.5H76.73V27.51H77.01Q77.01 29.64 76.46 31.07Q75.91 32.5 74.82 33.22Q73.74 33.94 72.1 33.94ZM82.97 33.5V19.38H85.83V25.36H85.75Q85.75 22.33 87.05 20.77Q88.35 19.2 90.87 19.2H91.39V22.35H90.4Q88.57 22.35 87.58 23.33Q86.58 24.31 86.58 26.16V33.5ZM101.57 33.5V29.31H100.97V24.66Q100.97 23.45 100.38 22.85Q99.78 22.24 98.54 22.24Q97.89 22.24 96.98 22.27Q96.07 22.29 95.15 22.33Q94.23 22.37 93.5 22.42V19.36Q94.1 19.3 94.84 19.26Q95.59 19.21 96.39 19.19Q97.19 19.17 97.89 19.17Q100.06 19.17 101.51 19.75Q102.96 20.33 103.7 21.55Q104.43 22.77 104.43 24.75V33.5ZM97.02 33.86Q95.49 33.86 94.34 33.32Q93.19 32.78 92.55 31.76Q91.91 30.74 91.91 29.31Q91.91 27.77 92.67 26.77Q93.43 25.78 94.82 25.29Q96.22 24.8 98.09 24.8H101.36V26.96H98.03Q96.8 26.96 96.14 27.57Q95.47 28.17 95.47 29.14Q95.47 30.11 96.14 30.7Q96.8 31.29 98.03 31.29Q98.79 31.29 99.43 31.02Q100.08 30.74 100.5 30.09Q100.92 29.43 100.97 28.27L101.86 29.29Q101.73 30.77 101.14 31.78Q100.56 32.8 99.53 33.33Q98.5 33.86 97.02 33.86Z";
const WORDMARK_DESK =
  "M113.39 33.97Q111.89 33.97 110.65 33.42Q109.41 32.88 108.5 31.89Q107.59 30.91 107.1 29.6Q106.6 28.29 106.6 26.75V26.21Q106.6 24.69 107.08 23.37Q107.55 22.05 108.43 21.05Q109.31 20.06 110.53 19.5Q111.76 18.94 113.27 18.94Q114.93 18.94 116.2 19.66Q117.47 20.37 118.22 21.8Q118.96 23.23 119.04 25.39L117.98 24.15V14.52H121.59V33.5H118.73V27.51H119.35Q119.28 29.65 118.47 31.09Q117.66 32.54 116.35 33.25Q115.04 33.97 113.39 33.97ZM114.19 30.93Q115.26 30.93 116.14 30.45Q117.01 29.96 117.55 29.05Q118.08 28.13 118.08 26.87V25.83Q118.08 24.59 117.53 23.74Q116.99 22.89 116.1 22.44Q115.22 21.98 114.18 21.98Q113.02 21.98 112.13 22.55Q111.23 23.11 110.72 24.12Q110.22 25.13 110.22 26.48Q110.22 27.83 110.73 28.83Q111.24 29.83 112.15 30.38Q113.05 30.93 114.19 30.93ZM131.25 33.99Q129.43 33.99 128.06 33.37Q126.7 32.75 125.8 31.7Q124.91 30.65 124.45 29.35Q124 28.05 124 26.69V26.19Q124 24.79 124.45 23.48Q124.91 22.18 125.8 21.14Q126.69 20.11 128.02 19.5Q129.35 18.89 131.09 18.89Q133.38 18.89 134.92 19.9Q136.46 20.9 137.25 22.52Q138.04 24.14 138.04 26.01V27.32H125.53V25.12H135.76L134.66 26.19Q134.66 24.84 134.26 23.88Q133.86 22.92 133.08 22.4Q132.29 21.88 131.09 21.88Q129.88 21.88 129.05 22.43Q128.22 22.98 127.8 24Q127.38 25.02 127.38 26.45Q127.38 27.79 127.79 28.82Q128.19 29.85 129.05 30.43Q129.91 31 131.25 31Q132.56 31 133.39 30.47Q134.23 29.94 134.46 29.17H137.79Q137.49 30.61 136.6 31.71Q135.71 32.8 134.35 33.4Q132.99 33.99 131.25 33.99ZM145.39 33.94Q142.47 33.94 140.82 32.71Q139.18 31.48 139.09 29.3H142.34Q142.42 30.03 143.15 30.62Q143.89 31.21 145.45 31.21Q146.73 31.21 147.51 30.74Q148.28 30.28 148.28 29.48Q148.28 28.78 147.69 28.36Q147.11 27.95 145.69 27.81L144.44 27.68Q142.08 27.43 140.8 26.33Q139.53 25.23 139.53 23.43Q139.53 21.97 140.26 20.98Q140.99 19.99 142.27 19.48Q143.56 18.97 145.22 18.97Q147.84 18.97 149.45 20.12Q151.06 21.27 151.14 23.48H147.89Q147.82 22.74 147.16 22.22Q146.49 21.7 145.2 21.7Q144.07 21.7 143.44 22.14Q142.81 22.58 142.81 23.3Q142.81 23.96 143.31 24.32Q143.82 24.69 144.96 24.82L146.21 24.95Q148.71 25.21 150.13 26.32Q151.56 27.44 151.56 29.35Q151.56 30.74 150.79 31.78Q150.02 32.81 148.64 33.38Q147.25 33.94 145.39 33.94ZM163.65 33.5 158.91 26.91H156.81L162.8 19.38H166.58L161.03 26.32L161.12 24.52L167.73 33.5ZM153.77 33.5V14.52H157.38V33.5Z";

const TONES: Record<
  Exclude<CuraDeskTone, "mono">,
  { arch: string; door: string; cura: string; desk: string }
> = {
  light: {
    arch: "var(--color-primary-600)",
    door: "var(--color-accent)",
    cura: "var(--color-neutral-950)",
    desk: "var(--color-primary-600)",
  },
  dark: {
    arch: "var(--color-primary-500)",
    door: "var(--color-accent)",
    cura: "var(--color-neutral-50)",
    desk: "var(--color-primary-300)",
  },
};

interface CuraDeskGraphicProps {
  readonly tone?: CuraDeskTone;
  readonly className?: string;
  /** Beside a visible "CuraDesk" text, the graphic is hidden from assistive technology. */
  readonly decorative?: boolean;
}

function accessibility(decorative: boolean) {
  return decorative
    ? ({ "aria-hidden": true } as const)
    : ({ role: "img", "aria-label": "CuraDesk" } as const);
}

function MarkShapes({ tone }: { readonly tone: CuraDeskTone }) {
  if (tone === "mono") {
    return <path d={`${ARCH} ${DOOR}`} fill="currentColor" fillRule="evenodd" />;
  }
  const colors = TONES[tone];
  return (
    <>
      <path d={ARCH} fill={colors.arch} />
      <path d={DOOR} fill={colors.door} />
    </>
  );
}

/** The symbol alone: favicon-sized places, the app header on narrow screens. */
export function CuraDeskMark({
  tone = "light",
  className = "h-8 w-8",
  decorative = false,
}: CuraDeskGraphicProps) {
  return (
    <svg
      viewBox="0 0 48 48"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      focusable="false"
      {...accessibility(decorative)}
    >
      <MarkShapes tone={tone} />
    </svg>
  );
}

/** The horizontal lockup: symbol plus the "curadesk" wordmark. */
export function CuraDeskLogo({
  tone = "light",
  className = "h-8 w-auto",
  decorative = false,
}: CuraDeskGraphicProps) {
  const cura = tone === "mono" ? "currentColor" : TONES[tone].cura;
  const desk = tone === "mono" ? "currentColor" : TONES[tone].desk;
  return (
    <svg
      viewBox="0 0 170 48"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      focusable="false"
      {...accessibility(decorative)}
    >
      <g transform="translate(0 4) scale(.8333)">
        <MarkShapes tone={tone} />
      </g>
      <path d={WORDMARK_CURA} fill={cura} />
      <path d={WORDMARK_DESK} fill={desk} />
    </svg>
  );
}
