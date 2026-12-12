import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { REQUESTED_PAGE_HEADER } from "@/lib/auth/next-path";
import { canonicalRedirectUrl, parseCanonicalHost } from "@/lib/http/canonical-host";
import {
  checkMutationRequest,
  JSON_BODY_LIMIT_BYTES,
  PUBLIC_BODY_LIMIT_BYTES,
} from "@/lib/http/request-guard";

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Read statically: the self-hosted edge sandbox only exposes the variables named in its code.
  const redirectTo = canonicalRedirectUrl(
    parseCanonicalHost(process.env.CANONICAL_HOST),
    request.headers.get("x-forwarded-host") ?? request.headers.get("host"),
    pathname,
    search,
  );
  if (redirectTo !== null) {
    // 308 keeps the method and body, so a form posted to an old host still reaches the route.
    return NextResponse.redirect(redirectTo, 308);
  }

  if (!pathname.startsWith("/api/")) {
    // The page that finds no session sends the login a `?next=` back here (F17). Set, never
    // copied from the browser, which could send any value under the same name.
    const headers = new Headers(request.headers);
    headers.set(REQUESTED_PAGE_HEADER, `${pathname}${search}`);
    return NextResponse.next({ request: { headers } });
  }

  const isPublic = pathname.startsWith("/api/public/") || pathname.startsWith("/api/auth/");
  const rejection = checkMutationRequest(
    request.method,
    request.headers,
    isPublic ? PUBLIC_BODY_LIMIT_BYTES : JSON_BODY_LIMIT_BYTES,
  );

  if (rejection !== null) {
    return NextResponse.json(
      { error: { code: rejection.code, message: rejection.message } },
      { status: rejection.status, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.next();
}

export const config = {
  // Every page and API route, so any non-canonical host is redirected. Attachment uploads are left
  // out: they run the request guard inside their route with a larger limit, because middleware
  // would buffer and truncate bodies above its own cap. Build assets need neither check.
  matcher: ["/((?!api/v1/attachments|_next/static|_next/image).*)"],
};
