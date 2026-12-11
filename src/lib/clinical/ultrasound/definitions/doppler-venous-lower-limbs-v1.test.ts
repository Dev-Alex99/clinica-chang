import { describe, expect, it } from "vitest";
import { ultrasoundExamDefinition } from "../exam-catalog";
import { reportObservations } from "../report-evaluation";
import { newUltrasoundReportValues, ultrasoundReportValuesSchema } from "../report-payload";
import type { UltrasoundReportValues } from "../report-payload";
import { DOPPLER_VENOUS_LOWER_LIMBS_V1 } from "./doppler-venous-lower-limbs-v1";

const DEFINITION = DOPPLER_VENOUS_LOWER_LIMBS_V1;

function reportWith(measurements: Record<string, number>): UltrasoundReportValues {
  return {
    ...newUltrasoundReportValues(DEFINITION),
    measurements: Object.entries(measurements).map(([measurementId, value]) => ({ measurementId, item: null, value })),
  };
}

describe("Doppler venoso de membros inferiores v1", () => {
  it("is in the catalogue, with deep and superficial systems of both sides", () => {
    expect(ultrasoundExamDefinition("doppler_venous_lower_limbs", 1)?.namePt).toBe(
      "Doppler Colorido Venoso de Membros Inferiores",
    );
    expect(DEFINITION.regions.map((region) => region.labelPt)).toEqual([
      "Sistema Venoso Profundo — Membro Inferior Direito",
      "Sistema Venoso Superficial — Membro Inferior Direito",
      "Sistema Venoso Profundo — Membro Inferior Esquerdo",
      "Sistema Venoso Superficial — Membro Inferior Esquerdo",
    ]);
  });

  it("projects the reflux time and diameter of each segment and side as separate observations", () => {
    const values = reportWith({
      right_common_femoral_reflux: 1200,
      left_common_femoral_reflux: 300,
      right_sfj_reflux: 800,
      right_popliteal_reflux: 0,
      left_gsv_thigh_diameter: 6.5,
      right_gsv_thigh_diameter: 4.2,
    });
    expect(ultrasoundReportValuesSchema(DEFINITION).safeParse(values).success).toBe(true);

    expect(reportObservations(DEFINITION, values)).toEqual([
      { code: "USG_VENOUS_REFLUX_TIME", value: 1200, qualifier: "Veia femoral comum direita" },
      { code: "USG_VENOUS_REFLUX_TIME", value: 300, qualifier: "Veia femoral comum esquerda" },
      { code: "USG_VENOUS_REFLUX_TIME", value: 800, qualifier: "Junção safenofemoral direita" },
      { code: "USG_VENOUS_REFLUX_TIME", value: 0, qualifier: "Veia poplítea direita" },
      { code: "USG_VEIN_DIAMETER", value: 6.5, qualifier: "Veia safena magna na coxa esquerda" },
      { code: "USG_VEIN_DIAMETER", value: 4.2, qualifier: "Veia safena magna na coxa direita" },
    ]);
  });

  it("refuses a reflux time outside its plausible range", () => {
    const values = reportWith({ right_common_femoral_reflux: 20_000 });
    expect(ultrasoundReportValuesSchema(DEFINITION).safeParse(values).success).toBe(false);
  });
});
