/*
 * CuraDesk platform logo, the "Abraço CD" symbol (wiki/decisions/brand-identity-and-theme.md):
 * two ribbons, a jade C and a lavender D, embrace a central jade dot. Geometry and colours are
 * the ones published by the landing (curadesk-landing@fe50a21, public/brand/). The "CuraDesk"
 * wordmark is Sora 600 at 26px with -0.03em tracking, converted to outlines so it renders the
 * same without the font.
 */

/** `light` on white or light surfaces, `dark` on dark ones, `mono` in the current text colour. */
export type CuraDeskTone = "light" | "dark" | "mono";

const OUTER_RIBBON =
  "M24 7C14.6112 7 7 14.6112 7 24C7 33.3888 14.6112 41 24 41V32.5C19.3056 32.5 15.5 28.6944 15.5 24C15.5 19.3056 19.3056 15.5 24 15.5H37.5C35.2 10.5 30 7 24 7Z";
const INNER_RIBBON =
  "M24 41C33.3888 41 41 33.3888 41 24C41 21.8 40.55 19.7 39.75 17.8H29.5C31.3 19.3 32.5 21.5 32.5 24C32.5 28.6944 28.6944 32.5 24 32.5V41Z";
const WORDMARK_CURA =
  "M60.89 33.99Q58.31 33.99 56.47 33.09Q54.63 32.19 53.47 30.72Q52.31 29.26 51.77 27.55Q51.22 25.84 51.22 24.24V23.67Q51.22 21.92 51.78 20.19Q52.34 18.47 53.5 17.07Q54.67 15.66 56.47 14.82Q58.28 13.97 60.75 13.97Q63.33 13.97 65.24 14.9Q67.16 15.83 68.3 17.5Q69.45 19.17 69.67 21.41H65.95Q65.76 20.11 65.04 19.22Q64.33 18.33 63.23 17.87Q62.13 17.41 60.75 17.41Q59.35 17.41 58.26 17.89Q57.18 18.38 56.45 19.27Q55.72 20.15 55.34 21.34Q54.97 22.54 54.97 23.98Q54.97 25.39 55.34 26.58Q55.72 27.78 56.47 28.68Q57.23 29.57 58.33 30.07Q59.44 30.56 60.89 30.56Q63.03 30.56 64.49 29.51Q65.95 28.46 66.26 26.56H69.98Q69.73 28.6 68.61 30.29Q67.48 31.98 65.54 32.99Q63.6 33.99 60.89 33.99ZM76.86 33.94Q74.4 33.94 73.07 32.34Q71.74 30.73 71.74 27.56V19.37H75.35V27.87Q75.35 29.17 76.08 29.93Q76.81 30.69 78.04 30.69Q79.3 30.69 80.09 29.89Q80.89 29.09 80.89 27.71V19.37H84.5V33.5H81.64V27.51H81.93Q81.93 29.64 81.38 31.07Q80.82 32.5 79.74 33.22Q78.65 33.94 77.01 33.94ZM87.88 33.5V19.38H90.74V25.36H90.66Q90.66 22.33 91.96 20.77Q93.26 19.2 95.79 19.2H96.31V22.35H95.32Q93.48 22.35 92.49 23.33Q91.5 24.31 91.5 26.16V33.5ZM106.41 33.5V29.31H105.81V24.66Q105.81 23.45 105.21 22.85Q104.61 22.24 103.38 22.24Q102.73 22.24 101.82 22.27Q100.91 22.29 99.98 22.33Q99.06 22.37 98.33 22.42V19.36Q98.93 19.3 99.68 19.26Q100.43 19.21 101.23 19.19Q102.03 19.17 102.73 19.17Q104.9 19.17 106.35 19.75Q107.8 20.33 108.53 21.55Q109.27 22.77 109.27 24.75V33.5ZM101.86 33.86Q100.32 33.86 99.17 33.32Q98.02 32.78 97.38 31.76Q96.75 30.74 96.75 29.31Q96.75 27.77 97.51 26.77Q98.27 25.78 99.66 25.29Q101.05 24.8 102.92 24.8H106.2V26.96H102.87Q101.64 26.96 100.97 27.57Q100.31 28.17 100.31 29.14Q100.31 30.11 100.97 30.7Q101.64 31.29 102.87 31.29Q103.62 31.29 104.27 31.02Q104.91 30.74 105.33 30.09Q105.76 29.43 105.81 28.27L106.69 29.29Q106.56 30.77 105.98 31.78Q105.39 32.8 104.37 33.33Q103.34 33.86 101.86 33.86Z";
