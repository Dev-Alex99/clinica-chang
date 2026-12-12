"use client";

import { useCallback, useEffect, useState } from "react";
import { normalizeSearchText } from "@/lib/catalogs/normalize-search-text";
import {
  createTemplateRequest,
  fetchTemplates,
  updateTemplateRequest,
} from "../templates/template-api";
import { jsonObjectSchema } from "./api-schemas";
import type { ClinicalTemplateListItemDto } from "../templates/template-schemas";
import { prescriptionItemFromRecord } from "./prescription-draft";
import type { PrescriptionItemDraft } from "./prescription-draft";

/** One of the doctor's favorite medications (`PRESCRIPTION_ITEM`), its item made editable. */
interface FavoriteItem {
  readonly templateId: string;
  readonly canEdit: boolean;
  readonly item: PrescriptionItemDraft;
}

export type SaveFavoriteResult =
  { readonly ok: true } | { readonly ok: false; readonly message: string };

export interface PrescriptionFavorites {
  /** My favorite for a medication: by catalog id first, then by its normalized name. */
  readonly favoriteFor: (
    medication: string,
    catalogId: string | undefined,
  ) => PrescriptionItemDraft | null;
  /** Saves the item as my favorite for its medication, replacing the one I already had. */
  readonly save: (item: PrescriptionItemDraft) => Promise<SaveFavoriteResult>;
}

const TITLE_MAX_LENGTH = 160;

function favoriteOf(template: ClinicalTemplateListItemDto): FavoriteItem | null {
  if (!template.isOwn || !template.compatible || template.content === null) {
    return null;
  }
  const record = jsonObjectSchema.safeParse(template.content.item).data;
  const item = record === undefined ? null : prescriptionItemFromRecord(record);
  return item === null ? null : { templateId: template.id, canEdit: template.canEdit, item };
}

function findFavorite(
  favorites: readonly FavoriteItem[],
  medication: string,
  catalogId: string | undefined,
): FavoriteItem | null {
  if (catalogId !== undefined) {
    const byCatalog = favorites.find((favorite) => favorite.item.catalogId === catalogId);
    if (byCatalog !== undefined) {
      return byCatalog;
    }
  }
  const name = normalizeSearchText(medication);
  return (
    favorites.find((favorite) => normalizeSearchText(favorite.item.medication) === name) ?? null
  );
}

/** The doctor's own favorite medications, loaded once per builder. */
export function usePrescriptionFavorites(): PrescriptionFavorites {
  const [favorites, setFavorites] = useState<readonly FavoriteItem[]>([]);

  const load = useCallback(async (): Promise<void> => {
    const result = await fetchTemplates("PRESCRIPTION_ITEM");
    if (result.ok) {
      setFavorites(result.value.flatMap((template) => favoriteOf(template) ?? []));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const favoriteFor = useCallback(
    (medication: string, catalogId: string | undefined) =>
      findFavorite(favorites, medication, catalogId)?.item ?? null,
    [favorites],
  );

  const save = useCallback(
    async (item: PrescriptionItemDraft): Promise<SaveFavoriteResult> => {
      const existing = findFavorite(favorites, item.medication, item.catalogId);
      const content = { item };
      const result =
        existing !== null && existing.canEdit
          ? await updateTemplateRequest(existing.templateId, { content })
          : await createTemplateRequest({
              category: "PRESCRIPTION_ITEM",
              title: item.medication.slice(0, TITLE_MAX_LENGTH),
              content,
            });
      if (!result.ok) {
        return result;
      }
      await load();
      return { ok: true };
    },
    [favorites, load],
  );

  return { favoriteFor, save };
}
