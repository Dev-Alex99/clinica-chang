import { z } from "zod";

/**
 * Portaria SVS/MS nº 344/1998 classification data. Which prescription form each substance
 * requires is data, set explicitly per entry (an "adendo" exception is a different
 * `requiredForm`, not code).
 *
 * Conservative criterion (Alejandro, 2026-12-10), pending clinical validation by
 * Dra. Adalfa: any doubtful classification blocks issuance. Search for
 * "pending clinical validation" to find each rule to relax.
 */

export const CONTROLLED_LISTS = [
  "A1",
  "A2",
  "A3",
  "B1",
  "B2",
  "C1",
  "C2",
  "C3",
  "C4",
  "C5",
] as const;
export type ControlledList = (typeof CONTROLLED_LISTS)[number];

export const CONTROLLED_PRESCRIPTION_FORMS = [
  "RECEITA_CONTROLE_ESPECIAL",
  "NOTIFICACAO_RECEITA_A",
  "NOTIFICACAO_RECEITA_B",
  "NOTIFICACAO_RECEITA_B2",
  "NOTIFICACAO_RECEITA_ESPECIAL_RETINOIDES",
  "NOTIFICACAO_RECEITA_TALIDOMIDA",
  "NOT_SUPPORTED",
] as const;
export type ControlledPrescriptionForm = (typeof CONTROLLED_PRESCRIPTION_FORMS)[number];

export const controlledClassificationSchema = z.object({
  list: z.enum(CONTROLLED_LISTS),
  requiredForm: z.enum(CONTROLLED_PRESCRIPTION_FORMS),
  substanceDcb: z.string().trim().min(1).max(120),
});

export type ControlledClassification = z.infer<typeof controlledClassificationSchema>;

/** The only form the system prints: Receituário de Controle Especial, 2 vias. */
export function isPrintableControlledForm(form: ControlledPrescriptionForm): boolean {
  return form === "RECEITA_CONTROLE_ESPECIAL";
}

/** pt-BR name of the printed form each classification requires. */
export const CONTROLLED_FORM_LABELS_PT: Readonly<Record<ControlledPrescriptionForm, string>> = {
  RECEITA_CONTROLE_ESPECIAL: "Receita de Controle Especial",
  NOTIFICACAO_RECEITA_A: "Notificação de Receita A",
  NOTIFICACAO_RECEITA_B: "Notificação de Receita B",
  NOTIFICACAO_RECEITA_B2: "Notificação de Receita B2",
  NOTIFICACAO_RECEITA_ESPECIAL_RETINOIDES: "Notificação de Receita Especial para Retinoides",
  NOTIFICACAO_RECEITA_TALIDOMIDA: "Notificação de Receita de Talidomida",
  NOT_SUPPORTED: "receituário próprio, não suportado pelo sistema",
};

function rce(list: "C1" | "C5", substanceDcb: string): ControlledClassification {
  return { list, requiredForm: "RECEITA_CONTROLE_ESPECIAL", substanceDcb };
}

/**
 * Classification of the catalog entries (`BR_MEDICATIONS_CATALOG` ids). Entries absent
 * here are not controlled.
 */
export const CATALOG_CONTROLLED_CLASSIFICATIONS: Readonly<
  Record<string, ControlledClassification>
> = {
  "med-sertralina-50": rce("C1", "sertralina"),
  "med-escitalopram-10": rce("C1", "escitalopram"),
  "med-fluoxetina-20": rce("C1", "fluoxetina"),
  "med-amitriptilina-25": rce("C1", "amitriptilina"),
  "med-venlafaxina-75": rce("C1", "venlafaxina"),
  "med-duloxetina-30": rce("C1", "duloxetina"),
  "med-trazodona-50": rce("C1", "trazodona"),
  "med-pregabalina-75": rce("C1", "pregabalina"),
  "med-gabapentina-300": rce("C1", "gabapentina"),
  "med-clonazepam-0-5": {
    list: "B1",
    requiredForm: "NOTIFICACAO_RECEITA_B",
    substanceDcb: "clonazepam",
  },
  "med-alprazolam-0-5": {
    list: "B1",
    requiredForm: "NOTIFICACAO_RECEITA_B",
    substanceDcb: "alprazolam",
  },
  // Pending clinical validation: does zolpidem need Notificação B at every dose?
  "med-zolpidem-10": {
    list: "B1",
    requiredForm: "NOTIFICACAO_RECEITA_B",
    substanceDcb: "zolpidem",
  },
  // Pending clinical validation: the A2 "adendo" may allow a Receita de Controle Especial
  // below a dose per unit; until confirmed, the strict A2 form applies (blocked).
  "med-tramadol-50-caps": {
    list: "A2",
    requiredForm: "NOTIFICACAO_RECEITA_A",
    substanceDcb: "tramadol",
  },
  "med-paracetamol-codeina-500-30": {
    list: "A2",
    requiredForm: "NOTIFICACAO_RECEITA_A",
    substanceDcb: "codeína",
  },
};

