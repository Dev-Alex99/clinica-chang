import { redirect } from "next/navigation";
import { z } from "zod";
import { AppShell } from "@/components/layout/app-shell";
import { RecepcaoWorkspace } from "@/components/recepcao/recepcao-workspace";
import type { ClinicCatalogDto } from "@/components/recepcao/types";
import { getClinicCatalog } from "@/lib/appointments/clinic-catalog";
import { hasAnyRole } from "@/lib/auth/roles";
import { requireTenantPageContext } from "@/lib/auth/tenant-context";
import { canRecordReceptionTriage } from "@/lib/triage/triage-service";

export const dynamic = "force-dynamic";

interface RecepcaoPageProps {
  readonly searchParams: Promise<{ readonly paciente?: string | readonly string[] }>;
}

export default async function RecepcaoPage({ searchParams }: RecepcaoPageProps) {
  // `?paciente=<id>` (the patient search, spec 03 D5) opens that patient's record.
  const requested = z
    .string()
    .uuid()
    .safeParse((await searchParams).paciente);
  const openPatientId = requested.success ? requested.data : null;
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
        initialCatalog={initialCatalog}
        openPatientId={openPatientId}
        canRecordTriage={canRecordTriage}
      />
    </AppShell>
  );
}
