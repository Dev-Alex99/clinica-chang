import type { UltrasoundMeasurement } from "../exam-definition";
import { ELLIPSOID_FACTOR } from "../formula";
import type { FormulaExpression } from "../formula";

/**
 * The measurements the general exams of the catalogue share (ticket 15: abdomen, urinary tract,
 * pelvis, prostate, scrotum, soft tissues, neck). An observation code is declared once here, so
 * every definition that measures it agrees on its unit, decimals and plausible range: the
 * catalogue refuses two declarations of one code that differ.
 *
 * Plausible ranges are input guards (typos), not reference ranges. Pending clinical validation
 * (Dra. Adalfa): ranges, units and the ellipsoid factor.
 */

export type Side = "right" | "left";

const SIDE_MASCULINE_PT: Record<Side, string> = { right: "direito", left: "esquerdo" };

/** "direito" / "esquerdo", for a masculine noun (rim, ovário, testículo, lado). */
export function sideMasculinePt(side: Side): string {
  return SIDE_MASCULINE_PT[side];
}

/** What one observation code fixes for every definition that declares it. */
interface CodeSpec {
  readonly observationCode: string;
  readonly codeDisplayPt: string;
  readonly ucum: string;
  readonly decimals: number;
  readonly minPlausible: number;
  readonly maxPlausible: number;
}

interface Placement {
  readonly id: string;
  readonly labelPt: string;
  readonly qualifierPt: string | null;
  readonly regionId: string | null;
  readonly groupId: string | null;
}

function measurement(spec: CodeSpec, placement: Placement): UltrasoundMeasurement {
  return { ...placement, ...spec };
}

function single(spec: CodeSpec, id: string, regionId: string): UltrasoundMeasurement {
  return measurement(spec, {
    id,
    labelPt: spec.codeDisplayPt,
    qualifierPt: null,
    regionId,
    groupId: null,
  });
}

const SPLEEN_LENGTH: CodeSpec = {
  observationCode: "USG_SPLEEN_LENGTH",
  codeDisplayPt: "Baço — diâmetro longitudinal",
  ucum: "cm",
  decimals: 1,
  minPlausible: 2,
  maxPlausible: 30,
};

const KIDNEY_LENGTH: CodeSpec = {
  observationCode: "USG_KIDNEY_LENGTH",
  codeDisplayPt: "Rim — comprimento",
  ucum: "cm",
  decimals: 1,
  minPlausible: 2,
  maxPlausible: 20,
};

const KIDNEY_PARENCHYMA: CodeSpec = {
  observationCode: "USG_KIDNEY_PARENCHYMA_THICKNESS",
  codeDisplayPt: "Rim — espessura do parênquima",
  ucum: "cm",
  decimals: 1,
  minPlausible: 0.2,
  maxPlausible: 5,
};

export const liverLength = (regionId: string) =>
  single(
    {
      observationCode: "USG_LIVER_LENGTH",
      codeDisplayPt: "Fígado — diâmetro longitudinal (lobo direito)",
      ucum: "cm",
      decimals: 1,
      minPlausible: 5,
      maxPlausible: 35,
    },
    "liver_length",
    regionId,
  );

export const portalVeinDiameter = (regionId: string) =>
  single(
    {
      observationCode: "USG_PORTAL_VEIN_DIAMETER",
      codeDisplayPt: "Veia porta — calibre",
      ucum: "mm",
      decimals: 1,
      minPlausible: 2,
      maxPlausible: 40,
    },
    "portal_vein_diameter",
    regionId,
  );

export const gallbladderWallThickness = (regionId: string) =>
  single(
    {
      observationCode: "USG_GALLBLADDER_WALL_THICKNESS",
      codeDisplayPt: "Vesícula biliar — espessura da parede",
      ucum: "mm",
      decimals: 1,
      minPlausible: 0.5,
      maxPlausible: 30,
    },
    "gallbladder_wall_thickness",
    regionId,
  );

export const commonBileDuctDiameter = (regionId: string) =>
  single(
    {
      observationCode: "USG_COMMON_BILE_DUCT_DIAMETER",
      codeDisplayPt: "Colédoco — calibre",
      ucum: "mm",
      decimals: 1,
      minPlausible: 0.5,
      maxPlausible: 40,
    },
    "common_bile_duct_diameter",
    regionId,
  );

export const spleenLength = (regionId: string) => single(SPLEEN_LENGTH, "spleen_length", regionId);

export const abdominalAortaDiameter = (regionId: string) =>
  single(
    {
      observationCode: "USG_ABDOMINAL_AORTA_DIAMETER",
      codeDisplayPt: "Aorta abdominal — calibre",
      ucum: "cm",
      decimals: 1,
      minPlausible: 0.5,
      maxPlausible: 12,
    },
    "aorta_diameter",
    regionId,
  );

export const endometriumThickness = (regionId: string) =>
  single(
    {
      observationCode: "USG_ENDOMETRIUM_THICKNESS",
      codeDisplayPt: "Endométrio — espessura",
      ucum: "mm",
      decimals: 1,
      minPlausible: 0.5,
      maxPlausible: 40,
    },
    "endometrium_thickness",
    regionId,
  );

export const bladderWallThickness = (regionId: string) =>
  single(
    {
      observationCode: "USG_BLADDER_WALL_THICKNESS",
      codeDisplayPt: "Bexiga — espessura da parede",
      ucum: "mm",
      decimals: 1,
      minPlausible: 0.5,
      maxPlausible: 30,
    },
    "bladder_wall_thickness",
    regionId,
  );

