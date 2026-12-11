import type { Cid10CatalogEntry, Cid10SexRestriction } from "./cid-ciap-catalog-file";

/**
 * DATASUS's CID-10 tables (`CID10CSV.zip`: `CID-10-CAPITULOS.CSV`, `CID-10-CATEGORIAS.CSV`,
 * `CID-10-SUBCATEGORIAS.CSV`), already decoded from ISO-8859-1. Semicolon-separated, header first.
 */
export interface DatasusCid10Tables {
  readonly chapters: string;
  readonly categories: string;
  readonly subcategories: string;
}

const ROMAN_NUMERALS: readonly (readonly [number, string])[] = [
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"],
];

function toRoman(value: number): string {
  let rest = value;
  let roman = "";
  for (const [amount, numeral] of ROMAN_NUMERALS) {
    while (rest >= amount) {
      roman += numeral;
      rest -= amount;
    }
  }
  return roman;
}

/** Rows of a DATASUS table keyed by its header; the files have no quoting and end each line with `;`. */
function parseTable(
  text: string,
  required: readonly string[],
): readonly Readonly<Record<string, string>>[] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const header = (lines[0] ?? "").split(";");
  for (const column of required) {
    if (!header.includes(column)) {
      throw new Error(`DATASUS table is missing the column ${column}`);
    }
  }
  return lines.slice(1).map((line) => {
    const cells = line.split(";");
    return Object.fromEntries(header.map((column, index) => [column, (cells[index] ?? "").trim()]));
  });
}

function cell(row: Readonly<Record<string, string>>, column: string): string {
  return row[column] ?? "";
}

function sexRestriction(value: string): Cid10SexRestriction | undefined {
  if (value === "F") {
    return "FEMALE";
  }
  if (value === "M") {
    return "MALE";
  }
  if (value === "") {
    return undefined;
  }
  throw new Error(`Unknown DATASUS RESTRSEXO value: ${value}`);
}

interface ChapterRange {
  readonly first: string;
  readonly last: string;
  readonly roman: string;
}

function chapterOf(chapters: readonly ChapterRange[], category: string): string {
  const chapter = chapters.find((range) => category >= range.first && category <= range.last);
  if (chapter === undefined) {
    throw new Error(`No CID-10 chapter covers category ${category}`);
  }
  return chapter.roman;
}

function withRestriction(
  entry: Omit<Cid10CatalogEntry, "sexRestriction">,
  restriction: Cid10SexRestriction | undefined,
): Cid10CatalogEntry {
  return restriction === undefined ? entry : { ...entry, sexRestriction: restriction };
}

/**
 * The app's CID-10 catalog from DATASUS's tables: every category (`N39`) and subcategory (`N39.0`,
 * DATASUS writes `N390`), with DATASUS's description and sex restriction. A category without
 * subdivisions takes its own restriction from the subcategory table (DATASUS lists it there as a
 * three-character code); one with subdivisions takes theirs when they all share it. A code of
 * `previous` that DATASUS does not list stays, inactive, because records cite codes through FKs;
 * a local addition of `previous` (a WHO code DATASUS lacks) stays active. Synonyms carry over.
 */
export function convertDatasusCid10(
  tables: DatasusCid10Tables,
  previous: readonly Cid10CatalogEntry[],
): Cid10CatalogEntry[] {
  const chapters = parseTable(tables.chapters, ["NUMCAP", "CATINIC", "CATFIM"]).map((row) => ({
    first: cell(row, "CATINIC"),
    last: cell(row, "CATFIM"),
    roman: toRoman(Number.parseInt(cell(row, "NUMCAP"), 10)),
  }));
  const subcategoryRows = parseTable(tables.subcategories, ["SUBCAT", "RESTRSEXO", "DESCRICAO"]);

  const restrictionsByCategory = new Map<string, Set<Cid10SexRestriction | undefined>>();
  const ownRestriction = new Map<string, Cid10SexRestriction | undefined>();
  const entries = new Map<string, Cid10CatalogEntry>();

  for (const row of subcategoryRows) {
    const raw = cell(row, "SUBCAT");
    const category = raw.slice(0, 3);
    const restriction = sexRestriction(cell(row, "RESTRSEXO"));
    if (raw.length === 3) {
      ownRestriction.set(category, restriction);
      continue;
    }
    const code = `${category}.${raw.slice(3)}`;
    const shared =
      restrictionsByCategory.get(category) ?? new Set<Cid10SexRestriction | undefined>();
    shared.add(restriction);
    restrictionsByCategory.set(category, shared);
    entries.set(
      code,
      withRestriction(
        {
          code,
          descriptionPt: cell(row, "DESCRICAO"),
          category,
          chapter: chapterOf(chapters, category),
        },
        restriction,
      ),
    );
  }

  for (const row of parseTable(tables.categories, ["CAT", "DESCRICAO"])) {
    const category = cell(row, "CAT");
    const shared = [...(restrictionsByCategory.get(category) ?? [])];
    const restriction = ownRestriction.has(category)
      ? ownRestriction.get(category)
      : shared.length === 1
        ? shared[0]
        : undefined;
    entries.set(
      category,
      withRestriction(
        {
          code: category,
          descriptionPt: cell(row, "DESCRICAO"),
          category,
          chapter: chapterOf(chapters, category),
        },
        restriction,
      ),
    );
  }

  for (const entry of previous) {
    const official = entries.get(entry.code);
    if (official !== undefined) {
      const { localCorrection } = entry;
      if (
        localCorrection !== undefined &&
        localCorrection.datasusDescriptionPt === official.descriptionPt
      ) {
        // Our correction of the text DATASUS still prints (ticket 21).
        entries.set(entry.code, {
          ...official,
          descriptionPt: entry.descriptionPt,
          localCorrection,
        });
      }
      // The synonyms are ours, not DATASUS's: they survive every rebuild.
      if (entry.synonyms !== undefined)
        entries.set(entry.code, {
          ...(entries.get(entry.code) ?? official),
          synonyms: entry.synonyms,
        });
    } else if (entry.localAddition !== undefined) {
      // A WHO code DATASUS lacks (U07.1, A92.5) stays as it was added, until DATASUS lists it.
      entries.set(entry.code, entry);
    } else {
      entries.set(entry.code, { ...entry, active: false });
    }
  }

  return [...entries.values()].sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}
