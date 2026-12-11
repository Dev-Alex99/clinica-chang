import { describe, expect, it } from "vitest";
import { computeClinicalRecordContentHash } from "./clinical-content-hash";
import { specialtyPayloadSchema } from "./clinical-schemas";

const RECORD = {
  id: "0193a1b2-0000-7000-8000-000000000005",
  encounterId: "0193a1b2-0000-7000-8000-000000000001",
  patientId: "0193a1b2-0000-7000-8000-000000000002",
  professionalId: "0193a1b2-0000-7000-8000-000000000003",
  specialtyId: "0193a1b2-0000-7000-8000-000000000004",
  subjective: "Cefaleia há 3 dias.",
  objective: "BEG, corado, hidratado.",
  assessment: "Cefaleia tensional.",
  plan: "Analgésico se dor.",
  vitalSigns: null,
  primaryCid10Code: "G44.2",
  secondaryCid10Codes: [],
  ciap2Codes: [],
  schemaVersion: "CLINICA_GERAL@1",
  specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 1 },
} as const;

/** The hash of RECORD as signed before migration 0044 added the copy-forward provenance. */
const HASH_WITHOUT_COPY_FORWARD =
  "a719ab6583d5ee83199ad4722527cfbb20facb7477db54eb8f7a7f43b273fc9f";

const PROVENANCE = {
  sourceRecordId: "0193a1b2-0000-7000-8000-000000000009",
  sections: [{ key: "subjective", copiedAt: "2026-12-10T12:00:00.000Z", editedAfterCopy: false }],
};

describe("computeClinicalRecordContentHash", () => {
  it("keeps the hash of a record without copy-forward provenance, so earlier signatures still verify", () => {
    expect(computeClinicalRecordContentHash(RECORD)).toBe(HASH_WITHOUT_COPY_FORWARD);
    expect(computeClinicalRecordContentHash({ ...RECORD, copyForward: null })).toBe(
      HASH_WITHOUT_COPY_FORWARD,
    );
  });

  it("hashes a stored v1 payload read through the versioned union as it did before spec 04", () => {
    const read = specialtyPayloadSchema.parse({
      specialty: "CLINICA_GERAL",
      schemaVersion: 1,
      stray: "ignored",
    });

    expect(computeClinicalRecordContentHash({ ...RECORD, specialtyPayload: read })).toBe(
      HASH_WITHOUT_COPY_FORWARD,
    );
  });

  it("covers the copy-forward provenance, so an edit of it breaks the integrity check (review N8)", () => {
    const copied = computeClinicalRecordContentHash({ ...RECORD, copyForward: PROVENANCE });
    const otherSource = computeClinicalRecordContentHash({
      ...RECORD,
      copyForward: { ...PROVENANCE, sourceRecordId: "0193a1b2-0000-7000-8000-000000000010" },
    });

    expect(copied).not.toBe(HASH_WITHOUT_COPY_FORWARD);
    expect(otherSource).not.toBe(copied);
  });
});
