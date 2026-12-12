"use client";

import { QueueBoard } from "./queue-board";
import type { ClinicCatalogDto } from "./types";
import { useClinicCatalog } from "./use-clinic-catalog";

export interface ReceptionQueueProps {
  readonly initialCatalog: ClinicCatalogDto;
  /** Whether this user may record pre-triage from the queue (clinic setting, spec 03 D3). */
  readonly canRecordTriage: boolean;
}

/** Recepção › Sala de espera. */
export function ReceptionQueue({ initialCatalog, canRecordTriage }: ReceptionQueueProps) {
  const catalog = useClinicCatalog(initialCatalog);
  return <QueueBoard catalog={catalog} canRecordTriage={canRecordTriage} />;
}
