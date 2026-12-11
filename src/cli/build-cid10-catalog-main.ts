import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import {
  CID_CIAP_CATALOG_PATH,
  cidCiapCatalogFileSchema,
} from "@/lib/catalogs/cid-ciap-catalog-file";
import type { CidCiapCatalogFile } from "@/lib/catalogs/cid-ciap-catalog-file";
import { convertDatasusCid10 } from "@/lib/catalogs/cid10-datasus";

const DATASUS_SOURCE = {
  name: "CID-10 — Classificação Estatística Internacional de Doenças e Problemas Relacionados à Saúde, 10ª revisão",
  publisher:
    "DATASUS / Ministério da Saúde (tradução do Centro Colaborador da OMS para a Classificação de Doenças em Português, CBCD/FSP-USP)",
  url: "http://www2.datasus.gov.br/cid10/V2008/downloads/CID10CSV.zip",
  version: "CID-10 DATASUS V2008 (tabelas de categorias e subcategorias)",
  attribution:
    "Fonte: DATASUS/Ministério da Saúde. CID-10 © Organização Mundial da Saúde (OMS); tradução do Centro Colaborador da OMS para a Classificação de Doenças em Português, CBCD/FSP-USP.",
} as const;

const argsSchema = z.tuple([z.string().min(1), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]);

/** The current catalog; before the first DATASUS import it had no `cid10Source`. */
const previousCatalogSchema = cidCiapCatalogFileSchema.omit({ cid10Source: true }).passthrough();

function readLatin1(directory: string, file: string): string {
  return readFileSync(join(directory, file), "latin1");
}

function formatCatalog(catalog: CidCiapCatalogFile): string {
  const lines = (items: readonly object[]): string =>
    items.map((item) => `    ${JSON.stringify(item)}`).join(",\n");
  return [
    "{",
    `  "cid10Source": ${JSON.stringify(catalog.cid10Source, null, 2).replace(/\n/g, "\n  ")},`,
    '  "cid10": [',
    lines(catalog.cid10),
    "  ],",
    '  "ciap2": [',
    lines(catalog.ciap2),
    "  ]",
    "}",
    "",
  ].join("\n");
}

/**
 * Rebuilds `docker/cid-ciap-catalog.json` from DATASUS's CID-10 tables (spec 04, D9):
 *
 *   pnpm catalog:cid10 <directory with the extracted CID10CSV.zip> <download date YYYY-MM-DD>
 *
 * Download `CID10CSV.zip` from the URL in `DATASUS_SOURCE`, extract it, and run this from the
 * repository root. CIAP-2 is copied unchanged. Codes of the current file that DATASUS no longer
 * lists are kept inactive, except local additions (`localAddition`), which stay active; every
 * code keeps its `synonyms`. The deploy `bootstrap` then upserts the file into `cid10_codes`.
 */
function main(): void {
  const [directory, downloadedAt] = argsSchema.parse(process.argv.slice(2));
  const catalogPath = resolve(process.cwd(), CID_CIAP_CATALOG_PATH);
  const previous = previousCatalogSchema.parse(JSON.parse(readFileSync(catalogPath, "utf8")));

  const cid10 = convertDatasusCid10(
    {
      chapters: readLatin1(directory, "CID-10-CAPITULOS.CSV"),
      categories: readLatin1(directory, "CID-10-CATEGORIAS.CSV"),
      subcategories: readLatin1(directory, "CID-10-SUBCATEGORIAS.CSV"),
    },
    previous.cid10,
  );
  const catalog = cidCiapCatalogFileSchema.parse({
    cid10Source: { ...DATASUS_SOURCE, downloadedAt },
    cid10,
    ciap2: previous.ciap2,
  });

  writeFileSync(catalogPath, formatCatalog(catalog));
  const inactive = catalog.cid10.filter((entry) => entry.active === false).length;
  process.stdout.write(
    `CID-10 catalog: ${catalog.cid10.length} codes (${inactive} inactive) written.\n`,
  );
}

main();
