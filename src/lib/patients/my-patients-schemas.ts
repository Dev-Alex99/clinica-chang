import { z } from "zod";

/** The periods "Meus pacientes" filters by, in days (spec 07, ticket 01). */
export const MY_PATIENTS_PERIODS = ["7", "30", "90"] as const;
export type MyPatientsPeriod = (typeof MY_PATIENTS_PERIODS)[number];
export const DEFAULT_MY_PATIENTS_PERIOD: MyPatientsPeriod = "30";
export const MY_PATIENTS_PAGE_SIZE = 20;
/** The longest name search the list accepts; the search field stops typing there. */
export const MY_PATIENTS_SEARCH_MAX_LENGTH = 120;

/** Reads a period from untrusted text (the address bar); anything unknown is `null`. */
export function parseMyPatientsPeriod(value: string | null): MyPatientsPeriod | null {
  return MY_PATIENTS_PERIODS.find((period) => period === value) ?? null;
}

export const myPatientsQuerySchema = z.object({
  period: z
    .enum(MY_PATIENTS_PERIODS, {
      errorMap: () => ({ message: "Período deve ser de 7, 30 ou 90 dias." }),
    })
    .default(DEFAULT_MY_PATIENTS_PERIOD)
    .transform(Number),
  q: z
    .string()
    .trim()
    .max(MY_PATIENTS_SEARCH_MAX_LENGTH, {
      message: `Termo de busca deve ter no máximo ${MY_PATIENTS_SEARCH_MAX_LENGTH} caracteres.`,
    })
    .transform((value) => (value.length === 0 ? undefined : value))
    .optional(),
  limit: z.coerce.number().int().min(1).max(50).default(MY_PATIENTS_PAGE_SIZE),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

export type MyPatientsQuery = z.output<typeof myPatientsQuerySchema>;

/** The diagnosis of the last consultation: its main CID-10, else its first CIAP-2 code. */
export const myPatientDiagnosisSchema = z.object({
  system: z.enum(["CID10", "CIAP2"]),
  code: z.string(),
  description: z.string(),
});
export type MyPatientDiagnosis = z.infer<typeof myPatientDiagnosisSchema>;

const baseItemSchema = z.object({
  patientId: z.string().uuid(),
  displayName: z.string(),
  fullName: z.string(),
  birthDate: z.string(),
  lastVisitAt: z.string(),
});

/** One row of `GET /api/v1/my-patients`, as the browser reads it. */
export const myPatientItemDtoSchema = z.discriminatedUnion("domain", [
  baseItemSchema.extend({
    domain: z.literal("MEDICAL"),
    diagnosis: myPatientDiagnosisSchema.nullable(),
    hasSevereAllergy: z.boolean(),
  }),
  // A psychologist's list carries no medical data (invariant 1).
  baseItemSchema.extend({ domain: z.literal("PSYCHOLOGY") }),
]);
export type MyPatientItemDto = z.infer<typeof myPatientItemDtoSchema>;

export const myPatientsResponseSchema = z.object({
  data: z.array(myPatientItemDtoSchema),
  domain: z.enum(["MEDICAL", "PSYCHOLOGY"]),
  pagination: z.object({
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
  }),
});
export type MyPatientsResponse = z.infer<typeof myPatientsResponseSchema>;
