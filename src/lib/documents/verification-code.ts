import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { clinics } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";

/**
 * New verification code `<PREFIX>-XXXX-XXXX-XXXX` (spec 02, D9): the issuing clinic's prefix and
 * 48 random bits. The column stays unique across clinics, so the full code locates its clinic.
 */
export async function generateVerificationCode(tx: TenantTx): Promise<string> {
  const [clinic] = await tx
    .select({ prefix: clinics.verificationPrefix })
    .from(clinics)
    .where(eq(clinics.id, tx.__tenant))
    .limit(1);
  if (clinic === undefined) {
    throw new Error("The clinic of the current scope is not visible");
  }
  const hex = randomBytes(6).toString("hex").toUpperCase();
  return `${clinic.prefix}-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}