/** Length and parenchymal thickness of one kidney, qualified "Rim direito" / "Rim esquerdo". */
export function kidneyMeasurements(side: Side, regionId: string): UltrasoundMeasurement[] {
  const qualifierPt = `Rim ${sideMasculinePt(side)}`;
  return [
    measurement(KIDNEY_LENGTH, {
      id: `${side}_kidney_length`,
      labelPt: `${qualifierPt} — comprimento`,
      qualifierPt,
      regionId,
      groupId: null,
    }),
    measurement(KIDNEY_PARENCHYMA, {
      id: `${side}_kidney_parenchyma`,
      labelPt: `${qualifierPt} — espessura do parênquima`,
      qualifierPt,
      regionId,
      groupId: null,
    }),
  ];
}

/** Diameter of the pampiniform plexus veins of one side (varicocele screening). */
export function pampiniformVeinDiameter(side: Side, regionId: string): UltrasoundMeasurement {
  const qualifierPt = `Lado ${sideMasculinePt(side)}`;
  return measurement(
    {
      observationCode: "USG_PAMPINIFORM_VEIN_DIAMETER",
      codeDisplayPt: "Plexo pampiniforme — maior calibre venoso",
      ucum: "mm",
      decimals: 1,
      minPlausible: 0.5,
      maxPlausible: 15,
    },
    {
      id: `${side}_pampiniform_vein_diameter`,
      labelPt: `Plexo pampiniforme ${sideMasculinePt(side)} — maior calibre venoso`,
      qualifierPt,
      regionId,
      groupId: null,
    },
  );
}

/** An organ measured in three orthogonal dimensions, whose volume is the ellipsoid formula. */
interface Ellipsoid {
  readonly codeStem: string;
  readonly displayPt: string;
  readonly minPlausible: number;
  readonly maxPlausible: number;
}

export const UTERUS: Ellipsoid = {
  codeStem: "USG_UTERUS",
  displayPt: "Útero",
  minPlausible: 1,
  maxPlausible: 30,
};
export const OVARY: Ellipsoid = {
  codeStem: "USG_OVARY",
  displayPt: "Ovário",
  minPlausible: 0.3,
  maxPlausible: 15,
};
export const PROSTATE: Ellipsoid = {
  codeStem: "USG_PROSTATE",
  displayPt: "Próstata",
  minPlausible: 1,
  maxPlausible: 15,
};
export const TESTIS: Ellipsoid = {
  codeStem: "USG_TESTIS",
  displayPt: "Testículo",
  minPlausible: 0.3,
  maxPlausible: 10,
};
export const BLADDER: Ellipsoid = {
  codeStem: "USG_BLADDER",
  displayPt: "Bexiga",
  minPlausible: 0.5,
  maxPlausible: 25,
};
export const SOFT_TISSUE_LESION: Ellipsoid = {
  codeStem: "USG_SOFT_TISSUE_LESION",
  displayPt: "Lesão de partes moles",
  minPlausible: 0.1,
  maxPlausible: 40,
};

const DIMENSIONS = [
  { id: "length", code: "LENGTH", labelPt: "comprimento", ownLabelPt: "Comprimento" },
  { id: "width", code: "WIDTH", labelPt: "largura", ownLabelPt: "Largura" },
  { id: "depth", code: "DEPTH", labelPt: "espessura", ownLabelPt: "Espessura" },
] as const;

/**
 * The three dimensions (cm) of `organ`, with ids `${idPrefix}_length|_width|_depth`. `labelPt`
 * names what is measured ("Ovário direito"), or is `null` inside a repeatable group, whose item
 * label ("Lesão 1") already says it; `qualifierPt` is stored with each value.
 */
export function ellipsoidDimensions(
  organ: Ellipsoid,
  placement: {
    idPrefix: string;
    labelPt: string | null;
    qualifierPt: string | null;
    regionId: string | null;
    groupId: string | null;
  },
): UltrasoundMeasurement[] {
  return DIMENSIONS.map((dimension) =>
    measurement(
      {
        observationCode: `${organ.codeStem}_${dimension.code}`,
        codeDisplayPt: `${organ.displayPt} — ${dimension.labelPt}`,
        ucum: "cm",
        decimals: 1,
        minPlausible: organ.minPlausible,
        maxPlausible: organ.maxPlausible,
      },
      {
        id: `${placement.idPrefix}_${dimension.id}`,
        labelPt:
          placement.labelPt === null
            ? dimension.ownLabelPt
            : `${placement.labelPt} — ${dimension.labelPt}`,
        qualifierPt: placement.qualifierPt,
        regionId: placement.regionId,
        groupId: placement.groupId,
      },
    ),
  );
}

/** Volume (mL) of the dimensions `${idPrefix}_length|_width|_depth`: L × W × D × 0.523, to 0.1 mL. */
export function ellipsoidVolume(idPrefix: string): FormulaExpression {
  return {
    op: "round",
    decimals: 1,
    arg: {
      op: "product",
      args: [
        ...DIMENSIONS.map((dimension) => ({
          op: "measurement" as const,
          id: `${idPrefix}_${dimension.id}`,
        })),
        { op: "constant", value: ELLIPSOID_FACTOR },
      ],
    },
  };
}

/** A volume formula (mL) over the dimensions `${idPrefix}_*`. */
export function volumeFormula(
  id: string,
  labelPt: string,
  idPrefix: string,
  groupId: string | null = null,
) {
  return { id, labelPt, ucum: "mL", expression: ellipsoidVolume(idPrefix), groupId };
}
