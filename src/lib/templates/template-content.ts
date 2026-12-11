import { z } from "zod";
import type { ClinicalTemplateCategory } from "@/db/schema/enums";
import { PRESCRIPTION_CATEGORIES } from "@/lib/documents/prescription-issuance-policy";
import { storedPrescriptionDurationSchema } from "@/lib/documents/prescription-posology";

/**
 * Typed content of clinical templates (spec 03, D8): one shape per category, shared by the
 * template service (validated on write and on read) and the UI. Pure: no database, no React.
 */

export type TemplateDomain = "MEDICAL" | "PSYCHOLOGY";

/** Which council's domain each category belongs to: doctors (CRM) or psychologists (CRP). */
export const TEMPLATE_CATEGORY_DOMAIN: Readonly<Record<ClinicalTemplateCategory, TemplateDomain>> =
  {
    PRESCRIPTION: "MEDICAL",
    PRESCRIPTION_ITEM: "MEDICAL",
    EXAM_REQUEST: "MEDICAL",
    MEDICAL_CERTIFICATE: "MEDICAL",
    ULTRASOUND_REPORT: "MEDICAL",
    SOAP_SNIPPET: "MEDICAL",
    PSYCHOLOGY_SESSION: "PSYCHOLOGY",
  };

/** Display order of the categories, as "Meus modelos" groups them. */
const CATEGORY_ORDER: readonly ClinicalTemplateCategory[] = [
  "PRESCRIPTION",
  "PRESCRIPTION_ITEM",
  "EXAM_REQUEST",
  "MEDICAL_CERTIFICATE",
  "ULTRASOUND_REPORT",
  "SOAP_SNIPPET",
  "PSYCHOLOGY_SESSION",
];

export function templateCategoriesOf(domain: TemplateDomain): readonly ClinicalTemplateCategory[] {
  return CATEGORY_ORDER.filter((category) => TEMPLATE_CATEGORY_DOMAIN[category] === domain);
}

export const TEMPLATE_CATEGORY_LABELS: Readonly<Record<ClinicalTemplateCategory, string>> = {
  PRESCRIPTION: "Kits de receita",
  PRESCRIPTION_ITEM: "Medicamentos favoritos",
  EXAM_REQUEST: "Pedidos de exame",
  MEDICAL_CERTIFICATE: "Atestados",
  ULTRASOUND_REPORT: "Laudos de ultrassonografia",
  SOAP_SNIPPET: "Trechos SOAP",
  PSYCHOLOGY_SESSION: "Modelos de sessão",
};

const INVALID_CONTENT_MESSAGE = "Conteúdo do modelo inválido.";

function contentObject<T extends z.ZodRawShape>(shape: T) {
  return z.object(shape, {
    invalid_type_error: INVALID_CONTENT_MESSAGE,
    required_error: INVALID_CONTENT_MESSAGE,
  });
}

function optionalText(maxLength: number) {
  return z
    .string()
    .trim()
    .max(maxLength, `O texto deve ter no máximo ${maxLength} caracteres.`)
    .optional();
}

/** Free text of every document form: the title and general instructions the panel keeps. */
const documentFormShape = {
  title: optionalText(160),
  body: optionalText(20_000),
};

/** One medication as the prescription builder writes it. */
export const templatePrescriptionItemSchema = z.object({
  medication: z
    .string({ required_error: "Informe o nome do medicamento." })
    .trim()
    .min(1, "Informe o nome do medicamento.")
    .max(200, "O nome do medicamento deve ter no máximo 200 caracteres."),
  catalogId: optionalText(120),
  dosage: optionalText(120),
  pharmaceuticalForm: optionalText(120),
  usageType: z.enum(["USO_INTERNO", "USO_EXTERNO"]).optional(),
  /** A listed route (spec 03, D9) or, in a template saved before, its free text. */
  route: optionalText(100),
  quantity: optionalText(80),
  frequency: optionalText(120),
  duration: storedPrescriptionDurationSchema,
  instructions: optionalText(500),
  addToActiveMedications: z.boolean().optional(),
});

export type TemplatePrescriptionItem = z.infer<typeof templatePrescriptionItemSchema>;

const prescriptionKitContentSchema = contentObject({
  ...documentFormShape,
  items: z
    .array(templatePrescriptionItemSchema, {
      required_error: "O kit de receita precisa de ao menos um medicamento.",
    })
    .min(1, "O kit de receita precisa de ao menos um medicamento.")
    .max(50, "O kit de receita pode ter no máximo 50 medicamentos."),
  prescriptionCategory: z.enum(PRESCRIPTION_CATEGORIES).optional(),
  continuousUse: z.boolean().optional(),
});

const prescriptionItemContentSchema = contentObject({
  item: templatePrescriptionItemSchema,
});

export const SOAP_SNIPPET_SECTIONS = ["S", "O", "A", "P", "ANY"] as const;
export type SoapSnippetSection = (typeof SOAP_SNIPPET_SECTIONS)[number];

export const soapSnippetContentSchema = contentObject({
  section: z.enum(SOAP_SNIPPET_SECTIONS, {
    errorMap: () => ({ message: "Escolha a seção do trecho SOAP." }),
  }),
  text: z
    .string({ required_error: "Informe o texto do trecho." })
    .trim()
    .min(1, "Informe o texto do trecho.")
    .max(5000, "O trecho deve ter no máximo 5000 caracteres."),
});

