import { BIRTH_HISTORY_CODES, DELIVERY_TYPE_ANSWERS } from "../../pediatric-observation-codes";
import type { ChecklistField, FormDefinition } from "../form-definition";

/**
 * Pediatria v1 (spec 04, D6; OD1, OD5, OD7). Published: never edit it; a change is a new version.
 *
 * The consultation's weight, length/height and head circumference are typed in the record's
 * "Sinais vitais" (one series with the triage; head circumference only before the second
 * birthday). The form adds the position the length/height was measured in, the birth history
 * (`HISTORY` observations, preloaded at each consultation), the developmental milestones of the
 * Caderneta da Criança by age band, feeding, vaccination and free text. BMI, z-scores,
 * percentiles and the corrected age are computed on screen, never stored.
 *
 * Pending clinical validation (Dra. Adalfa): the milestones of each band, the use of the corrected
 * age and the feeding answers.
 */

/** Last day of the WHO 0–5 standards, where the length/height position still matters. */
const LAST_UNDER_FIVE_DAY = 1856;

function milestones(
  id: string,
  labelPt: string,
  minAgeDays: number,
  maxAgeDays: number,
  items: readonly (readonly [string, string])[],
): ChecklistField {
  return {
    kind: "checklist",
    id,
    labelPt,
    visibility: { minAgeDays, maxAgeDays },
    items: items.map(([itemId, itemLabel]) => ({ id: itemId, labelPt: itemLabel })),
  };
}

