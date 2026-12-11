/**
 * The unique constraints a user can run into, by name, with the 409 that explains each one. A
 * service that expects one of them maps it to its own domain error first; this table is what
 * `apiHandler` answers when none did. A unique violation on a constraint missing here is answered
 * with the generic `DUPLICATE_RECORD` and logged by name, so a missing service check shows up in the
 * logs. `unique-constraint-conflicts.test.ts` checks that every name exists in the migrated schema.
 */

export interface UniqueConflict {
  readonly code: string;
  readonly message: string;
}

export const DUPLICATE_RECORD_CONFLICT: UniqueConflict = {
  code: "DUPLICATE_RECORD",
  message: "Já existe um registro com estes dados. Verifique as informações e tente novamente.",
};

const UNIQUE_CONFLICT_TABLE = {
  users_email_unique: {
    code: "USER_ALREADY_EXISTS",
    message: "Já existe um usuário cadastrado com este e-mail.",
  },
  uq_user_roles_clinic_user_role: {
    code: "ROLE_ALREADY_ASSIGNED",
    message: "Este usuário já possui este perfil nesta clínica.",
  },
  uq_professionals_clinic_user: {
    code: "PROFESSIONAL_ALREADY_EXISTS",
    message: "Este usuário já está cadastrado como profissional nesta clínica.",
  },
  uq_professionals_clinic_council: {
    code: "COUNCIL_ALREADY_EXISTS",
    message: "Já existe um profissional cadastrado com este número de conselho (CRM/CRP).",
  },
  uq_rooms_clinic_code: {
    code: "ROOM_ALREADY_EXISTS",
    message: "Já existe uma sala cadastrada com este nome ou código.",
  },
  uq_specialties_clinic_code: {
    code: "SPECIALTY_ALREADY_EXISTS",
    message: "Já existe uma especialidade cadastrada com este nome ou código.",
  },
  uq_patients_clinic_cpf: {
    code: "DUPLICATE_PATIENT",
    message: "Já existe um paciente cadastrado com este CPF.",
  },
  uq_patients_clinic_cns: {
    code: "DUPLICATE_PATIENT",
    message: "Já existe um paciente cadastrado com este CNS.",
  },
  encounters_appointment_id_unique: {
    code: "ENCOUNTER_CONFLICT",
    message: "Este agendamento já possui um atendimento registrado.",
  },
  uq_encounter_triages_encounter: {
    code: "TRIAGE_ALREADY_EXISTS",
    message: "Este atendimento já possui uma triagem registrada.",
  },
  uq_immunotherapy_doses_course_number: {
    code: "IMMUNOTHERAPY_DOSE_CONFLICT",
    message:
      "Outra aplicação desta imunoterapia foi registrada ao mesmo tempo. Recarregue e confira.",
  },
  uq_clinical_record_images_position: {
    code: "REPORT_IMAGES_CHANGED",
    message:
      "As imagens do laudo foram alteradas em outra janela. Recarregue e organize novamente.",
  },
  uq_observations_supersedes: {
    code: "OBSERVATION_ALREADY_CORRECTED",
    message: "Este valor já foi corrigido em outra janela. Recarregue e confira.",
  },
  uq_immunotherapy_dose_reactions_dose_onset: {
    code: "IMMUNOTHERAPY_REACTION_RECORDED",
    message: "A reação desta aplicação já foi registrada.",
  },
  clinical_records_encounter_id_unique: {
    code: "CLINICAL_RECORD_ALREADY_EXISTS",
    message: "Já existe um prontuário clínico vinculado a este atendimento.",
  },
  psychology_records_encounter_id_unique: {
    code: "PSYCHOLOGY_RECORD_ALREADY_EXISTS",
    message: "Já existe um registro psicológico vinculado a este atendimento.",
  },
  uq_clinical_templates_personal_trigger: {
    code: "TEMPLATE_TRIGGER_TAKEN",
    message: "Você já possui um modelo com este atalho.",
  },
  uq_clinical_templates_clinic_trigger: {
    code: "TEMPLATE_TRIGGER_TAKEN",
    message: "A clínica já possui um modelo com este atalho.",
  },
  uq_clinical_templates_shared_from: {
    code: "TEMPLATE_ALREADY_SHARED",
    message: "Este modelo já foi compartilhado com a clínica.",
  },
  uq_service_prices_clinic_name: {
    code: "SERVICE_PRICE_ALREADY_EXISTS",
    message: "Já existe um serviço cadastrado com este nome.",
  },
  uq_payments_clinic_receipt_number: {
    code: "RECEIPT_NUMBER_TAKEN",
    message: "Este número de recibo já foi utilizado.",
  },
} as const satisfies Record<string, UniqueConflict>;

export const UNIQUE_CONFLICTS: ReadonlyMap<string, UniqueConflict> = new Map(
  Object.entries(UNIQUE_CONFLICT_TABLE),
);

/** The 409 for a violation of `constraint`, and whether the table knew it. */
export function uniqueConflictFor(constraint: string | undefined): {
  readonly conflict: UniqueConflict;
  readonly known: boolean;
} {
  const known = constraint === undefined ? undefined : UNIQUE_CONFLICTS.get(constraint);
  return known === undefined
    ? { conflict: DUPLICATE_RECORD_CONFLICT, known: false }
    : { conflict: known, known: true };
}
