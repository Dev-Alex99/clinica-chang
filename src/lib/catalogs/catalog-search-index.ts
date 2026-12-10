import { normalizeSearchText } from "./normalize-search-text";

interface IndexedCatalogEntry<T> {
  readonly item: T;
  readonly primaryNormalized: string;
  readonly primaryWords: readonly string[];
  readonly secondaryNormalized: readonly string[];
}

export function buildSearchIndex<T>(
  items: readonly T[],
  getPrimaryText: (item: T) => string,
  getSecondaryTexts: (item: T) => readonly string[] = () => [],
): readonly IndexedCatalogEntry<T>[] {
  return items.map((item) => {
    const primaryNormalized = normalizeSearchText(getPrimaryText(item));
    const primaryWords = primaryNormalized
      .split(/[\s/+()-]+/)
      .filter((word) => word.length > 0);
    const secondaryNormalized = getSecondaryTexts(item)
      .map((text) => normalizeSearchText(text))
      .filter((text) => text.length > 0);

    return {
      item,
      primaryNormalized,
      primaryWords,
      secondaryNormalized,
    };
  });
}

export function runIndexedSearch<T>(
  index: readonly IndexedCatalogEntry<T>[],
  query: string,
  limit = 10,
): readonly T[] {
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 10;
  if (safeLimit === 0) {
    return [];
  }

  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery.length === 0) {
    return index.slice(0, safeLimit).map((entry) => entry.item);
  }

  const startsWithMatches: T[] = [];
  const wordStartsWithMatches: T[] = [];
  const includesMatches: T[] = [];

  for (const entry of index) {
    if (
      entry.primaryNormalized.startsWith(normalizedQuery) ||
      entry.secondaryNormalized.some((secondary) =>
        secondary.startsWith(normalizedQuery),
      )
    ) {
      startsWithMatches.push(entry.item);
      continue;
    }

    if (entry.primaryWords.some((word) => word.startsWith(normalizedQuery))) {
      wordStartsWithMatches.push(entry.item);
      continue;
    }

    if (
      entry.primaryNormalized.includes(normalizedQuery) ||
      entry.secondaryNormalized.some((secondary) =>
        secondary.includes(normalizedQuery),
      )
    ) {
      includesMatches.push(entry.item);
    }
  }

  return [...startsWithMatches, ...wordStartsWithMatches, ...includesMatches].slice(
    0,
    safeLimit,
  );
}
