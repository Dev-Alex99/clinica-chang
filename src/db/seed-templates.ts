import type { ClinicalTemplateCategory, ClinicalTemplateScope } from "./schema";
import { clinicalTemplates } from "./schema";
import type { TenantTx } from "./tenant-scope";

/** Dev-only favorite templates of a seeded doctor (spec 03, D8): one of each medical category. */
export interface DemoTemplate {
  readonly key: string;
  readonly category: ClinicalTemplateCategory;
  readonly scope: ClinicalTemplateScope;
  readonly title: string;
  readonly trigger: string | null;
  readonly content: Readonly<Record<string, unknown>>;
}

export const DEMO_TEMPLATES: readonly DemoTemplate[] = [
  {
    key: "kit-amigdalite",
    category: "PRESCRIPTION",
    scope: "CLINIC",
    title: "Amigdalite bacteriana — adulto",
    trigger: null,
    content: {
      title: "Receituário de Antimicrobianos",
      body: "Retornar se febre persistir após 72 horas.",
      prescriptionCategory: "ANTIMICROBIAL",
      continuousUse: false,
      items: [
        {
          medication: "Amoxicilina 500mg cápsula",
          usageType: "USO_INTERNO",
          frequency: "8/8h",
          duration: "10 dias",
        },
        {
          medication: "Dipirona 1g comprimido",
          usageType: "USO_INTERNO",
          frequency: "6/6h se dor ou febre",
        },
      ],
    },
  },
  {
    key: "favorito-dipirona",
    category: "PRESCRIPTION_ITEM",
    scope: "PERSONAL",
    title: "Dipirona 1g — se dor",
    trigger: null,
    content: {
      item: {
        medication: "Dipirona 1g comprimido",
        frequency: "6/6h",
        instructions: "Se dor ou febre.",
      },
    },
  },
  {
    key: "exames-checkup",
    category: "EXAM_REQUEST",
    scope: "CLINIC",
    title: "Check-up adulto",
    trigger: null,
    content: {
      title: "Solicitação de Exames",
      body: "",
      exams: ["Hemograma completo", "Glicemia de jejum", "Perfil lipídico"],
    },
  },
  {
    key: "atestado-3-dias",
    category: "MEDICAL_CERTIFICATE",
    scope: "PERSONAL",
    title: "Afastamento de 3 dias",
    trigger: null,
    content: {
      title: "Atestado Médico",
      body: "",
      certificateKind: "AFASTAMENTO",
      daysOff: "3",
      purpose: "",
      includeCid10: false,
    },
  },
  {
    key: "snippet-ivas",
    category: "SOAP_SNIPPET",
    scope: "PERSONAL",
    title: "IVAS — anamnese",
    trigger: "ivas",
    content: {
      section: "S",
      text: "Nega febre, dispneia ou dor torácica. Coriza hialina há 3 dias.",
    },
  },
];

/** Fixed ids per clinic and key, so the seed can run again without duplicating. */
function demoTemplateId(clinicOrdinal: number, index: number): string {
  return `00000000-0000-7000-8003-${String(clinicOrdinal).padStart(4, "0")}${String(index).padStart(8, "0")}`;
}

/** Writes the demo templates of `professionalId` in the transaction's clinic; idempotent. */
export async function seedDemoTemplates(
  tx: TenantTx,
  clinicOrdinal: number,
  professionalId: string,
): Promise<void> {
  await tx
    .insert(clinicalTemplates)
    .values(
      DEMO_TEMPLATES.map((template, index) => ({
        id: demoTemplateId(clinicOrdinal, index),
        professionalId,
        category: template.category,
        scope: template.scope,
        title: template.title,
        trigger: template.trigger,
        content: template.content,
      })),
    )
    .onConflictDoNothing();
}

/** Dra. Mariana's favorite of the typical-consult E2E (spec 03, D9): Enter on Paracetamol 500 mg applies it. */
const PARACETAMOL_FAVORITE_ID = "00000000-0000-7000-8004-000000000001";

/** Writes the clinic nº 1 doctor's favorite medication in the transaction's clinic; idempotent. */
export async function seedDoctorFavorite(tx: TenantTx, professionalId: string): Promise<void> {
  await tx
    .insert(clinicalTemplates)
    .values({
      id: PARACETAMOL_FAVORITE_ID,
      professionalId,
      category: "PRESCRIPTION_ITEM",
      scope: "PERSONAL",
      title: "Paracetamol 500 mg — cefaleia",
      trigger: null,
      content: {
        item: {
          medication: "Paracetamol 500 mg (comprimido)",
          catalogId: "med-paracetamol-500-comp",
          dosage: "1 comprimido",
          usageType: "USO_INTERNO",
          route: "ORAL",
          frequency: "6/6h",
          duration: { kind: "DAYS", days: 3 },
          quantity: "1 caixa (20 comprimidos)",
          instructions: "Se cefaleia ou febre.",
          addToActiveMedications: false,
        },
      },
    })
    .onConflictDoNothing();
}
