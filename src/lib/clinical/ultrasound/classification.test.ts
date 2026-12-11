import { describe, expect, it } from "vitest";
import { testUltrasoundDefinition } from "@/test/fixtures/ultrasound-test-definition";
import { proposeCategory } from "./classification";
import type { PointsClassification } from "./classification";

const [score] = testUltrasoundDefinition("C1A55").classifications.filter(
  (classification) => classification.kind === "points",
);
if (score?.kind !== "points") throw new Error("fixture has a points classification");

describe("points classification: proposed category from the answers", () => {
  it.each([
    ["cystic, no foci", { composition: ["CYSTIC"], foci: ["NONE"] }, 0, "L1"],
    ["solid, no foci", { composition: ["SOLID"], foci: ["NONE"] }, 2, "L2"],
    ["cystic with macrocalcifications", { composition: ["CYSTIC"], foci: ["MACRO"] }, 1, "L1"],
    ["solid with punctate foci", { composition: ["SOLID"], foci: ["PUNCTATE"] }, 5, "L3"],
    [
      "solid with both kinds of foci (points add up)",
      { composition: ["SOLID"], foci: ["MACRO", "PUNCTATE"] },
      6,
      "L3",
    ],
  ])("%s → %i points, %s", (_name, answers, points, category) => {
    expect(proposeCategory(score, answers)).toMatchObject({
      status: "OK",
      points,
      category: { code: category },
    });
  });

  it("proposes nothing while a single-choice descriptor is unanswered", () => {
    expect(proposeCategory(score, { foci: ["MACRO"] })).toEqual({
      status: "INCOMPLETE",
      missingDescriptorIds: ["composition"],
    });
  });

  it("proposes nothing while a multiple-choice descriptor is unanswered: its 'none' must be chosen (review N21)", () => {
    expect(proposeCategory(score, { composition: ["SOLID"] })).toEqual({
      status: "INCOMPLETE",
      missingDescriptorIds: ["foci"],
    });
  });

  describe("an option that ends the scoring (ACR TI-RADS spongiform)", () => {
    const withCutoff: PointsClassification = {
      ...score,
      descriptors: [
        {
          id: "composition",
          labelPt: "Composição",
          multiple: false,
          options: [
            { code: "SOLID", labelPt: "Sólida", points: 2 },
            { code: "SPONGY", labelPt: "Espongiforme", points: 1, endsScoring: true },
          ],
        },
        {
          id: "margin",
          labelPt: "Margem",
          multiple: false,
          options: [{ code: "IRREGULAR", labelPt: "Irregular", points: 2 }],
        },
        {
          id: "foci",
          labelPt: "Focos",
          multiple: true,
          options: [{ code: "PUNCTATE", labelPt: "Puntiformes", points: 3 }],
        },
      ],
    };

    it.each([
      ["alone, the other descriptors unanswered", { composition: ["SPONGY"] }, 1, "L1"],
      [
        "with points elsewhere, which are not added",
        { composition: ["SPONGY"], margin: ["IRREGULAR"], foci: ["PUNCTATE"] },
        1,
        "L1",
      ],
      [
        "absent: every descriptor adds up as usual",
        { composition: ["SOLID"], margin: ["IRREGULAR"], foci: ["PUNCTATE"] },
        7,
        "L3",
      ],
    ])("%s", (_name, answers, points, category) => {
      expect(proposeCategory(withCutoff, answers)).toMatchObject({
        status: "OK",
        points,
        category: { code: category },
      });
    });

    it("still waits for the other descriptors while the cut-off option is not chosen", () => {
      expect(proposeCategory(withCutoff, { composition: ["SOLID"] })).toEqual({
        status: "INCOMPLETE",
        missingDescriptorIds: ["margin", "foci"],
      });
    });
  });
});
