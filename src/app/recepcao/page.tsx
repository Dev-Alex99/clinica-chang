import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { RecepcaoWorkspace } from "@/components/recepcao/recepcao-workspace";
import type { ClinicCatalogDto } from "@/components/recepcao/types";
import { getClinicCatalog } from "@/lib/appointments/clinic-catalog";
import { hasAnyRole } from "@/lib/auth/roles";
import { requireTenantPageContext } from "@/lib/auth/tenant-context";
import { canRecordReceptionTriage } from "@/lib/triage/triage-service";

export const dynamic = "force-dynamic";

export default async function RecepcaoPage() {
  const tenant = await requireTenantPageContext();
  const { actor } = tenant;

  if (!hasAnyRole(actor, ["SECRETARY", "ADMIN"])) {
    redirect("/atendimento");
  }

  const rawCatalog = await getClinicCatalog(tenant.scope, actor);
  const canRecordTriage = await canRecordReceptionTriage(tenant.scope, actor);
  const initialCatalog: ClinicCatalogDto = {
    specialties: [...rawCatalog.specialties],
    rooms: [...rawCatalog.rooms],
    professionals: rawCatalog.professionals.map((prof) => ({
      ...prof,
      specialtyIds: [...prof.specialtyIds],
    })),
  };

  return (
    <AppShell actor={actor} clinic={tenant.shellClinic} activePath="/recepcao">
      <RecepcaoWorkspace initialCatalog={initialCatalog} canRecordTriage={canRecordTriage} />
    </AppShell>
  );
}
