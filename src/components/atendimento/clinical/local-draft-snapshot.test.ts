import { describe, expect, it } from "vitest";
import { draftFromLocalSnapshot } from "./local-draft-snapshot";
import { emptyDraft, serializeDraft } from "./soap-draft";
import type { SoapDraft } from "./soap-draft";

describe("draftFromLocalSnapshot", () => {
  it("reads back exactly the draft the workspace serialized", () => {
    const draft: SoapDraft = {
      ...emptyDraft("CLINICA_GERAL"),
      subjective: "Dor torácica há dois dias",
      primaryCid10Code: "R07.4",
      vitalSigns: { bpSystolic: 120 },
    };

    const restored = draftFromLocalSnapshot(serializeDraft(draft));

    expect(restored).toEqual(draft);
    expect(restored === null ? null : serializeDraft(restored)).toBe(serializeDraft(draft));
  });

  it.each([
    ["text that is not JSON", "Dor torácica"],
    ["a draft without its fields", JSON.stringify({ subjective: "Dor" })],
    [
      "a specialty payload of no known form",
      serializeDraft(emptyDraft("CLINICA_GERAL")).replace("CLINICA_GERAL", "INEXISTENTE"),
    ],
  ])("refuses %s", (_, snapshot) => {
    expect(draftFromLocalSnapshot(snapshot)).toBeNull();
  });
});
