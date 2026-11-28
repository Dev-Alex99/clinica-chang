import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { RecepcaoWorkspace } from "@/components/recepcao/recepcao-workspace";
import type { ClinicCatalogDto } from "@/components/recepcao/types";
import { getClinicCatalog } from "@/lib/appointments/appointment-service";
import { hasAnyRole } from "@/lib/auth/roles";
import { getCurrentActor } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function RecepcaoPage() {
  const actor = await getCurrentActor();

  if (actor === null) {
    redirect("/login");
  }

  if (!hasAnyRole(actor, ["SECRETARY", "ADMIN"])) {
    redirect("/atendimento");
  }

  const rawCatalog = await getClinicCatalog(actor);
  const initialCatalog: ClinicCatalogDto = {
    specialties: [...rawCatalog.specialties],
    rooms: [...rawCatalog.rooms],
    professionals: rawCatalog.professionals.map((prof) => ({
      ...prof,
      specialtyIds: [...prof.specialtyIds],
    })),
  };

  return (
    <AppShell actor={actor} activePath="/recepcao">
      <RecepcaoWorkspace initialCatalog={initialCatalog} />
    </AppShell>
  );
}
