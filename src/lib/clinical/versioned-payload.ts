import { allergyV2LinesPtBr } from "./allergy-payload-text";
import type {
  AlergologiaV2Payload,
  FormEnginePayload,
  SpecialtyPayload,
  UltrassonografiaV2Payload,
} from "./clinical-schemas";
import type { ClinicalValidationErrorCode } from "./clinical-errors";
import type { ObservationProjection } from "./consultation-observations";
import type { FormDefinition, FormValues } from "./forms/form-definition";
import { formObservations } from "./forms/form-observations";
import { formDefinitionFor } from "./forms/form-registry";
import { formValuesLinesPtBr } from "./forms/form-text";
import { prickTestObservations, prickTestSignIssue } from "./prick-test";
import { ultrasoundExamDefinition } from "./ultrasound/exam-catalog";
import { reportObservations, ultrasoundReportLinesPtBr } from "./ultrasound/report-evaluation";

/** A payload after v1: the envelope `{ specialty, schemaVersion, values }` (spec 04, D5). */
export type VersionedPayload = Extract<SpecialtyPayload, { values: unknown }>;

/**
 * Whether a payload is a versioned envelope rather than a flat v1 payload. This module is the one
 * place that tells payload versions apart (env/03): the lint rule `clinica/payload-version-dispatch`
 * refuses `"values" in` and `schemaVersion === <n>` anywhere else in `src/`, so a new version is
 * taught to every reader here.
 */
export function isVersionedPayload<P extends SpecialtyPayload>(
  payload: P,
): payload is Extract<P, VersionedPayload> {
  return "values" in payload;
}

/**
 * Whether the form engine wrote the payload: every versioned payload but Alergologia v2, whose
 * prick test is a widget of its own (spec 04, D7), and Ultrassonografia v2, written by the USG
 * report engine from an exam definition (spec 04, D8).
 */
export function isFormEnginePayload(payload: SpecialtyPayload): payload is FormEnginePayload {
  return (
    isVersionedPayload(payload) &&
    payload.specialty !== "ALERGOLOGIA" &&
    payload.specialty !== "ULTRASSONOGRAFIA"
  );
}

/** Why a payload cannot be signed: a pt-BR message and the 422 code. */
export interface PayloadSignIssue {
  readonly messagePt: string;
  readonly code: ClinicalValidationErrorCode;
}

/**
 * What copy-forward, the observation projection, the text of a form conversion and the signature
 * read from a versioned payload. Every version answers through this one seam: a form-engine version
 * from its definition (spec 04, D5), Alergologia v2 from its prick test widget (spec 04, D7).
 */
export interface VersionedPayloadContent {
  /** The values copy-forward may offer (spec 03, D7); never measurements. */
  readonly copyForwardValues: () => Readonly<Record<string, unknown>>;
  /** The values that become observations when the prontuário is signed. */
  readonly observations: () => readonly ObservationProjection[];
  readonly linesPtBr: () => string[];
  /** What prevents signing beyond the schema (a draft may be incomplete), or `null`. */
  readonly signIssue: () => PayloadSignIssue | null;
}

/** The `text` fields marked `copyForward` of a form-engine payload. */
function formCopyForwardValues(
  definition: FormDefinition,
  values: FormValues,
): Record<string, unknown> {
  return Object.fromEntries(
    definition.sections
      .flatMap((section) => section.fields)
      .flatMap((field) =>
        field.kind === "text" && field.copyForward && values[field.id] !== undefined
          ? [[field.id, values[field.id]]]
          : [],
      ),
  );
}

function formEngineContent(
  definition: FormDefinition,
  values: FormValues,
): VersionedPayloadContent {
  return {
    copyForwardValues: () => formCopyForwardValues(definition, values),
    observations: () => formObservations(definition, values),
    linesPtBr: () => formValuesLinesPtBr(definition, values),
    signIssue: () => null,
  };
}

/** Alergologia v2: its sections copy forward, each measured wheal projects, the controls gate the signature. */
function alergologiaV2Content(values: AlergologiaV2Payload["values"]): VersionedPayloadContent {
  return {
    copyForwardValues: () => ({ triggers: values.triggers }),
    observations: () => prickTestObservations(values.prickTest),
    linesPtBr: () => allergyV2LinesPtBr(values),
    signIssue: () => {
      const messagePt = prickTestSignIssue(values.prickTest);
      return messagePt === null ? null : { messagePt, code: "PRICK_TEST_CONTROLS_REQUIRED" };
    },
  };
}

/**
 * Ultrassonografia v2: only the equipment copies forward (the report is chosen per exam), each typed
 * measurement projects with the qualifier its definition gives it.
 */
function ultrasoundV2Content(values: UltrassonografiaV2Payload["values"]): VersionedPayloadContent {
  return {
    copyForwardValues: () => ({ equipment: values.equipment }),
    observations: () => {
      const exam = ultrasoundExamDefinition(values.examTemplateKey, values.examTemplateVersion);
      if (exam === undefined) {
        throw new Error(
          `Unknown ultrasound exam definition ${values.examTemplateKey} v${String(values.examTemplateVersion)}`,
        );
      }
      return reportObservations(exam, values);
    },
    linesPtBr: () => ultrasoundReportLinesPtBr(values),
    signIssue: () => null,
  };
}

export function versionedPayloadContent(payload: VersionedPayload): VersionedPayloadContent {
  if (payload.specialty === "ALERGOLOGIA") {
    return alergologiaV2Content(payload.values);
  }
  if (payload.specialty === "ULTRASSONOGRAFIA") {
    return ultrasoundV2Content(payload.values);
  }
  const definition = formDefinitionFor(payload.specialty, payload.schemaVersion);
  if (definition === null) {
    throw new Error(`No form definition for ${payload.specialty} v${payload.schemaVersion}`);
  }
  return formEngineContent(definition, payload.values);
}
