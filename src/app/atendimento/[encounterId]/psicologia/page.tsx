import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { PsychologyEncounterWorkspace } from "@/components/atendimento/psychology-encounter-workspace";
import { AppShell } from "@/components/layout/app-shell";
import { encounters, patients, rooms, specialties } from "@/db/schema";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import { requireTenantPageContext } from "@/lib/auth/tenant-context";
import { getPlatformName } from "@/lib/env";

export function generateMetadata(): Metadata {
  return {
    title: `Atendimento psicológico — ${getPlatformName()}`,
    description:
      "Área restrita de atendimento psicológico com acesso exclusivo CRP e sigilo profissional garantido.",
  };
}

const encounterIdParamSchema = z.string().uuid();

interface PsychologyEncounterPageProps {
  readonly params: Promise<{ readonly encounterId: string }>;
}

function formatCpfForDisplay(rawCpf: string | null): string | null {
  if (rawCpf === null) {
    return null;
  }
  const digits = rawCpf.replace(/\D/g, "");
  if (digits.length !== 11) {
    return null;
  }
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

export default async function PsychologyEncounterPage({ params }: PsychologyEncounterPageProps) {
  const tenant = await requireTenantPageContext();
  const { actor } = tenant;

  // Strict CFP/CRP barrier: only active PSYCHOLOGIST with active CRP registration may enter.
  if (!hasRole(actor, "PSYCHOLOGIST") || !hasActiveCouncil(actor, "CRP")) {
    redirect("/atendimento");
  }

  const { encounterId } = await params;
  const parsedId = encounterIdParamSchema.safeParse(encounterId);
  if (!parsedId.success) {
    notFound();
  }

  const [row] = await tenant.scope.run((tx) =>
    tx
      .select({
        encounterId: encounters.id,
        professionalId: encounters.professionalId,
        status: encounters.status,
        version: encounters.version,
        queueNumber: encounters.queueNumber,
        priorityLevel: encounters.priorityLevel,
        checkedInAt: encounters.checkedInAt,
        startedAt: encounters.startedAt,
        finishedAt: encounters.finishedAt,
        patientId: patients.id,
        patientFullName: patients.fullName,
        patientSocialName: patients.socialName,
        patientBirthDate: patients.birthDate,
        patientCpf: patients.cpf,
        patientBiologicalSex: patients.biologicalSex,
        patientPhone: patients.phone,
        roomCode: rooms.code,
        roomName: rooms.namePt,
        specialtyId: specialties.id,
        specialtyName: specialties.namePt,
      })
      .from(encounters)
      .innerJoin(patients, eq(encounters.patientId, patients.id))
      .innerJoin(rooms, eq(encounters.roomId, rooms.id))
      .innerJoin(specialties, eq(encounters.specialtyId, specialties.id))
      .where(eq(encounters.id, parsedId.data))
      .limit(1),
  );

  if (row === undefined) {
    notFound();
  }

  // Enforce strict ownership: a psychologist may only open encounters assigned to themselves.
  if (actor.professionalId === null || row.professionalId !== actor.professionalId) {
    redirect("/atendimento");
  }

  return (
    <AppShell actor={actor} accountName={tenant.accountName} clinic={tenant.shellClinic}>
      <PsychologyEncounterWorkspace
        actor={{
          councilType: actor.councilType,
          councilNumber: actor.councilNumber,
        }}
        encounter={{
          id: row.encounterId,
          professionalId: row.professionalId,
          specialtyId: row.specialtyId,
          status: row.status,
          version: row.version,
          queueNumber: row.queueNumber,
          priorityLevel: row.priorityLevel,
          checkedInAt: row.checkedInAt.toISOString(),
          startedAt: row.startedAt !== null ? row.startedAt.toISOString() : null,
          finishedAt: row.finishedAt !== null ? row.finishedAt.toISOString() : null,
          roomCode: row.roomCode,
          roomName: row.roomName,
          specialtyName: row.specialtyName,
        }}
        patient={{
          id: row.patientId,
          fullName: row.patientFullName,
          socialName: row.patientSocialName,
          birthDate: row.patientBirthDate,
          cpfFormatted: formatCpfForDisplay(row.patientCpf),
          biologicalSex: row.patientBiologicalSex,
          phone: row.patientPhone,
        }}
      />
    </AppShell>
  );
}
