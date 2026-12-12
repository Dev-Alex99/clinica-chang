"use client";

import { InlineAlert } from "@/components/ui/inline-alert";
import { overviewResponseSchema } from "./admin-dtos";
import { useAdminQuery } from "./admin-request";
import { RoomsPanel } from "./rooms-panel";
import { SpecialtiesPanel } from "./specialties-panel";

const catalog = overviewResponseSchema.transform((body) => body.data);

/** Administração › Consultórios e especialidades. */
export function RoomsSection() {
  const overview = useAdminQuery(
    "/api/v1/admin/overview",
    catalog,
    "Não foi possível carregar os consultórios e especialidades.",
  );
  if (overview.error !== null && overview.data === null) {
    return <InlineAlert tone="error">{overview.error}</InlineAlert>;
  }
  return (
    <>
      {overview.error === null ? null : <InlineAlert tone="error">{overview.error}</InlineAlert>}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <RoomsPanel rooms={overview.data?.rooms ?? null} onChanged={overview.reload} />
        <SpecialtiesPanel
          specialties={overview.data?.specialties ?? null}
          onChanged={overview.reload}
        />
      </div>
    </>
  );
}