const WORDMARK_DESK =
  "M115.83 33.6V30.17H119.76Q121.23 30.17 122.38 29.72Q123.54 29.26 124.35 28.44Q125.17 27.61 125.59 26.47Q126.02 25.34 126.02 23.97Q126.02 22.54 125.59 21.41Q125.17 20.28 124.35 19.47Q123.54 18.67 122.38 18.24Q121.23 17.82 119.76 17.82H115.83V14.39H119.52Q122.1 14.39 124.02 15.15Q125.93 15.91 127.21 17.22Q128.49 18.54 129.13 20.21Q129.77 21.88 129.77 23.69V24.26Q129.77 25.96 129.13 27.63Q128.49 29.3 127.21 30.65Q125.93 31.99 124.02 32.8Q122.1 33.6 119.52 33.6ZM112.66 33.6V14.39H116.35V33.6ZM138.32 33.99Q136.5 33.99 135.14 33.37Q133.77 32.75 132.88 31.7Q131.98 30.65 131.52 29.35Q131.07 28.05 131.07 26.69V26.19Q131.07 24.79 131.52 23.48Q131.98 22.18 132.87 21.14Q133.76 20.11 135.09 19.5Q136.42 18.89 138.17 18.89Q140.45 18.89 141.99 19.9Q143.53 20.9 144.32 22.52Q145.11 24.14 145.11 26.01V27.32H132.6V25.12H142.83L141.73 26.19Q141.73 24.84 141.33 23.88Q140.94 22.92 140.15 22.4Q139.36 21.88 138.17 21.88Q136.96 21.88 136.12 22.43Q135.29 22.98 134.87 24Q134.45 25.02 134.45 26.45Q134.45 27.79 134.86 28.82Q135.27 29.85 136.12 30.43Q136.98 31 138.32 31Q139.63 31 140.47 30.47Q141.3 29.94 141.53 29.17H144.86Q144.56 30.61 143.67 31.71Q142.78 32.8 141.42 33.4Q140.06 33.99 138.32 33.99ZM152.47 33.94Q149.54 33.94 147.9 32.71Q146.25 31.48 146.16 29.3H149.41Q149.49 30.03 150.22 30.62Q150.96 31.21 152.52 31.21Q153.8 31.21 154.58 30.74Q155.35 30.28 155.35 29.48Q155.35 28.78 154.77 28.36Q154.18 27.95 152.76 27.81L151.52 27.68Q149.15 27.43 147.88 26.33Q146.6 25.23 146.6 23.43Q146.6 21.97 147.33 20.98Q148.06 19.99 149.35 19.48Q150.63 18.97 152.3 18.97Q154.91 18.97 156.52 20.12Q158.13 21.27 158.21 23.48H154.96Q154.9 22.74 154.23 22.22Q153.56 21.7 152.27 21.7Q151.14 21.7 150.51 22.14Q149.88 22.58 149.88 23.3Q149.88 23.96 150.39 24.32Q150.89 24.69 152.04 24.82L153.28 24.95Q155.78 25.21 157.2 26.32Q158.63 27.44 158.63 29.35Q158.63 30.74 157.86 31.78Q157.09 32.81 155.71 33.38Q154.32 33.94 152.47 33.94ZM170.72 33.5 165.99 26.91H163.88L169.87 19.38H173.66L168.1 26.32L168.2 24.52L174.8 33.5ZM160.84 33.5V14.52H164.45V33.5Z";

const TONES: Record<
  Exclude<CuraDeskTone, "mono">,
  { outer: string; inner: string; dot: string; cura: string; desk: string }
> = {
  light: {
    outer: "var(--color-primary-600)",
    inner: "var(--color-accent)",
    dot: "var(--color-primary-500)",
    cura: "var(--color-neutral-950)",
    desk: "var(--color-primary-600)",
  },
  dark: {
    outer: "var(--color-primary-500)",
    inner: "var(--color-accent)",
    dot: "var(--color-primary-300)",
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
    return (
      <>
        <path d={OUTER_RIBBON} fill="currentColor" />
        <path d={INNER_RIBBON} fill="currentColor" opacity="0.4" />
        <circle cx="24" cy="24" r="4" fill="currentColor" />
      </>
    );
  }
  const colors = TONES[tone];
  return (
    <>
      <path d={OUTER_RIBBON} fill={colors.outer} />
      <path d={INNER_RIBBON} fill={colors.inner} />
      <circle cx="24" cy="24" r="4" fill={colors.dot} />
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

/** The horizontal lockup: symbol plus the "CuraDesk" wordmark. */
export function CuraDeskLogo({
  tone = "light",
  className = "h-8 w-auto",
  decorative = false,
}: CuraDeskGraphicProps) {
  const cura = tone === "mono" ? "currentColor" : TONES[tone].cura;
  const desk = tone === "mono" ? "currentColor" : TONES[tone].desk;
  return (
    <svg
      viewBox="0 0 176 48"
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
