import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CID_CIAP_CATALOG_PATH, loadCidCiapCatalog } from "./cid-ciap-catalog-file";
import { CID10_CODES_BEFORE_DATASUS } from "./cid10-codes-before-datasus";

const catalog = loadCidCiapCatalog(resolve(process.cwd(), CID_CIAP_CATALOG_PATH));
const byCode = new Map(catalog.cid10.map((entry) => [entry.code, entry]));

describe("bundled CID-10 catalog (DATASUS, spec 04 D9)", () => {
  it("lists each code once", () => {
    expect(byCode.size).toBe(catalog.cid10.length);
  });

  it("keeps every code of the curated catalog it replaces, so no FK breaks", () => {
    const missing = CID10_CODES_BEFORE_DATASUS.filter((code) => !byCode.has(code));

    expect(missing).toEqual([]);
  });

  it("holds the full official table: about 14,000 active categories and subcategories", () => {
    const active = catalog.cid10.filter((entry) => entry.active !== false);

    expect(active.length).toBeGreaterThan(14_000);
    expect(active.length).toBeLessThan(14_500);
  });

  it("stores codes with a dot and DATASUS's own descriptions", () => {
    expect(byCode.get("N39.0")).toEqual({
      code: "N39.0",
      descriptionPt: "Infecção do trato urinário de localização não especificada",
      category: "N39",
      chapter: "XIV",
      synonyms: ["ITU", "infecção urinária"],
    });
    expect(byCode.get("A09")?.category).toBe("A09");
  });

  it("carries DATASUS's sex restrictions, on subcategories and on categories whose subcategories all share one", () => {
    expect(byCode.get("N40")?.sexRestriction).toBe("MALE");
    expect(byCode.get("O80.0")?.sexRestriction).toBe("FEMALE");
    expect(byCode.get("O80")?.sexRestriction).toBe("FEMALE");
    expect(byCode.get("N39.0")?.sexRestriction).toBeUndefined();
    // B37 (candidíase) mixes unrestricted and female-only subcategories.
    expect(byCode.get("B37")?.sexRestriction).toBeUndefined();
    expect(byCode.get("B37.3")?.sexRestriction).toBe("FEMALE");
  });

  it("names its source, download date and attribution", () => {
    expect(catalog.cid10Source.publisher).toContain("DATASUS");
    expect(catalog.cid10Source.attribution).toContain("OMS");
  });

  it("adds the WHO codes DATASUS 2008 lacks, U07.1 (COVID-19) and A92.5 (Zika), each with its source (review I10)", () => {
    expect(byCode.get("U07.1")).toMatchObject({
      descriptionPt: "COVID-19, vírus identificado",
      category: "U07",
      chapter: "XXII",
    });
    expect(byCode.get("A92.5")).toMatchObject({
      descriptionPt: "Doença pelo vírus Zika",
      category: "A92",
      chapter: "I",
    });
    for (const code of ["U07.1", "A92.5"]) {
      expect(byCode.get(code)?.active).not.toBe(false);
      expect(byCode.get(code)?.localAddition?.source).toContain("OMS");
    }
  });

  it("gives everyday names and acronyms as synonyms of active codes only (review I10)", () => {
    const withSynonyms = catalog.cid10.filter((entry) => entry.synonyms !== undefined);

    expect(withSynonyms.length).toBeGreaterThanOrEqual(100);
    expect(
      withSynonyms.filter((entry) => entry.active === false).map((entry) => entry.code),
    ).toEqual([]);
    expect(byCode.get("I64")?.synonyms).toContain("AVC");
    expect(byCode.get("I64")?.descriptionPt).toBe(
      "Acidente vascular cerebral, não especificado como hemorrágico ou isquêmico",
    );
  });

  it("leaves CIAP-2 as it was", () => {
    expect(catalog.ciap2).toHaveLength(151);
  });
});