/** Catalog ids classified conservatively (blocked) until Dra. Adalfa validates them. */
export const CLASSIFICATIONS_PENDING_CLINICAL_VALIDATION: ReadonlySet<string> = new Set([
  "med-zolpidem-10",
  "med-tramadol-50-caps",
  "med-paracetamol-codeina-500-30",
]);

/**
 * Audit 2026-12-16: list C1 substances of common outpatient use that were missing, each checked
 * against the consolidated Anexo I published with RDC Anvisa nº 999/2025 (DOU 26/11/2025).
 */
const C1_ADDED_BY_AUDIT: readonly string[] = [
  "ácido valproico",
  "valproato",
  "divalproato",
  "fenitoína",
  "oxcarbazepina",
  "levetiracetam",
  "lacosamida",
  "primidona",
  "lítio",
  "aripiprazol",
  "ziprasidona",
  "lurasidona",
  "paliperidona",
  "clozapina",
  "levomepromazina",
  "sulpirida",
  "amissulprida",
  "flufenazina",
  "pimozida",
  "desvenlafaxina",
  "fluvoxamina",
  "vortioxetina",
  "agomelatina",
  "mianserina",
  "biperideno",
  "amantadina",
  "pramipexol",
  "selegilina",
  "rasagilina",
  "tranilcipromina",
  "moclobemida",
  "donepezila",
  "memantina",
  "rivastigmina",
  "galantamina",
  "naltrexona",
  "dissulfiram",
  "atomoxetina",
  "tetrabenazina",
];

/** Audit 2026-12-16: list B1 substances (Notificação de Receita B) that were missing (RDC 999/2025). */
const B1_ADDED_BY_AUDIT: readonly string[] = [
  "clobazam",
  "cloxazolam",
  "clordiazepóxido",
  "estazolam",
  "flunitrazepam",
  "flurazepam",
  "nitrazepam",
  "zopiclona",
  "eszopiclona",
  "modafinila",
  "armodafinila",
  "lemborexante",
  "triexifenidil",
  "cetamina",
  "escetamina",
];

/**
 * Controlled substances that are not in the catalog, recognised in free text by their DCB
 * (Denominação Comum Brasileira). Pending clinical validation as a whole: conservative,
 * so that a typed controlled drug is never printed on a simple prescription.
 */
export const ADDITIONAL_CONTROLLED_SUBSTANCES: readonly ControlledClassification[] = [
  ...[
    "bupropiona",
    "carbamazepina",
    "citalopram",
    "paroxetina",
    "nortriptilina",
    "clomipramina",
    "imipramina",
    "mirtazapina",
    "quetiapina",
    "risperidona",
    "olanzapina",
    "haloperidol",
    "clorpromazina",
    "lamotrigina",
    "topiramato",
    ...C1_ADDED_BY_AUDIT,
  ].map((dcb) => rce("C1", dcb)),
  ...[
    "testosterona",
    "oxandrolona",
    "nandrolona",
    "metiltestosterona",
    "estanozolol",
    "oximetolona",
  ].map((dcb) => rce("C5", dcb)),
  ...["diazepam", "lorazepam", "bromazepam", "midazolam", ...B1_ADDED_BY_AUDIT].map(
    (dcb): ControlledClassification => ({
      list: "B1",
      requiredForm: "NOTIFICACAO_RECEITA_B",
      substanceDcb: dcb,
    }),
  ),
  // Lista B1, adendos 2 and 9: medicines with these go on a Receita de Controle Especial.
  ...["fenobarbital", "perampanel"].map((dcb): ControlledClassification => ({
    list: "B1",
    requiredForm: "RECEITA_CONTROLE_ESPECIAL",
    substanceDcb: dcb,
  })),
  ...["sibutramina", "anfepramona", "femproporex", "mazindol"].map(
    (dcb): ControlledClassification => ({
      list: "B2",
      requiredForm: "NOTIFICACAO_RECEITA_B2",
      substanceDcb: dcb,
    }),
  ),
  // Conservative: some A1 forms have an RCE adendo (oxicodona LC up to 40 mg, buprenorfina patch);
  // the strict form applies until the clinic validates them.
  ...[
    "morfina",
    "metadona",
    "oxicodona",
    "fentanila",
    "buprenorfina",
    "tapentadol",
    "petidina",
    "hidromorfona",
  ].map((dcb): ControlledClassification => ({
    list: "A1",
    requiredForm: "NOTIFICACAO_RECEITA_A",
    substanceDcb: dcb,
  })),
  ...["metilfenidato", "lisdexanfetamina", "dexanfetamina"].map(
    (dcb): ControlledClassification => ({
      list: "A3",
      requiredForm: "NOTIFICACAO_RECEITA_A",
      substanceDcb: dcb,
    }),
  ),
  {
    list: "C2",
    requiredForm: "NOTIFICACAO_RECEITA_ESPECIAL_RETINOIDES",
    substanceDcb: "isotretinoína",
  },
  {
    list: "C2",
    requiredForm: "NOTIFICACAO_RECEITA_ESPECIAL_RETINOIDES",
    substanceDcb: "acitretina",
  },
  { list: "C3", requiredForm: "NOTIFICACAO_RECEITA_TALIDOMIDA", substanceDcb: "talidomida" },
];
