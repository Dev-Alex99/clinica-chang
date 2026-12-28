/**
 * The request header in which the middleware hands a page its own path and query, so a page that
 * finds no session can send the login a `?next=`. The middleware always overwrites it.
 */
export const REQUESTED_PAGE_HEADER = "x-curadesk-requested-page";

/** No page of the app has a longer path and query; anything longer is not worth returning to. */
const MAX_NEXT_PATH_LENGTH = 1_024;
/** `%252F` decodes to `%2F`, then to `/`: deeper nesting is refused rather than unwrapped. */
const MAX_DECODE_ROUNDS = 3;
const INTERNAL_ORIGIN = "http://internal.invalid";

/** A control character (tabs and newlines are stripped by URL parsers, joining `/` and `/host`). */
function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/** One form of the path, raw or decoded, that a browser could read as another host. */
function looksExternal(value: string): boolean {
  return (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    hasControlCharacter(value)
  );
}

function isOwnEntryPoint(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  return (
    lower === "/login" ||
    lower.startsWith("/login/") ||
    lower === "/aceitar-termos" ||
    lower.startsWith("/aceitar-termos/") ||
    lower.startsWith("/api/")
  );
}

/**
 * The page to return to after the login (`?next=`), or `null` when `raw` is anything but a path
 * of this app: absolute and scheme-relative URLs, backslashes, control characters and their
 * percent-encoded forms are refused, and so are the login itself and the API.
 */
export function safeNextPath(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || raw.length === 0 || raw.length > MAX_NEXT_PATH_LENGTH) {
    return null;
  }
  let current = raw;
  for (let round = 0; round <= MAX_DECODE_ROUNDS; round += 1) {
    if (looksExternal(current)) {
      return null;
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (decoded === current) {
      break;
    }
    if (round === MAX_DECODE_ROUNDS) {
      return null;
    }
    current = decoded;
  }
  if (isOwnEntryPoint(current.split(/[?#]/u, 1)[0] ?? "")) {
    return null;
  }
  const url = new URL(raw, INTERNAL_ORIGIN);
  if (url.origin !== INTERNAL_ORIGIN || isOwnEntryPoint(url.pathname)) {
    return null;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The login, with `?next=` the page that asked for it when that page is worth returning to. */
export function loginPathFor(requestedPath: string | null): string {
  const next = safeNextPath(requestedPath);
  return next === null || next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
}

/** `/aceitar-termos`, with `?next=` the page that asked for it when that page is worth returning to. */
export function termsAcceptancePathFor(requestedPath: string | null): string {
  const next = safeNextPath(requestedPath);
  return next === null || next === "/"
    ? "/aceitar-termos"
    : `/aceitar-termos?next=${encodeURIComponent(next)}`;
}
