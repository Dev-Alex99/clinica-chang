import { readFileSync } from "node:fs";
import { z } from "zod";

/** A CID-10 code as the app stores it: the category (`N39`) or the category, a dot and the subcategory digit (`N39.0`). */
export const CID10_CODE_PATTERN = /^[A-Z][0-9]{2}(\.[0-9])?$/;

/** Sexes a CID-10 code can be restricted to (DATASUS `RESTRSEXO`: F, M). */
export const CID10_SEX_RESTRICTIONS = ["FEMALE", "MALE"] as const;
export type Cid10SexRestriction = (typeof CID10_SEX_RESTRICTIONS)[number];

const cid10EntrySchema = z
  .object({
    code: z.string().regex(CID10_CODE_PATTERN),
    descriptionPt: z.string().trim().min(1),
    category: z.string().regex(/^[A-Z][0-9]{2}$/),
    chapter: z.string().regex(/^[IVX]+$/),
    sexRestriction: z.enum(CID10_SEX_RESTRICTIONS).optional(),
    /** `false` keeps a code DATASUS no longer lists, so the records that cite it keep their FK. */
    active: z.boolean().optional(),
    /**
     * Everyday names and acronyms the official description lacks ("AVC", "DPOC"), matched by the
     * search but never shown (review I10). The bootstrap upserts them; changing them needs no migration.
     */
    synonyms: z
      .array(z.string().trim().min(2).max(80))
      .min(1)
      .refine((values) => new Set(values).size === values.length, "Sinônimos repetidos.")
      .optional(),
    /**
     * A WHO code the DATASUS table lacks, added locally with its source. The catalog builder keeps
     * it active until DATASUS lists the code itself (review I10).
     */
    localAddition: z
      .object({ source: z.string().min(1), url: z.string().url() })
      .strict()
      .optional(),
    /**
     * A DATASUS description corrected locally, with the text it replaces and the source of the
     * correction (J21.9 is printed "Bronquite aguda" under the category "Bronquiolite aguda", ticket
     * 21). The catalog builder keeps it while DATASUS still prints `datasusDescriptionPt`.
     */
    localCorrection: z
      .object({
        datasusDescriptionPt: z.string().min(1),
        source: z.string().min(1),
        url: z.string().url(),
      })
      .strict()
      .optional(),
  })
  .strict();

const ciap2EntrySchema = z
  .object({
    code: z.string().min(1).max(10),
    descriptionPt: z.string().trim().min(1),
    chapter: z.string().length(1),
    component: z.number().int(),
  })
  .strict();

const sourceSchema = z
  .object({
    name: z.string().min(1),
    publisher: z.string().min(1),
    url: z.string().url(),
    version: z.string().min(1),
    downloadedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    attribution: z.string().min(1),
  })
  .strict();

export const cidCiapCatalogFileSchema = z
  .object({
    cid10Source: sourceSchema,
    cid10: z.array(cid10EntrySchema),
    ciap2: z.array(ciap2EntrySchema),
  })
  .strict();

export type Cid10CatalogEntry = z.infer<typeof cid10EntrySchema>;
export type Ciap2CatalogEntry = z.infer<typeof ciap2EntrySchema>;
export type Cid10CatalogSource = z.infer<typeof sourceSchema>;
export type CidCiapCatalogFile = z.infer<typeof cidCiapCatalogFileSchema>;

/** Path of the bundled catalog, relative to the repository root (and to `/app` in the image). */
export const CID_CIAP_CATALOG_PATH = "docker/cid-ciap-catalog.json";

/** Reads and validates the bundled CID-10 / CIAP-2 catalog. */
export function loadCidCiapCatalog(path: string): CidCiapCatalogFile {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  return cidCiapCatalogFileSchema.parse(parsed);
}
