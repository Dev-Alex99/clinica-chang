"use client";

import { AgendaPanel } from "./agenda-panel";
import type { ClinicCatalogDto } from "./types";
import { useClinicCatalog } from "./use-clinic-catalog";

/** Recepção › Agenda (day, week and list views). */
export function ReceptionAgenda({ initialCatalog }: { readonly initialCatalog: ClinicCatalogDto }) {
  const catalog = useClinicCatalog(initialCatalog);
  return <AgendaPanel catalog={catalog} />;
}
