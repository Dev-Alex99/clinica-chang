import { describe, expect, it } from "vitest";
import { testUltrasoundDefinition } from "@/test/fixtures/ultrasound-test-definition";
import { proposeCategory } from "./classification";

const [score] = testUltrasoundDefinition("C1A55").classifications.filter((classification) => classification.kind === "points");
if (score?.kind !== "points") throw new Error("fixture has a points classification");

describe("points classification: proposed category from the answers", () => {
  it.each([
    ["cystic, no foci", { composition: ["CYSTIC"] }, 0, "L1"],
    ["solid, no foci", { composition: ["SOLID"] }, 2, "L2"],
    ["cystic with macrocalcifications", { composition: ["CYSTIC"], foci: ["MACRO"] }, 1, "L1"],
    ["solid with punctate foci", { composition: ["SOLID"], foci: ["PUNCTATE"] }, 5, "L3"],
    ["solid with both kinds of foci (points add up)", { composition: ["SOLID"], foci: ["MACRO", "PUNCTATE"] }, 6, "L3"],
  ])("%s → %i points, %s", (_name, answers, points, category) => {
    expect(proposeCategory(score, answers)).toMatchObject({ status: "OK", points, category: { code: category } });
  });

  it("proposes nothing while a single-choice descriptor is unanswered", () => {
    expect(proposeCategory(score, { foci: ["MACRO"] })).toEqual({ status: "INCOMPLETE", missingDescriptorIds: ["composition"] });
  });
});
