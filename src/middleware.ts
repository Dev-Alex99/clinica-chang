import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  checkMutationRequest,
  JSON_BODY_LIMIT_BYTES,
  PUBLIC_BODY_LIMIT_BYTES,
} from "@/lib/http/request-guard";

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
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
  // Attachment uploads run the same guard inside their route with a larger limit,
  // because middleware would buffer and truncate bodies above its own cap.
  matcher: ["/api/((?!v1/attachments).*)"],
};
