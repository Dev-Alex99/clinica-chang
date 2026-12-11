import { describe, expect, it } from "vitest";
import type { Cid10CatalogEntry } from "./cid-ciap-catalog-file";
import { convertDatasusCid10 } from "./cid10-datasus";

/** A two-category slice of DATASUS's tables, in their own layout. */
const TABLES = {
  chapters:
    "NUMCAP;CATINIC;CATFIM;DESCRICAO;\n1;A00;B99;Algumas doenças infecciosas e parasitárias;\n22;U00;U99;Códigos para propósitos especiais;\n",
  categories:
    "CAT;CLASSIF;DESCRICAO;\nA92;;Outras febres virais transmitidas por mosquitos;\nU04;;Síndrome respiratória aguda grave;\n",
  subcategories:
    "SUBCAT;CLASSIF;RESTRSEXO;CAUSAOBITO;DESCRICAO;\nA920;;;;Febre de Chikungunya;\nA928;;;;Outras febres virais especificadas transmitidas por mosquitos;\nU049;;;;Síndrome respiratória aguda grave, não especificada;\n",
};

const LOCAL = {
  source: "OMS, CID-10 versão 2019",
  url: "https://icd.who.int/browse10/2019/en#/A92.5",
};

describe("convertDatasusCid10 (spec 04, D9; review I10)", () => {
  it("keeps a local addition DATASUS does not list active, and the synonyms of every code", () => {
    const previous: Cid10CatalogEntry[] = [
      {
        code: "A92.0",
        descriptionPt: "Febre de Chikungunya",
        category: "A92",
        chapter: "I",
        synonyms: ["chikungunya"],
      },
      {
        code: "A92.5",
        descriptionPt: "Doença pelo vírus Zika",
        category: "A92",
        chapter: "I",
        synonyms: ["Zika"],
        localAddition: LOCAL,
      },
      {
        code: "Z99.9",
        descriptionPt: "Código antigo",
        category: "Z99",
        chapter: "XXI",
        synonyms: ["antigo"],
      },
    ];

    const converted = new Map(
      convertDatasusCid10(TABLES, previous).map((entry) => [entry.code, entry]),
    );

    expect(converted.get("A92.0")).toEqual({
      code: "A92.0",
      descriptionPt: "Febre de Chikungunya",
      category: "A92",
      chapter: "I",
      synonyms: ["chikungunya"],
    });
    expect(converted.get("A92.5")).toEqual(previous[1]);
    expect(converted.get("Z99.9")).toMatchObject({ active: false, synonyms: ["antigo"] });
  });

  it("lets DATASUS's own entry replace a local addition once it lists the code, keeping its synonyms", () => {
    const previous: Cid10CatalogEntry[] = [
      {
        code: "A92.8",
        descriptionPt: "Texto local",
        category: "A92",
        chapter: "I",
        synonyms: ["outra"],
        localAddition: LOCAL,
      },
    ];

    const converted = convertDatasusCid10(TABLES, previous).find((entry) => entry.code === "A92.8");

    expect(converted).toEqual({
      code: "A92.8",
      descriptionPt: "Outras febres virais especificadas transmitidas por mosquitos",
      category: "A92",
      chapter: "I",
      synonyms: ["outra"],
    });
  });

  it("keeps a local correction of a DATASUS description while DATASUS still prints the text it corrects (ticket 21)", () => {
    const correction = {
      datasusDescriptionPt: "Febre de Chikungunya",
      source: "OMS, CID-10 versão 2019",
      url: LOCAL.url,
    };
    const previous: Cid10CatalogEntry[] = [
      {
        code: "A92.0",
        descriptionPt: "Texto corrigido",
        category: "A92",
        chapter: "I",
        localCorrection: correction,
      },
    ];

    const converted = convertDatasusCid10(TABLES, previous).find((entry) => entry.code === "A92.0");

    expect(converted).toEqual(previous[0]);
  });

  it("drops a local correction once DATASUS changes the text it corrected (ticket 21)", () => {
    const correction = {
      datasusDescriptionPt: "Texto antigo do DATASUS",
      source: "OMS, CID-10 versão 2019",
      url: LOCAL.url,
    };
    const previous: Cid10CatalogEntry[] = [
      {
        code: "A92.0",
        descriptionPt: "Texto corrigido",
        category: "A92",
        chapter: "I",
        synonyms: ["chik"],
        localCorrection: correction,
      },
    ];

    const converted = convertDatasusCid10(TABLES, previous).find((entry) => entry.code === "A92.0");

    expect(converted).toEqual({
      code: "A92.0",
      descriptionPt: "Febre de Chikungunya",
      category: "A92",
      chapter: "I",
      synonyms: ["chik"],
    });
  });
});
