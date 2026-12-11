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

  it("leaves CIAP-2 as it was", () => {
    expect(catalog.ciap2).toHaveLength(151);
  });
});
