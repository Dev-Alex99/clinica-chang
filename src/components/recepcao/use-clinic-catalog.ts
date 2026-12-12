"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import { apiFetch } from "@/lib/client/api-fetch";
import { clinicCatalogSchema } from "./types";
import type { ClinicCatalogDto } from "./types";

const catalogResponseSchema = z.object({
  data: clinicCatalogSchema,
});

/**
 * The clinic's professionals, specialties and rooms for the reception's views: the catalog the
 * page rendered with, fetched again once when it came without professionals or specialties.
 */
export function useClinicCatalog(initialCatalog: ClinicCatalogDto): ClinicCatalogDto {
  const [catalog, setCatalog] = useState<ClinicCatalogDto>(initialCatalog);

  useEffect(() => {
    if (initialCatalog.professionals.length > 0 && initialCatalog.specialties.length > 0) {
      return;
    }

    void (async () => {
      try {
        const response = await apiFetch("/api/v1/clinic/catalog", {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!response.ok) {
          return;
        }
        const rawBody: unknown = await response.json();
        const parsed = catalogResponseSchema.safeParse(rawBody);
        if (parsed.success) {
          setCatalog(parsed.data.data);
        }
      } catch {
        // Keep the initial catalog on a transient error.
      }
    })();
  }, [initialCatalog]);

  return catalog;
}
