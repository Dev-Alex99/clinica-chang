import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ClinicalEncounterWorkspace } from "@/components/atendimento/clinical-encounter-workspace";
import type { EncounterWorkspaceData } from "@/components/atendimento/clinical/types";
import { AppShell } from "@/components/layout/app-shell";
import { getDb } from "@/db";
import { encounters, patients, rooms, specialties } from "@/db/schema";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { hasRole } from "@/lib/auth/roles";
import { extractRequestClientMetadata } from "@/lib/auth/session";
import { requireTenantPageContext } from "@/lib/auth/tenant-context";
import { formKeyForPayloadSchemaKey } from "@/lib/clinical/specialty-form-key";

export const metadata: Metadata = {
  title: "Atendimento Clínico — Clínica Chang",
  description: "Prontuário eletrônico médico, evolução SOAP, documentos clínicos e anexos.",
};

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

  const db = getDb();
  const [row] = await db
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
      patientCpf: patients.cpf,
      patientCns: patients.cns,
      specialtyId: specialties.id,
      specialtyCode: specialties.code,
      specialtyNamePt: specialties.namePt,
      specialtyPayloadSchemaKey: specialties.payloadSchemaKey,
      roomNamePt: rooms.namePt,
    })
    .from(encounters)
    .innerJoin(patients, eq(encounters.patientId, patients.id))
    .innerJoin(specialties, eq(encounters.specialtyId, specialties.id))
    .innerJoin(rooms, eq(encounters.roomId, rooms.id))
    .where(eq(encounters.id, parsedId.data))
    .limit(1);

  if (row === undefined) {
    notFound();
  }

  // The header shows identifiers (name, CPF, CNS): only the assigned physician may open it.
  const isAssigned = actor.professionalId === row.professionalId;
  const requestHeaders = await headers();
  const clientMeta = extractRequestClientMetadata(requestHeaders);
  await recordAuditEvent(db, {
    actorId: actor.userId,
    actorRole: "DOCTOR",
    action: isAssigned ? "ENCOUNTER_VIEWED" : "ACCESS_DENIED",
    resourceType: "encounter",
    resourceId: row.encounterId,
    patientId: row.patientId,
    ipAddress: clientMeta.ipAddress,
    userAgent: clientMeta.userAgent,
  });
  if (!isAssigned) {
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
      cpf: row.patientCpf,
      cns: row.patientCns,
    },
    specialty: {
      id: row.specialtyId,
      code: row.specialtyCode,
      namePt: row.specialtyNamePt,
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
