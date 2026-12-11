import { and, eq, inArray } from "drizzle-orm";
import { ciap2Codes, cid10Codes } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { ClinicalValidationError } from "./clinical-errors";

/** 422 when the primary or a secondary CID-10 code is not an active catalogue entry. */
export async function validateCid10CodesExist(
  dbOrTx: TenantTx,
  primaryCode: string | null | undefined,
  secondaryCodes: readonly string[] | undefined,
): Promise<void> {
  const codesToCheck = new Set<string>();
  if (primaryCode !== undefined && primaryCode !== null) {
    codesToCheck.add(primaryCode);
  }
  if (secondaryCodes !== undefined) {
    for (const code of secondaryCodes) {
      codesToCheck.add(code);
    }
  }

  if (codesToCheck.size === 0) {
    return;
  }

  const codeList = Array.from(codesToCheck);
  const existing = await dbOrTx
    .select({ code: cid10Codes.code })
    .from(cid10Codes)
    .where(and(inArray(cid10Codes.code, codeList), eq(cid10Codes.isActive, true)));

  const existingSet = new Set(existing.map((row) => row.code));
  const missing = codeList.filter((code) => !existingSet.has(code));
  if (missing.length > 0) {
    throw new ClinicalValidationError(
      `Código(s) CID-10 não encontrado(s) no catálogo: ${missing.join(", ")}.`,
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
