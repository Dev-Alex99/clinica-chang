import type { UltrasoundExamDefinition } from "../exam-definition";
import {
  CHORIONICITY_CLASSIFICATION,
  FETUS_GROUP,
  HADLOCK_CITATIONS,
  LMP_CITATION,
  LMP_DATE_FIELDS,
  PRESENTATION_CLASSIFICATION,
  fetalMeasurement,
} from "./obstetric-measurements";

/**
 * Ultrassonografia Morfológica Fetal, v1 (ticket 17): the fetal biometry of the 2nd/3rd trimester
 * exam (Hadlock GA and weight) plus the anatomical checklist, one region per system, each with
 * its normal phrase and frequent findings.
 * Pending clinical validation (Dra. Adalfa): the checklist, phrases and ranges.
 */

function system(
  id: string,
  labelPt: string,
  normalPhrasePt: string,
  alternativePhrasesPt: string[],
) {
  return { id, labelPt, normalPhrasePt, alternativePhrasesPt };
}

export const OBSTETRIC_MORPHOLOGY_V1: UltrasoundExamDefinition = {
  key: "obstetric_morphology",
  version: 1,
  namePt: "Ultrassonografia Obstétrica Morfológica",
  applicableSex: "FEMALE",
  clinicalValidation: "PENDING",
  normalImpressionPt:
    "Gestação tópica única, feto vivo, com biometria compatível com a idade gestacional. Morfologia fetal sem alterações detectáveis ao método no momento do exame.",
  regions: [
    system(
      "fetus",
      "Feto / Biometria",
      "Feto único, situação longitudinal, apresentação cefálica. Batimentos cardíacos fetais presentes e rítmicos. Movimentos fetais presentes.",
      ["Apresentação pélvica.", "Situação transversa, apresentação córmica.", "Gestação gemelar."],
    ),
    system(
      "cns",
      "Crânio e sistema nervoso central",
      "Calota craniana íntegra, de formato habitual. Linha média centrada, cavum do septo pelúcido presente, ventrículos laterais de dimensões normais, cerebelo e cisterna magna de aspecto habitual.",
      [
        "Ventriculomegalia.",
        "Cisterna magna aumentada.",
        "Cavum do septo pelúcido não caracterizado.",
        "Cisto de plexo coroide.",
      ],
    ),
    system(
      "face",
      "Face",
      "Perfil facial habitual. Órbitas presentes e simétricas. Lábio superior íntegro. Osso nasal presente.",
      ["Descontinuidade do lábio superior.", "Osso nasal hipoplásico.", "Micrognatia."],
    ),
    system("neck", "Pescoço", "Pescoço sem massas. Prega nucal de espessura normal.", [
      "Prega nucal espessada.",
      "Higroma cístico.",
    ]),
    system(
      "spine",
      "Coluna vertebral",
      "Coluna vertebral íntegra nos cortes longitudinal e transversal, com pele íntegra sobre ela.",
      ["Defeito de fechamento do tubo neural."],
    ),
    system(
      "thorax",
      "Tórax e pulmões",
      "Tórax de formato habitual. Pulmões de ecotextura homogênea. Diafragma íntegro.",
      ["Derrame pleural.", "Lesão pulmonar ecogênica.", "Hérnia diafragmática."],
    ),
    system(
      "heart",
      "Coração",
      "Situs solitus. Coração ocupando um terço do tórax, eixo à esquerda. Quatro câmaras simétricas, vias de saída cruzadas e corte dos três vasos de aspecto habitual. Ritmo regular.",
      [
        "Foco ecogênico intracardíaco.",
        "Assimetria das câmaras cardíacas.",
        "Arritmia cardíaca.",
        "Derrame pericárdico.",
      ],
    ),
    system(
      "abdomen",
      "Abdome",
      "Parede abdominal íntegra, com inserção habitual do cordão umbilical. Estômago tópico e com conteúdo líquido. Alças intestinais de aspecto habitual.",
      ["Intestino hiperecogênico.", "Estômago não caracterizado.", "Onfalocele.", "Gastrosquise."],
    ),
    system(
      "urinary",
      "Sistema urinário",
      "Rins tópicos, de dimensões e ecotextura normais, sem dilatação pielocalicial. Bexiga visível, com conteúdo líquido.",
      [
        "Dilatação da pelve renal.",
        "Rim não caracterizado em sua loja.",
        "Bexiga não caracterizada.",
      ],
    ),
    system(
      "limbs",
      "Membros",
      "Quatro membros presentes, com segmentos proximais, médios e distais. Mãos e pés de aspecto habitual.",
      ["Pé torto.", "Ossos longos curtos.", "Mão em posição anômala."],
    ),
    system(
      "placenta_cord",
      "Placenta e cordão umbilical",
      "Placenta de inserção corporal, ecotextura homogênea, distante do orifício interno do colo. Cordão umbilical com três vasos.",
      ["Placenta de inserção baixa.", "Placenta prévia.", "Artéria umbilical única."],
    ),
    system("amniotic_fluid", "Líquido amniótico", "Volume normal para a idade gestacional.", [
      "Volume reduzido para a idade gestacional (oligoâmnio).",
      "Volume aumentado para a idade gestacional (polidrâmnio).",
    ]),
  ],
  groups: [FETUS_GROUP],
  measurements: [
    fetalMeasurement("bpd", "fetus"),
    fetalMeasurement("hc", "fetus"),
    fetalMeasurement("ac", "fetus"),
    fetalMeasurement("fl", "fetus"),
    fetalMeasurement("humerus", "limbs"),
    fetalMeasurement("fhr", "heart"),
    fetalMeasurement("lateral_ventricle", "cns"),
    fetalMeasurement("cerebellum", "cns"),
    fetalMeasurement("cisterna_magna", "cns"),
    fetalMeasurement("nuchal_fold", "neck"),
    fetalMeasurement("dvp", "amniotic_fluid"),
  ],
  formulas: [],
  dateFields: LMP_DATE_FIELDS,
  calculators: [LMP_CITATION, ...HADLOCK_CITATIONS],
  classifications: [PRESENTATION_CLASSIFICATION, CHORIONICITY_CLASSIFICATION],
};
