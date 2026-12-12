import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { RecepcaoWorkspace } from "@/components/recepcao/recepcao-workspace";
import type { RecepcaoView } from "@/components/recepcao/recepcao-workspace";
import type { ClinicCatalogDto } from "@/components/recepcao/types";
import { getClinicCatalog } from "@/lib/appointments/clinic-catalog";
import { hasAnyRole } from "@/lib/auth/roles";
import { requireTenantPageContext } from "@/lib/auth/tenant-context";
import { canRecordReceptionTriage } from "@/lib/triage/triage-service";

interface ReceptionPageProps {
  readonly view: RecepcaoView;
  /** A patient to open in Pacientes (`/recepcao/pacientes?paciente=`). */
  readonly openPatientId?: string | null;
}

/** One of the reception's routes (waiting room, agenda, patients) inside the app shell. */
export async function ReceptionPage({ view, openPatientId = null }: ReceptionPageProps) {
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
    <AppShell actor={actor} accountName={tenant.accountName} clinic={tenant.shellClinic}>
      <RecepcaoWorkspace
        key={openPatientId ?? "none"}
        view={view}
        initialCatalog={initialCatalog}
        openPatientId={openPatientId}
        canRecordTriage={canRecordTriage}
      />
    </AppShell>
  );
}
