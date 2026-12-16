import type { ChecklistField, FormDefinition, FormSection } from "../form-definition";
import { PEDIATRICS_V1 } from "./pediatrics-v1";

/**
 * Pediatria v2 (T-PED-3, audit of 2026-12-16, Anexo C). Published: never edit it; a change is a
 * new version. Pediatria v1 stays to read and export what was signed with it.
 *
 * Every section is v1's but the developmental milestones, which follow the Caderneta da Criança,
 * Ministério da Saúde, 6ª edição (2024), "Marcos do Desenvolvimento", printed pages 81 to 85
 * (https://bvsms.saude.gov.br/bvs/publicacoes/caderneta_crianca_menino_6ed.pdf): sixteen age bands
 * of four milestones each, the bands read off the coloured columns of each page. As the Caderneta
 * asks (p. 79), a child who has not reached a milestone of their band is checked against the
 * previous band, so each band stays on screen through the following one. Age is chronological; the
 * Caderneta corrects it for prematurity (p. 79), which the doctor does by reading the earlier band.
 *
 * Pending clinical validation (Dra. Adalfa), as v1.
 */

/** A band of the Caderneta: `[fromMonths, toMonths)`, its printed page and its four milestones. */
interface MilestoneBand {
  readonly fromMonths: number;
  readonly toMonths: number;
  readonly page: number;
  readonly items: readonly (readonly [string, string])[];
}

const MILESTONE_BANDS: readonly MilestoneBand[] = [
  {
    fromMonths: 0,
    toMonths: 1,
    page: 81,
    items: [
      ["flexedPosture", "Postura: pernas e braços fletidos, cabeça lateralizada"],
      ["faceGaze", "Observa um rosto"],
      ["reactsToSound", "Reage ao som"],
      ["liftsHead", "Eleva a cabeça"],
    ],
  },
  {
    fromMonths: 1,
    toMonths: 2,
    page: 81,
    items: [
      ["smilesWhenStimulated", "Sorri quando estimulada"],
      ["opensHands", "Abre as mãos"],
      ["makesSounds", "Emite sons"],
      ["movesLimbs", "Movimenta os membros"],
    ],
  },
  {
    fromMonths: 2,
    toMonths: 4,
    page: 81,
    items: [
      ["socialContact", "Responde ativamente ao contato social"],
      ["holdsObjects", "Segura objetos"],
      ["laughsAloud", "Emite sons, ri alto"],
      ["proneHeadUp", "Levanta a cabeça e apoia-se nos antebraços, de bruços"],
    ],
  },
  {
    fromMonths: 4,
    toMonths: 6,
    page: 81,
    items: [
      ["reachesForObjects", "Busca ativa de objetos"],
      ["objectsToMouth", "Leva objetos à boca"],
      ["locatesSound", "Localiza o som"],
      ["rollsOver", "Muda de posição (rola)"],
    ],
  },
  {
    fromMonths: 6,
    toMonths: 9,
    page: 82,
    items: [
      ["peekaboo", "Brinca de esconde-achou"],
      ["transfersObjects", "Transfere objetos de uma mão para outra"],
      ["babblesSyllables", "Duplica sílabas"],
      ["sitsUnsupported", "Senta-se sem apoio"],
    ],
  },
  {
    fromMonths: 9,
    toMonths: 12,
    page: 82,
    items: [
      ["imitatesGestures", "Imita gestos"],
      ["pincerGrasp", "Faz pinça"],
      ["jargon", "Produz “jargão”"],
      ["walksWithSupport", "Anda com apoio"],
    ],
  },
  {
    fromMonths: 12,
    toMonths: 15,
    page: 82,
    items: [
      ["showsWhatWants", "Mostra o que quer"],
      ["blocksInCup", "Coloca blocos na caneca"],
      ["saysOneWord", "Diz uma palavra"],
      ["walksUnsupported", "Anda sem apoio"],
    ],
  },
  {
    fromMonths: 15,
    toMonths: 18,
    page: 82,
    items: [
      ["usesSpoon", "Usa colher ou garfo"],
      ["tower2Cubes", "Constrói torre de 2 cubos"],
      ["saysThreeWords", "Fala 3 palavras"],
      ["walksBackwards", "Anda para trás"],
    ],
  },
  {
    fromMonths: 18,
    toMonths: 24,
    page: 83,
    items: [
      ["undresses", "Tira roupa"],
      ["tower3Cubes", "Constrói torre de 3 cubos"],
      ["pointsTwoPictures", "Aponta 2 figuras"],
      ["kicksBall", "Chuta bola"],
    ],
  },
  {
    fromMonths: 24,
    toMonths: 30,
    page: 83,
    items: [
      ["dressesWithSupervision", "Veste-se com supervisão"],
      ["tower6Cubes", "Constrói torre de 6 cubos"],
      ["twoWordSentences", "Frases com 2 palavras"],
      ["jumpsBothFeet", "Pula com ambos os pés"],
    ],
  },
  {
    fromMonths: 30,
    toMonths: 36,
    page: 83,
    items: [
      ["playsWithOthers", "Brinca com outras crianças"],
      ["imitatesLine", "Imita o desenho de uma linha"],
      ["recognizesTwoActions", "Reconhece 2 ações"],
      ["throwsBall", "Arremessa bola"],
    ],
  },
  {
    fromMonths: 36,
    toMonths: 42,
    page: 83,
    items: [
      ["putsOnShirt", "Veste uma camiseta"],
      ["thumbUp", "Move o polegar com a mão fechada"],
      ["twoAdjectives", "Compreende 2 adjetivos"],
      ["balancesOneSecond", "Equilibra-se em cada pé 1 segundo"],
    ],
  },
  {
    fromMonths: 42,
    toMonths: 48,
    page: 84,
    items: [
      ["matchesColors", "Emparelha cores"],
      ["copiesCircles", "Copia círculos"],
      ["clearSpeech", "Fala clara e compreensível"],
      ["hopsOneFoot", "Pula em um pé só"],
    ],
  },
  {
    fromMonths: 48,
    toMonths: 54,
    page: 84,
    items: [
      ["dressesAlone", "Veste-se sem ajuda"],
      ["copiesCross", "Copia cruz"],
      ["fourPrepositions", "Compreende 4 preposições"],
      ["balancesThreeSeconds", "Equilibra-se em cada pé 3 segundos"],
    ],
  },
  {
    fromMonths: 54,
    toMonths: 60,
    page: 84,
    items: [
      ["brushesTeeth", "Escova dentes sem ajuda"],
      ["longerLine", "Aponta a linha mais comprida"],
      ["definesFiveWords", "Define 5 palavras"],
      ["balancesFiveSeconds", "Equilibra-se em um pé 5 segundos"],
    ],
  },
  {
    fromMonths: 60,
    toMonths: 66,
    page: 85,
    items: [
      ["pretendPlay", "Brinca de fazer de conta com outras crianças"],
      ["drawsPersonSixParts", "Desenha pessoa com 6 partes"],
      ["analogies", "Faz analogia"],
      ["heelToeWalk", "Marcha ponta-calcanhar"],
    ],
  },
  {
    fromMonths: 66,
    toMonths: 72,
    page: 85,
    items: [
      ["followsGameRules", "Aceita e segue regras nos jogos de mesa"],
      ["copiesSquare", "Copia um quadrado"],
      ["definesSevenWords", "Define 7 palavras"],
      ["balancesSevenSeconds", "Equilibra-se em cada pé por 7 segundos"],
    ],
  },
];

