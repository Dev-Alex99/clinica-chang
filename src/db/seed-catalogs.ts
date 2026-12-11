import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ciap2Codes, cid10Codes } from "./schema";
import type { TenantTx } from "./tenant-scope";

interface Cid10Seed {
  readonly code: string;
  readonly descriptionPt: string;
  readonly category?: string;
  readonly chapter?: string;
}

interface Ciap2Seed {
  readonly code: string;
  readonly descriptionPt: string;
  readonly chapter: string;
  readonly component: number;
}

interface CidCiapCatalogFile {
  readonly cid10: readonly Cid10Seed[];
  readonly ciap2: readonly Ciap2Seed[];
}

function loadCidCiapCatalog(): CidCiapCatalogFile {
  const catalogPath = resolve(process.cwd(), "docker/cid-ciap-catalog.json");
  const raw = readFileSync(catalogPath, "utf8");
  const parsed: unknown = JSON.parse(raw);

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("cid10" in parsed) ||
    !("ciap2" in parsed) ||
    !Array.isArray((parsed as { cid10: unknown }).cid10) ||
    !Array.isArray((parsed as { ciap2: unknown }).ciap2)
  ) {
    throw new Error(`Invalid CID-10 / CIAP-2 catalog structure at ${catalogPath}`);
  }

  return parsed as CidCiapCatalogFile;
}

const { cid10: CID10_SEEDS, ciap2: CIAP2_SEEDS } = loadCidCiapCatalog();

/** CID-10 and CIAP-2 reference catalogs (global, read-only for the app), from the bundled JSON. */
export async function seedReferenceCatalogs(db: TenantTx): Promise<void> {
  await db
    .insert(cid10Codes)
    .values(
      CID10_SEEDS.map((item) => ({
        code: item.code,
        descriptionPt: item.descriptionPt,
        category: item.category ?? item.code.slice(0, 3),
      })),
    )
    .onConflictDoNothing({ target: cid10Codes.code });

  await db
    .insert(ciap2Codes)
    .values(
      CIAP2_SEEDS.map((item) => ({
        code: item.code,
        descriptionPt: item.descriptionPt,
        chapter: item.chapter,
        component: item.component,
      })),
    )
    .onConflictDoNothing({ target: ciap2Codes.code });
}