export const PEDIATRICS_V1 = {
  key: "PEDIATRIA",
  version: 1,
  sections: [
    {
      id: "anthropometry",
      titlePt: "Antropometria",
      visibility: { maxAgeDays: LAST_UNDER_FIVE_DAY },
      fields: [
        {
          kind: "coded",
          id: "lengthPosition",
          labelPt: "Posição da medida de comprimento/estatura",
          options: [
            { code: "RECUMBENT", labelPt: "Deitado (comprimento)" },
            { code: "STANDING", labelPt: "Em pé (estatura)" },
          ],
        },
      ],
    },
    {
      id: "birth",
      titlePt: "Antecedentes de nascimento",
      fields: [
        {
          kind: "quantity",
          id: "birthWeight",
          labelPt: "Peso ao nascer",
          observationCode: BIRTH_HISTORY_CODES.birthWeight,
        },
        {
          kind: "quantity",
          id: "gestationalAgeWeeks",
          labelPt: "IG ao nascer (semanas)",
          observationCode: BIRTH_HISTORY_CODES.gestationalAgeWeeks,
        },
        {
          kind: "quantity",
          id: "gestationalAgeDays",
          labelPt: "IG ao nascer (dias)",
          observationCode: BIRTH_HISTORY_CODES.gestationalAgeDays,
        },
        {
          kind: "quantity",
          id: "apgar1",
          labelPt: "Apgar 1º minuto",
          observationCode: BIRTH_HISTORY_CODES.apgar1,
        },
        {
          kind: "quantity",
          id: "apgar5",
          labelPt: "Apgar 5º minuto",
          observationCode: BIRTH_HISTORY_CODES.apgar5,
        },
        {
          kind: "coded",
          id: "deliveryType",
          labelPt: "Tipo de parto",
          observationCode: BIRTH_HISTORY_CODES.deliveryType,
          options: DELIVERY_TYPE_ANSWERS,
        },
      ],
    },
    {
      id: "development",
      titlePt: "Marcos do desenvolvimento (Caderneta da Criança)",
      visibility: { maxAgeDays: 2191 },
      fields: [
        milestones("milestones0to2m", "Até 2 meses", 0, 60, [
          ["faceGaze", "Observa um rosto"],
          ["followsWithEyes", "Segue pessoa ou objeto com o olhar"],
          ["reactsToSound", "Reage ao som"],
          ["liftsHead", "Eleva a cabeça"],
        ]),
        milestones("milestones2to4m", "2 a 4 meses", 61, 121, [
          ["socialSmile", "Responde ao contato social (sorriso)"],
          ["holdsObjects", "Segura objetos"],
          ["makesSounds", "Emite sons"],
          ["proneHeadUp", "De bruços, levanta a cabeça apoiando-se nos antebraços"],
        ]),
        milestones("milestones4to6m", "4 a 6 meses", 122, 182, [
          ["reachesForObjects", "Busca ativa de objetos"],
          ["objectsToMouth", "Leva objetos à boca"],
          ["locatesSound", "Localiza o som"],
          ["rollsOver", "Muda de posição ativamente (rola)"],
        ]),
        milestones("milestones6to9m", "6 a 9 meses", 183, 273, [
          ["peekaboo", "Brinca de esconde-achou"],
          ["transfersObjects", "Transfere objetos de uma mão para a outra"],
          ["babblesSyllables", "Duplica sílabas"],
          ["sitsUnsupported", "Senta-se sem apoio"],
        ]),
        milestones("milestones9to12m", "9 a 12 meses", 274, 364, [
          ["imitatesGestures", "Imita gestos"],
          ["pincerGrasp", "Faz pinça"],
          ["jargon", "Produz jargão"],
          ["walksWithSupport", "Anda com apoio"],
        ]),
        milestones("milestones12to18m", "12 a 18 meses", 365, 547, [
          ["showsWhatWants", "Mostra o que quer"],
          ["blocksInCup", "Coloca blocos na caneca"],
          ["saysOneWord", "Diz uma palavra"],
          ["walksUnsupported", "Anda sem apoio"],
        ]),
        milestones("milestones18to24m", "18 a 24 meses", 548, 730, [
          ["usesSpoon", "Usa colher ou garfo"],
          ["tower2Cubes", "Constrói torre de 2 cubos"],
          ["saysThreeWords", "Fala pelo menos 3 palavras"],
          ["walksBackwards", "Anda para trás"],
        ]),
        milestones("milestones2to3y", "2 a 3 anos", 731, 1095, [
          ["undresses", "Tira a roupa"],
          ["tower6Cubes", "Constrói torre de 6 cubos"],
          ["shortSentences", "Fala frases curtas"],
          ["kicksBall", "Chuta a bola"],
        ]),
        milestones("milestones3to4y", "3 a 4 anos", 1096, 1460, [
          ["dressesWithSupervision", "Veste-se com supervisão"],
          ["tower8Cubes", "Constrói torre de 8 cubos"],
          ["recognizesTwoActions", "Reconhece duas ações"],
          ["throwsBall", "Arremessa bola"],
        ]),
        milestones("milestones4to6y", "4 a 6 anos", 1461, 2191, [
          ["playsWithOthers", "Brinca com outras crianças"],
          ["copiesCircle", "Copia um círculo"],
          ["namesColors", "Reconhece cores"],
          ["hopsOneFoot", "Pula com um pé só"],
        ]),
        {
          kind: "text",
          id: "developmentNotes",
          labelPt: "Observações sobre o desenvolvimento",
          maxLength: 2000,
          copyForward: false,
          multiline: true,
        },
      ],
    },
    {
      id: "feeding",
      titlePt: "Alimentação",
      fields: [
        {
          kind: "coded",
          id: "feeding",
          labelPt: "Alimentação atual",
          options: [
            { code: "EXCLUSIVE_BREASTFEEDING", labelPt: "Aleitamento materno exclusivo" },
            { code: "MIXED_BREASTFEEDING", labelPt: "Aleitamento materno e fórmula" },
            { code: "FORMULA", labelPt: "Fórmula infantil" },
            {
              code: "COMPLEMENTARY_WITH_BREASTFEEDING",
              labelPt: "Alimentação complementar com aleitamento materno",
            },
            {
              code: "COMPLEMENTARY_WITHOUT_BREASTFEEDING",
              labelPt: "Alimentação complementar sem aleitamento materno",
            },
            { code: "FAMILY_DIET", labelPt: "Alimentação da família" },
          ],
        },
        {
          kind: "text",
          id: "feedingNotes",
          labelPt: "Observações sobre a alimentação",
          maxLength: 2000,
          copyForward: false,
          multiline: true,
        },
      ],
    },
    {
      id: "vaccination",
      titlePt: "Vacinação",
      fields: [
        {
          kind: "coded",
          id: "vaccinationUpToDate",
          labelPt: "Vacinação em dia",
          options: [
            { code: "YES", labelPt: "Sim" },
            { code: "NO", labelPt: "Não" },
            { code: "UNKNOWN", labelPt: "Não sabe" },
          ],
        },
        {
          kind: "text",
          id: "vaccinationNotes",
          labelPt: "Observações sobre a vacinação",
          maxLength: 2000,
          copyForward: false,
          placeholderPt: "Vacinas em atraso, reações, caderneta não apresentada...",
        },
      ],
    },
    {
      id: "exam",
      titlePt: "Exame físico e orientações",
      fields: [
        {
          kind: "text",
          id: "physicalExam",
          labelPt: "Exame Físico Detalhado",
          maxLength: 10000,
          copyForward: true,
          multiline: true,
          placeholderPt:
            "Estado geral, pele, fontanelas, ACV, AR, abdome, genitália, quadril, neurológico...",
        },
        {
          kind: "text",
          id: "guidance",
          labelPt: "Orientações",
          maxLength: 5000,
          copyForward: false,
          multiline: true,
        },
      ],
    },
  ],
} as const satisfies FormDefinition<"PEDIATRIA", 1>;
