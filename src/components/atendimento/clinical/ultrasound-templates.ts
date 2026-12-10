import type { UltrassonografiaPayload } from "@/lib/clinical/clinical-schemas";

export interface UltrasoundTemplate {
  readonly label: string;
  readonly examType: string;
  readonly probe: string;
  readonly findingsByRegion: readonly { readonly region: string; readonly description: string }[];
  readonly conclusion: string;
}

export const ULTRASOUND_TEMPLATES: readonly UltrasoundTemplate[] = [
  {
    label: "Abdome Total",
    examType: "Ultrassonografia de Abdome Total",
    probe: "Convexo 3,5 MHz",
    findingsByRegion: [
      {
        region: "Fígado",
        description:
          "Dimensões normais, contornos regulares e ecotextura homogênea, sem lesões focais.",
      },
      {
        region: "Vesícula Biliar",
        description:
          "Normodistendida, paredes finas e regulares, conteúdo anecogênico, sem cálculos.",
      },
      {
        region: "Pâncreas e Baço",
        description: "Morfologia, dimensões e ecotextura preservadas.",
      },
      {
        region: "Rins e Bexiga",
        description:
          "Rins tópicos, dimensões preservadas, sem dilatação pielocalicial ou litíase. Bexiga de paredes regulares.",
      },
    ],
    conclusion: "Exame ultrassonográfico do abdome total dentro dos limites da normalidade.",
  },
  {
    label: "Tireoide",
    examType: "Ultrassonografia da Tireoide",
    probe: "Linear de alta frequência 7,5–12 MHz",
    findingsByRegion: [
      {
        region: "Lobo Direito",
        description: "Dimensões normais, contornos regulares, ecotextura homogênea.",
      },
      {
        region: "Lobo Esquerdo",
        description: "Dimensões normais, contornos regulares, ecotextura homogênea.",
      },
      {
        region: "Istmo e Linfonodos Cervicais",
        description: "Istmo de espessura preservada. Ausência de linfonodomegalias suspeitas.",
      },
    ],
    conclusion: "Glândula tireoide de aspecto ultrassonográfico normal.",
  },
  {
    label: "Obstétrico",
    examType: "Ultrassonografia Obstétrica",
    probe: "Convexo 3,5–5 MHz",
    findingsByRegion: [
      {
        region: "Feto / Biometria",
        description:
          "Feto único, situação longitudinal, apresentação cefálica, batimentos cardíacos fetais presentes e rítmicos.",
      },
      {
        region: "Placenta",
        description: "Inserção tópica, ecotextura homogênea, grau compatível com idade gestacional.",
      },
      {
        region: "Líquido Amniótico",
        description: "Volume normal para a idade gestacional (ILA adequado).",
      },
    ],
    conclusion: "Gestação tópica única, feto vivo com vitalidade e crescimento preservados.",
  },
];

/** Applying a template would overwrite findings or a conclusion the doctor already wrote. */
export function hasWrittenFindings(payload: UltrassonografiaPayload): boolean {
  const hasFinding = payload.findingsByRegion.some(
    (item) => item.region.trim().length > 0 || item.description.trim().length > 0,
  );
  return hasFinding || (payload.conclusion ?? "").trim().length > 0;
}

export function applyUltrasoundTemplate(
  payload: UltrassonografiaPayload,
  template: UltrasoundTemplate,
): UltrassonografiaPayload {
  return {
    ...payload,
    examType: template.examType,
    probe: template.probe,
    findingsByRegion: template.findingsByRegion.map((item) => ({
      region: item.region,
      description: item.description,
    })),
    conclusion: template.conclusion,
  };
}
