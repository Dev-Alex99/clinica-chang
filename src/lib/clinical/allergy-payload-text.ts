import type { AlergologiaV1Payload, AlergologiaV2Payload } from "./clinical-schemas";
import { hasNumber, hasText, isoDatePtBr, labelled, NUMBER_PT_BR } from "./payload-text-format";
import {
  measuredPrickResults,
  prickControlWarningsPt,
  prickResultInterpretation,
} from "./prick-test";
import type { PrickInterpretation, PrickTest } from "./prick-test";
import { PRICK_TEST_PANELS } from "./prick-test-panels";

/** The filled fields of an Alergologia payload (v1 or v2) as readable pt-BR lines. */

/** The v1 fields that v2 replaced with immunotherapy courses and the anaphylaxis plan document. */
type AllergyV1PlanFields = Pick<
  AlergologiaV1Payload,
  "immunotherapyProtocol" | "anaphylaxisActionPlan"
>;

const PRICK_INTERPRETATION_PT: Readonly<Record<PrickInterpretation, string>> = {
  POSITIVE: "positivo",
  NEGATIVE: "negativo",
  EQUIVOCAL: "duvidoso",
  NOT_INTERPRETABLE: "não interpretável",
};

function prickTestLines(prickTest: PrickTest | null): string[] {
  const measured = measuredPrickResults(prickTest);
  if (prickTest === null || measured.length === 0) {
    return [];
  }
  const control = (value: number | null): string =>
    value === null ? "?" : `${NUMBER_PT_BR.format(value)} mm`;
  return [
    `Prick test (${PRICK_TEST_PANELS[prickTest.panelKey].labelPt}) — controle positivo ${control(prickTest.positiveControlMm)}, controle negativo ${control(prickTest.negativeControlMm)}`,
    ...prickControlWarningsPt(prickTest).map((warning) => `Prick test — ${warning}`),
    ...measured.map((result) => {
      const interpretation = prickResultInterpretation(result, prickTest);
      return [
        `Prick test — ${result.allergen}: pápula ${control(result.whealMm)}`,
        ...(result.erythemaMm === null ? [] : [`eritema ${control(result.erythemaMm)}`]),
        ...(interpretation === null ? [] : [PRICK_INTERPRETATION_PT[interpretation]]),
      ].join(", ");
    }),
  ];
}

function allergyV1PlanLines(fields: AllergyV1PlanFields): string[] {
  const protocol = fields.immunotherapyProtocol;
  const protocolParts =
    protocol === null || protocol === undefined
      ? []
      : [
          `vacina ${protocol.vaccineName}`,
          `dose ${protocol.dose}`,
          ...(hasText(protocol.batch) ? [`lote ${protocol.batch}`] : []),
          ...(hasText(protocol.nextDoseDate)
            ? [`próxima dose ${isoDatePtBr(protocol.nextDoseDate)}`]
            : []),
          ...(hasNumber(protocol.observationMinutes)
            ? [`observação ${protocol.observationMinutes} min`]
            : []),
        ];
  return [
    ...(protocolParts.length > 0 ? [`Imunoterapia: ${protocolParts.join(", ")}`] : []),
    ...labelled("Plano de ação para anafilaxia", fields.anaphylaxisActionPlan),
  ];
}

function triggerLines(triggers: readonly string[]): string[] {
  return triggers.length > 0 ? [`Desencadeantes: ${triggers.join(", ")}`] : [];
}

/** Alergologia v1, with its simple prick grid. */
export function allergyV1LinesPtBr(payload: AlergologiaV1Payload): string[] {
  return [
    ...triggerLines(payload.triggers),
    ...payload.prickTestResults.map(
      (result) =>
        `Prick test — ${result.allergen}: pápula ${NUMBER_PT_BR.format(result.whealMm)} mm, ${result.positive ? "positivo" : "negativo"}`,
    ),
    ...allergyV1PlanLines(payload),
  ];
}

/** Alergologia v2, with prick test 2.0 (panel, controls, interpretation). */
export function allergyV2LinesPtBr(values: AlergologiaV2Payload["values"]): string[] {
  return [...triggerLines(values.triggers), ...prickTestLines(values.prickTest)];
}
