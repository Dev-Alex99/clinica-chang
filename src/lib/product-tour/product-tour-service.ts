import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { productTourProgress } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import type { AuthActor } from "@/lib/auth/roles";
import { PRODUCT_TOUR_OUTCOMES } from "./product-tour-outcomes";
import type { ProductTourOutcome } from "./product-tour-outcomes";

/**
 * The version of the first-run tour. Raise it when the tour changes enough to be offered again
 * to everyone who completed or skipped an older one.
 */
export const CURRENT_PRODUCT_TOUR_VERSION = 1;

export interface ProductTourState {
  /** Whether to offer "Conhecer o CuraDesk" on the account's next page in this clinic. */
  readonly shouldOffer: boolean;
  /** How the account last left the tour here, or `null` if it never did. */
  readonly outcome: ProductTourOutcome | null;
  /** The tour's current version. */
  readonly version: number;
}

export const recordProductTourOutcomeSchema = z
  .object({ outcome: z.enum(PRODUCT_TOUR_OUTCOMES, { message: "Resultado do tour inválido." }) })
  .strict();

/** 409: the account stopped being a member of the clinic while the outcome was being written. */
export class ProductTourMembershipError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "CLINIC_MEMBERSHIP_REMOVED" as const;
  public readonly userMessagePtBr =
    "Sua conta não faz mais parte desta clínica. Entre novamente para continuar.";

  constructor() {
    super("The account is no longer a member of the active clinic");
    this.name = "ProductTourMembershipError";
  }
}

function stateOf(row: { outcome: ProductTourOutcome; tourVersion: number } | undefined) {
  return {
    shouldOffer: row === undefined || row.tourVersion < CURRENT_PRODUCT_TOUR_VERSION,
    outcome: row?.outcome ?? null,
    version: CURRENT_PRODUCT_TOUR_VERSION,
  } satisfies ProductTourState;
}

/** The tour state of the acting account in the scope's clinic. */
export async function getProductTourState(
  scope: TenantScope,
  actor: AuthActor,
): Promise<ProductTourState> {
  const rows = await scope.run((tx) =>
    tx
      .select({
        outcome: productTourProgress.outcome,
        tourVersion: productTourProgress.tourVersion,
      })
      .from(productTourProgress)
      .where(
        and(
          eq(productTourProgress.clinicId, scope.clinicId),
          eq(productTourProgress.userId, actor.userId),
        ),
      ),
  );
  return stateOf(rows[0]);
}

/**
 * Records that the acting account completed or skipped the current tour in the scope's clinic.
 * Idempotent: a second outcome (a review of the tour, another tab) replaces the first, except
 * that skipping never replaces a completion of the current version (DESIGN.md, Tour). The
 * account's roles in the clinic are locked first, so removing the membership and writing the
 * outcome are ordered: a write after the removal is refused with a 409.
 */
export async function recordProductTourOutcome(
  scope: TenantScope,
  actor: AuthActor,
  input: unknown,
): Promise<ProductTourState> {
  const { outcome } = recordProductTourOutcomeSchema.parse(input);
  return scope.run(async (tx) => {
    const membership = await tx.execute(
      sql`SELECT 1 FROM user_roles WHERE user_id = ${actor.userId} FOR SHARE`,
    );
    if (membership.rows.length === 0) {
      throw new ProductTourMembershipError();
    }
    const [row] = await tx
      .insert(productTourProgress)
      .values({ userId: actor.userId, outcome, tourVersion: CURRENT_PRODUCT_TOUR_VERSION })
      .onConflictDoUpdate({
        target: [productTourProgress.clinicId, productTourProgress.userId],
        set: {
          // A skipped review (Esc, "Pular tour") of a tour completed in this version keeps it
          // completed; decided in the row's own update, so racing writes agree.
          outcome:
            outcome === "DISMISSED"
              ? sql`CASE WHEN ${productTourProgress.outcome} = 'COMPLETED' AND ${productTourProgress.tourVersion} = ${CURRENT_PRODUCT_TOUR_VERSION} THEN ${productTourProgress.outcome} ELSE ${outcome}::product_tour_outcome END`
              : outcome,
          tourVersion: CURRENT_PRODUCT_TOUR_VERSION,
          updatedAt: sql`now()`,
        },
      })
      .returning({
        outcome: productTourProgress.outcome,
        tourVersion: productTourProgress.tourVersion,
      });
    return stateOf(row);
  });
}
