/**
 * A readable name for a remembered browser, such as "Chrome no Windows", read from its user
 * agent. Only the browser family and the system are kept (no version, no IP: LGPD).
 */

const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/\bEdg(?:e|A|iOS)?\//, "Edge"],
  [/\b(?:OPR|Opera)\//, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\b(?:Firefox|FxiOS)\//, "Firefox"],
  [/\b(?:Chrome|CriOS|Chromium)\//, "Chrome"],
  [/\bSafari\//, "Safari"],
];

const SYSTEMS: readonly (readonly [RegExp, string])[] = [
  [/\biPhone\b/, "iPhone"],
  [/\biPad\b/, "iPad"],
  [/\bAndroid\b/, "Android"],
  [/\bWindows\b/, "Windows"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bMac OS X\b|\bMacintosh\b/, "macOS"],
  [/\bLinux\b/, "Linux"],
];

export const UNKNOWN_DEVICE_LABEL = "Navegador desconhecido";

function firstMatch(userAgent: string, table: readonly (readonly [RegExp, string])[]) {
  return table.find(([pattern]) => pattern.test(userAgent))?.[1] ?? null;
}

export function rememberedDeviceLabel(userAgent: string | null): string {
  if (userAgent === null) {
    return UNKNOWN_DEVICE_LABEL;
  }
  const browser = firstMatch(userAgent, BROWSERS);
  const system = firstMatch(userAgent, SYSTEMS);
  if (browser !== null && system !== null) {
    return `${browser} no ${system}`;
  }
  return browser ?? (system === null ? UNKNOWN_DEVICE_LABEL : `Navegador no ${system}`);
}