const examRequestContentSchema = contentObject({
  ...documentFormShape,
  exams: z
    .array(z.string().trim().min(1).max(300))
    .max(100, "O modelo pode ter no máximo 100 exames.")
    .default([]),
}).refine((content) => content.exams.length > 0 || (content.body ?? "").length > 0, {
  message: "Inclua ao menos um exame no modelo.",
});

const medicalCertificateContentSchema = contentObject({
  ...documentFormShape,
  certificateKind: z.enum(["AFASTAMENTO", "COMPARECIMENTO", "ACOMPANHAMENTO", "SAUDE"]).optional(),
  daysOff: z
    .string()
    .trim()
    .regex(/^\d{0,3}$/, "Dias de afastamento inválidos.")
    .optional(),
  purpose: optionalText(500),
  includeCid10: z.boolean().optional(),
});

const ultrasoundReportContentSchema = contentObject({
  ...documentFormShape,
  /**
   * The exam definition (spec 04, D8) the template applies over in the USG report: its findings
   * ("Região: texto") fill the regions of that exam type and its impression the impression.
   */
  examTemplateKey: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,59}$/, "Tipo de exame inválido.")
    .optional(),
  examTitle: optionalText(200),
  equipment: optionalText(200),
  clinicalIndication: optionalText(2000),
  technique: optionalText(2000),
  findings: z.array(z.string().trim().min(1).max(2000)).max(100).optional(),
  impression: optionalText(5000),
  observations: optionalText(5000),
}).refine(
  (content) =>
    (content.examTitle ?? "").length > 0 ||
    (content.findings ?? []).length > 0 ||
    (content.impression ?? "").length > 0,
  { message: "Preencha ao menos o título do exame, um achado ou a impressão." },
);

/** The free-text fields of a psychology session a template may prefill. */
export const PSYCHOLOGY_SESSION_TEXT_FIELDS = [
  "demandOrComplaint",
  "sessionEvolution",
  "therapeuticPlan",
  "interventions",
  "riskAssessment",
  "nextSessionFocus",
] as const;
export type PsychologySessionTextField = (typeof PSYCHOLOGY_SESSION_TEXT_FIELDS)[number];

export const PSYCHOLOGY_SESSION_FIELD_LABELS: Readonly<Record<PsychologySessionTextField, string>> =
  {
    demandOrComplaint: "Demanda ou queixa principal",
    sessionEvolution: "Evolução da sessão",
    therapeuticPlan: "Plano terapêutico",
    interventions: "Intervenções",
    riskAssessment: "Avaliação de risco",
    nextSessionFocus: "Foco da próxima sessão",
  };

const psychologySessionContentSchema = contentObject({
  fields: z.object({
    demandOrComplaint: optionalText(5000),
    sessionEvolution: optionalText(20_000),
    therapeuticPlan: optionalText(10_000),
    interventions: optionalText(10_000),
    riskAssessment: optionalText(5000),
    nextSessionFocus: optionalText(5000),
  }),
}).refine((content) => Object.values(content.fields).some((value) => (value ?? "").length > 0), {
  message: "Preencha ao menos um campo do modelo de sessão.",
});

/** Template content discriminated by category: what a valid row of `clinical_templates` holds. */
export const templateContentSchema = z.discriminatedUnion("category", [
  z.object({ category: z.literal("PRESCRIPTION"), content: prescriptionKitContentSchema }),
  z.object({ category: z.literal("PRESCRIPTION_ITEM"), content: prescriptionItemContentSchema }),
  z.object({ category: z.literal("EXAM_REQUEST"), content: examRequestContentSchema }),
  z.object({
    category: z.literal("MEDICAL_CERTIFICATE"),
    content: medicalCertificateContentSchema,
  }),
  z.object({ category: z.literal("ULTRASOUND_REPORT"), content: ultrasoundReportContentSchema }),
  z.object({ category: z.literal("SOAP_SNIPPET"), content: soapSnippetContentSchema }),
  z.object({ category: z.literal("PSYCHOLOGY_SESSION"), content: psychologySessionContentSchema }),
]);

export type CategorizedTemplateContent = z.infer<typeof templateContentSchema>;
export type TemplateContentOf<C extends ClinicalTemplateCategory> = Extract<
  CategorizedTemplateContent,
  { category: C }
>["content"];
export type TemplateContent = CategorizedTemplateContent["content"];

export type TemplateContentResult =
  | { readonly ok: true; readonly content: TemplateContent }
  | { readonly ok: false; readonly message: string };

/** Validates `content` against the shape of `category`; the message is the first pt-BR issue. */
export function parseTemplateContent(
  category: ClinicalTemplateCategory,
  content: unknown,
): TemplateContentResult {
  const parsed = templateContentSchema.safeParse({ category, content });
  if (parsed.success) {
    return { ok: true, content: parsed.data.content };
  }
  return { ok: false, message: parsed.error.issues[0]?.message ?? INVALID_CONTENT_MESSAGE };
}

const TRIGGER_PATTERN = /^[a-z0-9-]{2,24}$/;

export type SnippetTriggerResult =
  | { readonly ok: true; readonly trigger: string }
  | { readonly ok: false; readonly message: string };

/** A snippet shortcut as typed after the dot (`.ivas`): lower case, 2–24 letters, digits or hyphens. */
export function parseSnippetTrigger(raw: string): SnippetTriggerResult {
  const trigger = raw.trim().replace(/^\./, "").toLowerCase();
  if (!TRIGGER_PATTERN.test(trigger)) {
    return {
      ok: false,
      message: "O atalho deve ter de 2 a 24 caracteres: letras minúsculas, números ou hífen.",
    };
  }
  return { ok: true, trigger };
}
