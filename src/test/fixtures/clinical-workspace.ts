import { vi } from "vitest";
import type { EncounterWorkspaceData } from "@/components/atendimento/clinical/types";

export const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-000000000001";
export const PATIENT_ID = "0193a1b2-0000-7000-8000-000000000002";
export const PROFESSIONAL_ID = "0193a1b2-0000-7000-8000-000000000003";
export const SPECIALTY_ID = "0193a1b2-0000-7000-8000-000000000004";
export const RECORD_ID = "0193a1b2-0000-7000-8000-000000000005";

export const RECORD_URL = `/api/v1/clinical-records?encounterId=${ENCOUNTER_ID}&limit=1`;
export const SAVE_URL = `/api/v1/clinical-records/${RECORD_ID}`;
export const SIGN_URL = `/api/v1/clinical-records/${RECORD_ID}/sign`;
export const TRANSITION_URL = `/api/v1/encounters/${ENCOUNTER_ID}/transition`;
export const UNEXPECTED_RESPONSE = "Resposta inesperada do servidor. Recarregue a página.";

export const encounter: EncounterWorkspaceData = {
  id: ENCOUNTER_ID,
  professionalId: PROFESSIONAL_ID,
  status: "IN_PROGRESS",
  version: 3,
  queueNumber: "C-012",
  priorityLevel: "NORMAL",
  checkedInAt: "2026-12-10T12:00:00.000Z",
  patient: {
    id: PATIENT_ID,
    fullName: "Maria da Silva",
    socialName: null,
    birthDate: "1980-05-20",
    cpf: null,
    cns: null,
  },
  specialty: { id: SPECIALTY_ID, code: "CLINICA_GERAL", namePt: "Clínica Geral" },
  formKey: "CLINICA_GERAL",
  roomNamePt: "Consultório 1",
};

/** A draft record exactly as `GET /api/v1/clinical-records` serializes it. */
export function serverDraftRecord() {
  return {
    id: RECORD_ID,
    encounterId: ENCOUNTER_ID,
    patientId: PATIENT_ID,
    professionalId: PROFESSIONAL_ID,
    specialtyId: SPECIALTY_ID,
    subjective: "Dor torácica há dois dias",
    objective: null,
    assessment: null,
    plan: null,
    vitalSigns: null,
    primaryCid10Code: "R07.4",
    secondaryCid10Codes: [],
    ciap2Codes: [],
    schemaVersion: "CLINICA_GERAL_v1",
    specialtyPayload: {
      specialty: "CLINICA_GERAL",
      schemaVersion: 1,
      vitals: {},
      physicalExam: null,
      followUpDays: null,
    },
    status: "DRAFT",
    signedAt: null,
    contentHash: null,
    lastEditorId: null,
    createdAt: "2026-12-10T12:05:00.000Z",
    updatedAt: "2026-12-10T12:06:00.000Z",
    specialtyCode: "CLINICA_GERAL",
    specialtyNamePt: "Clínica Geral",
    professional: {
      id: PROFESSIONAL_ID,
      fullName: "Dr. João Chang",
      councilType: "CRM",
      councilNumber: "12345",
      councilUf: "BA",
      signatureTitlePt: "Médico",
    },
    addendums: [],
  };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const ALLERGIES_URL = `/api/v1/patients/${PATIENT_ID}/allergies`;
export const VITAL_SIGNS_URL = `/api/v1/patients/${PATIENT_ID}/vital-signs`;

/** An empty side panel, shaped like the real endpoint (allergies also list pending reports). */
export function emptySidePanelResponse(url: string): Response {
  if (url === VITAL_SIGNS_URL) {
    return jsonResponse({ data: { measurements: [], bmi: null } });
  }
  return jsonResponse(url === ALLERGIES_URL ? { data: [], patientReported: [] } : { data: [] });
}

/** Answers the prontuário request with `recordBody`; every side panel gets an empty list. */
export function fakeWorkspaceApi(recordBody: unknown): void {
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    if (String(input) === RECORD_URL) {
      return jsonResponse(recordBody);
    }
    return emptySidePanelResponse(String(input));
  });
  vi.stubGlobal("fetch", fetchMock);
}
