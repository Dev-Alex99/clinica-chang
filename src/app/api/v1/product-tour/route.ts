import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireTenantContext } from "@/lib/auth/tenant-context";
import { getPlatformName } from "@/lib/env";
import { apiHandler } from "@/lib/http/api-handler";
import {
  getProductTourState,
  recordProductTourOutcome,
} from "@/lib/product-tour/product-tour-service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

/**
 * `GET`: whether to offer the first-run tour to the account in the active clinic (spec 07/03), with
 * the platform's name for the tour's title ("Conhecer o CuraDesk").
 */
export const GET = apiHandler(
  "GET /api/v1/product-tour",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    const state = await getProductTourState(tenant.scope, tenant.actor);
    return NextResponse.json(
      { data: { ...state, platformName: getPlatformName() } },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  },
);

/** `PUT` `{ outcome: "COMPLETED" | "DISMISSED" }`: how the account left the tour. Idempotent. */
export const PUT = apiHandler(
  "PUT /api/v1/product-tour",
  async (request: NextRequest): Promise<NextResponse> => {
    const tenant = await requireTenantContext(request);
    if (!tenant.ok) {
      return tenant.response;
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: { code: "INVALID_JSON", message: "Corpo da requisição inválido." } },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    const state = await recordProductTourOutcome(tenant.scope, tenant.actor, body);
    return NextResponse.json({ data: state }, { status: 200, headers: NO_STORE_HEADERS });
  },
  { validationMessage: "Resultado do tour inválido." },
);
