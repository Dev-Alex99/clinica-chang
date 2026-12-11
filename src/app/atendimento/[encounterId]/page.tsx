import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ClinicalEncounterWorkspace } from "@/components/atendimento/clinical-encounter-workspace";
import type { EncounterWorkspaceData } from "@/components/atendimento/clinical/types";
import { AppShell } from "@/components/layout/app-shell";

import { encounters, patients, rooms, specialties } from "@/db/schema";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { hasRole } from "@/lib/auth/roles";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantPageContext } from "@/lib/auth/tenant-context";
import { formKeyForPayloadSchemaKey } from "@/lib/clinical/specialty-form-key";
import { getPlatformName } from "@/lib/env";

export function generateMetadata(): Metadata {
  return {
    title: `Atendimento Clínico — ${getPlatformName()}`,
    description: "Prontuário eletrônico médico, evolução SOAP, documentos clínicos e anexos.",
  };
}

const uuidSchema = z.string().uuid();

interface AtendimentoEncounterPageProps {
  readonly params: Promise<{ readonly encounterId: string }>;
}

export default async function AtendimentoEncounterPage({
  params,
}: AtendimentoEncounterPageProps) {
  const { encounterId } = await params;

  const tenant = await requireTenantPageContext();
  const { actor } = tenant;

  const isDoctor = hasRole(actor, "DOCTOR");
  const isPsychologist = hasRole(actor, "PSYCHOLOGIST");

  if (isPsychologist && !isDoctor) {
    redirect(`/atendimento/${encounterId}/psicologia`);
  }

  if (!isDoctor) {
    redirect("/recepcao");
  }

  const parsedId = uuidSchema.safeParse(encounterId);
  if (!parsedId.success) {
    notFound();
  }

  // The header shows identifiers (name, CPF, CNS): only the assigned physician may open it.
  // The read and its audit share one transaction in the active clinic; an encounter of
  // another clinic does not exist there (404).
  const clientMeta = extractRequestClientMetadata(await headers());
  const row = await tenant.scope.run(async (tx) => {
    const [found] = await tx
      .select({
        encounterId: encounters.id,
        professionalId: encounters.professionalId,
        status: encounters.status,
        version: encounters.version,
        queueNumber: encounters.queueNumber,
        priorityLevel: encounters.priorityLevel,
        checkedInAt: encounters.checkedInAt,
        patientId: patients.id,
        patientFullName: patients.fullName,
        patientSocialName: patients.socialName,
        patientBirthDate: patients.birthDate,
        patientBiologicalSex: patients.biologicalSex,
        patientCpf: patients.cpf,
        patientCns: patients.cns,
        patientBiologicalSex: patients.biologicalSex,
        specialtyId: specialties.id,
        specialtyCode: specialties.code,
        specialtyNamePt: specialties.namePt,
        specialtyPayloadSchemaKey: specialties.payloadSchemaKey,
        specialtyDefaultFollowUpDays: specialties.defaultFollowUpDays,
        roomNamePt: rooms.namePt,
      })
      .from(encounters)
      .innerJoin(patients, eq(encounters.patientId, patients.id))
      .innerJoin(specialties, eq(encounters.specialtyId, specialties.id))
      .innerJoin(rooms, eq(encounters.roomId, rooms.id))
      .where(eq(encounters.id, parsedId.data))
      .limit(1);
    if (found === undefined) {
      return undefined;
    }
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: "DOCTOR",
      action: actor.professionalId === found.professionalId ? "ENCOUNTER_VIEWED" : "ACCESS_DENIED",
      resourceType: "encounter",
      resourceId: found.encounterId,
      patientId: found.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
    });
    return found;
  });

  if (row === undefined) {
    notFound();
  }
  if (actor.professionalId !== row.professionalId) {
    redirect("/atendimento");
  }

  const encounterData: EncounterWorkspaceData = {
    id: row.encounterId,
    professionalId: row.professionalId,
    status: row.status,
    version: row.version,
    queueNumber: row.queueNumber,
    priorityLevel: row.priorityLevel,
    checkedInAt: row.checkedInAt.toISOString(),
    patient: {
      id: row.patientId,
      fullName: row.patientFullName,
      socialName: row.patientSocialName,
      birthDate: row.patientBirthDate,
      biologicalSex: row.patientBiologicalSex,
      cpf: row.patientCpf,
      cns: row.patientCns,
      biologicalSex: row.patientBiologicalSex,
    },
    specialty: {
      id: row.specialtyId,
      code: row.specialtyCode,
      namePt: row.specialtyNamePt,
      defaultFollowUpDays: row.specialtyDefaultFollowUpDays,
    },
    formKey: formKeyForPayloadSchemaKey(row.specialtyPayloadSchemaKey),
    roomNamePt: row.roomNamePt,
  };

  return (
    <AppShell actor={actor} clinic={tenant.shellClinic} activePath="/atendimento">
      <ClinicalEncounterWorkspace encounter={encounterData} />
    </AppShell>
  );
}
