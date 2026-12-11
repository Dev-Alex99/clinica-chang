/**
 * LMS (Box-Cox power, median, coefficient of variation) arithmetic used by the WHO growth
 * standards and reference. Pure functions, no tables.
 */
export interface Lms {
  l: number;
  m: number;
  s: number;
}

/** Measurement whose z-score is `z` under the plain LMS distribution. */
export function lmsValueAtZ({ l, m, s }: Lms, z: number): number {
  if (l === 0) return m * Math.exp(s * z);
  return m * Math.pow(1 + l * s * z, 1 / l);
}

function plainZ({ l, m, s }: Lms, value: number): number {
  if (l === 0) return Math.log(value / m) / s;
  return (Math.pow(value / m, l) - 1) / (l * s);
}

/**
 * z-score of `value`. `restricted` applies the WHO restricted application of the LMS method
 * (weight-for-age and BMI-for-age): beyond ±3 SD the distance between SD2 and SD3 is extended
 * linearly instead of following the skewed LMS tail (WHO, Methods and development, 2006, p. 302).
 */
export function lmsZScore(lms: Lms, value: number, restricted: boolean): number {
  const z = plainZ(lms, value);
  if (!restricted || Math.abs(z) <= 3) return z;
  if (z > 3) {
    const sd3 = lmsValueAtZ(lms, 3);
    const sd23 = sd3 - lmsValueAtZ(lms, 2);
    return 3 + (value - sd3) / sd23;
  }
  const sd3neg = lmsValueAtZ(lms, -3);
  const sd23neg = lmsValueAtZ(lms, -2) - sd3neg;
  return -3 + (value - sd3neg) / sd23neg;
}

/**
 * Measurement whose z-score is `z` under `lmsZScore` with the same `restricted` flag: the inverse
 * of `lmsZScore`, so beyond ±3 SD the restricted method extends the SD2–SD3 distance linearly.
 */
export function lmsMeasurementAtZ(lms: Lms, z: number, restricted: boolean): number {
  if (!restricted || Math.abs(z) <= 3) return lmsValueAtZ(lms, z);
  if (z > 3) {
    const sd3 = lmsValueAtZ(lms, 3);
    return sd3 + (z - 3) * (sd3 - lmsValueAtZ(lms, 2));
  }
  const sd3neg = lmsValueAtZ(lms, -3);
  return sd3neg + (z + 3) * (lmsValueAtZ(lms, -2) - sd3neg);
}

/**
 * Standard normal cumulative distribution, double precision (Hart 1968 algorithm 5666 as
 * given by G. West, "Better approximations to cumulative normal functions", Wilmott, 2005).
 */
export function standardNormalCdf(z: number): number {
  const x = Math.abs(z);
  let tail: number;
  if (x > 37) {
    tail = 0;
  } else {
    const e = Math.exp((-x * x) / 2);
    if (x < 7.07106781186547) {
      let n = 3.52624965998911e-2 * x + 0.700383064443688;
      n = n * x + 6.37396220353165;
      n = n * x + 33.912866078383;
      n = n * x + 112.079291497871;
      n = n * x + 221.213596169931;
      n = n * x + 220.206867912376;
      let d = 8.83883476483184e-2 * x + 1.75566716318264;
      d = d * x + 16.064177579207;
      d = d * x + 86.7807322029461;
      d = d * x + 296.564248779674;
      d = d * x + 637.333633378831;
      d = d * x + 793.826512519948;
      d = d * x + 440.413735824752;
      tail = (e * n) / d;
    } else {
      let b = x + 0.65;
      b = x + 4 / b;
      b = x + 3 / b;
      b = x + 2 / b;
      b = x + 1 / b;
      tail = e / b / 2.506628274631;
    }
  }
  return z > 0 ? 1 - tail : tail;
}
