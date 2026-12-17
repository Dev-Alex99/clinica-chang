import { z, ZodError } from "zod";
import { createPatientSchema, isMinorBirthDate } from "@/lib/patients/patient-schemas";
import type { CreatePatientInput, ParsedCreatePatientInput } from "@/lib/patients/patient-schemas";
import { OPTIONAL_CONSENT_SUBJECTS } from "@/lib/privacy/privacy-record-kinds";
import type { OptionalConsentSubject, PrivacyDeclarant } from "@/lib/privacy/privacy-record-kinds";

/**
 * What the pre-cadastro sends besides the patient's cadastro: the acknowledgement of the clinic's
 * privacy notice (Parte A, required, not a consent), the optional consents ticked (Parte B, none
 * by default) and the allergies the patient reports.
 */
const onboardingRegistrationExtrasSchema = z.object({
  privacyNoticeAcknowledged: z.literal(true, {
    errorMap: () => ({
      message: "Confirme que leu o Aviso de Privacidade para enviar o pré-cadastro.",
    }),
  }),
  optionalConsents: z
    .array(
      z.enum(OPTIONAL_CONSENT_SUBJECTS, {
        errorMap: () => ({ message: "Autorização opcional inválida." }),
      }),
    )
    .max(OPTIONAL_CONSENT_SUBJECTS.length)
    .optional()
    .transform((value) => [...new Set(value ?? [])]),
  reportedAllergies: z
    .string()
    .trim()
    .max(500, { message: "Alergias informadas devem ter no máximo 500 caracteres." })
    .transform((value) => (value.length === 0 ? null : value))
    .nullable()
    .optional(),
});

export type SubmitOnboardingRegistrationInput = CreatePatientInput & {
  readonly privacyNoticeAcknowledged: true;
  readonly optionalConsents?: readonly OptionalConsentSubject[];
  readonly reportedAllergies?: string | null;
};

export interface ParsedOnboardingRegistration {
  readonly patient: ParsedCreatePatientInput;
  readonly reportedAllergies: string | null;
  readonly optionalConsents: readonly OptionalConsentSubject[];
  /** A minor's pre-cadastro is filled and declared by the guardian (LGPD art. 14). */
  readonly declarant: PrivacyDeclarant;
}

/** Validates the whole submission at once, so every field's message comes back together. */
export function parseOnboardingRegistrationInput(rawInput: unknown): ParsedOnboardingRegistration {
  const objectResult = z.record(z.string(), z.unknown()).safeParse(rawInput);
  if (!objectResult.success) {
    throw new ZodError(objectResult.error.issues);
  }

  const { privacyNoticeAcknowledged, optionalConsents, reportedAllergies, ...patientPayload } =
    objectResult.data;

  const extrasResult = onboardingRegistrationExtrasSchema.safeParse({
    privacyNoticeAcknowledged,
    optionalConsents,
    reportedAllergies,
  });
  const patientResult = createPatientSchema.safeParse(patientPayload);

  if (!extrasResult.success || !patientResult.success) {
    throw new ZodError([
      ...(extrasResult.success ? [] : extrasResult.error.issues),
      ...(patientResult.success ? [] : patientResult.error.issues),
    ]);
  }

  return {
    patient: patientResult.data,
    reportedAllergies: extrasResult.data.reportedAllergies ?? null,
    optionalConsents: extrasResult.data.optionalConsents,
    declarant: isMinorBirthDate(patientResult.data.birthDate) ? "GUARDIAN" : "PATIENT",
  };
}
