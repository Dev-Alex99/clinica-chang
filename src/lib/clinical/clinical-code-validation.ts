import { and, eq, inArray } from "drizzle-orm";
import { ciap2Codes, cid10Codes } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { ClinicalValidationError } from "./clinical-errors";

/**
 * 422 when the primary or a secondary CID-10 code is not an active catalogue entry. `heldCodes` are
 * the codes the stored draft already carries: a code retired since the draft chose it is accepted
 * again, so the draft stays savable (review N6). A code the save adds must be active; an inactive
 * one is named as such, an unknown one as not found.
 */
export async function validateCid10CodesExist(
  dbOrTx: TenantTx,
  primaryCode: string | null | undefined,
  secondaryCodes: readonly string[] | undefined,
  heldCodes: readonly (string | null)[] = [],
): Promise<void> {
  const held = new Set(heldCodes);
  const codesToCheck = new Set<string>();
  if (primaryCode !== undefined && primaryCode !== null) {
    codesToCheck.add(primaryCode);
  }
  if (secondaryCodes !== undefined) {
    for (const code of secondaryCodes) {
      codesToCheck.add(code);
    }
  }
  const codeList = Array.from(codesToCheck).filter((code) => !held.has(code));
  if (codeList.length === 0) {
    return;
  }

  const found = await dbOrTx
    .select({ code: cid10Codes.code, isActive: cid10Codes.isActive })
    .from(cid10Codes)
    .where(inArray(cid10Codes.code, codeList));
  const activity = new Map(found.map((row) => [row.code, row.isActive]));
  const missing = codeList.filter((code) => !activity.has(code));
  if (missing.length > 0) {
    throw new ClinicalValidationError(
      `Código(s) CID-10 não encontrado(s) no catálogo: ${missing.join(", ")}.`,
    );
  }
  const inactive = codeList.filter((code) => activity.get(code) === false);
  if (inactive.length > 0) {
    throw new ClinicalValidationError(
      `Código(s) CID-10 inativo(s) no catálogo: ${inactive.join(", ")}.`,
    );
  }
}

/** 422 when a CIAP-2 code is not an active catalogue entry. */
export async function validateCiap2CodesExist(
  dbOrTx: TenantTx,
  codes: readonly string[] | undefined,
): Promise<void> {
  if (codes === undefined || codes.length === 0) {
    return;
  }

  const uniqueCodes = Array.from(new Set(codes));
  const existing = await dbOrTx
    .select({ code: ciap2Codes.code })
    .from(ciap2Codes)
    .where(and(inArray(ciap2Codes.code, uniqueCodes), eq(ciap2Codes.isActive, true)));

  const existingSet = new Set(existing.map((row) => row.code));
  const missing = uniqueCodes.filter((code) => !existingSet.has(code));
  if (missing.length > 0) {
    throw new ClinicalValidationError(
      `Código(s) CIAP-2 não encontrado(s) no catálogo: ${missing.join(", ")}.`,
    );
  }
}