/** First day of age at `months` completed months. */
function monthStartDay(months: number): number {
  return Math.floor((months * 365.25) / 12);
}

/** Last day of the milestones section: the sixth birthday, where the Caderneta's bands end. */
const LAST_MILESTONE_DAY = monthStartDay(72);

/** "Até 1 mês", "1 a 2 meses", ..., "66 a 72 meses": the Caderneta counts the bands in months. */
function bandLabel(band: MilestoneBand): string {
  const months =
    band.fromMonths === 0 ? "Até 1 mês" : `${band.fromMonths} a ${band.toMonths} meses`;
  return `${months} (p. ${band.page})`;
}

/**
 * The checklist of a band, shown from its first day through the last day of the following band
 * (the "faixa anterior" of p. 79). The last band ends with the section.
 */
function bandField(band: MilestoneBand, next: MilestoneBand | undefined): ChecklistField {
  const lastDay = next === undefined ? LAST_MILESTONE_DAY : monthStartDay(next.toMonths) - 1;
  return {
    kind: "checklist",
    id: `milestones${band.fromMonths}to${band.toMonths}m`,
    labelPt: bandLabel(band),
    visibility: { minAgeDays: monthStartDay(band.fromMonths), maxAgeDays: lastDay },
    items: band.items.map(([id, labelPt]) => ({ id, labelPt })),
  };
}

const DEVELOPMENT_V2: FormSection = {
  id: "development",
  titlePt: "Marcos do desenvolvimento (Caderneta da Criança, 6ª ed., p. 81–85)",
  visibility: { maxAgeDays: LAST_MILESTONE_DAY },
  fields: [
    ...MILESTONE_BANDS.map((band, index) => bandField(band, MILESTONE_BANDS[index + 1])),
    {
      kind: "text",
      id: "developmentNotes",
      labelPt: "Observações sobre o desenvolvimento",
      maxLength: 2000,
      copyForward: false,
      multiline: true,
    },
  ],
};

export const PEDIATRICS_V2 = {
  key: "PEDIATRIA",
  version: 2,
  sections: PEDIATRICS_V1.sections.map((section) =>
    section.id === "development" ? DEVELOPMENT_V2 : section,
  ),
} as const satisfies FormDefinition<"PEDIATRIA", 2>;
