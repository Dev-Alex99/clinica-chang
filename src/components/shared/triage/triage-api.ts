import { z } from "zod";
import { apiFetch } from "@/lib/client/api-fetch";
import { fieldErrorsFromApiError } from "@/lib/client/validation-details";
import type { FieldErrors } from "@/lib/client/validation-details";
import { VITAL_FLAGS } from "@/lib/clinical/vital-flags";
import { VITAL_SIGN_CODES, VITAL_SIGN_DEFINITIONS } from "@/lib/clinical/vital-sign-codes";
import type { VitalsField } from "@/lib/clinical/vital-sign-codes";

export const vitalFlagSchema = z.enum(VITAL_FLAGS);

/** `triage` of a queue row (spec 03, D4); `null` for a Psychology encounter. */
export const queueTriageSchema = z
  .object({
    recorded: z.boolean(),
    chiefComplaintPreview: z.string().nullable(),
    flags: z.array(vitalFlagSchema),
  })
  .nullable();

export type QueueTriageDto = z.infer<typeof queueTriageSchema>;

/** `visit.triage` of the patient summary. */
export const visitTriageSchema = z
  .object({
    chiefComplaint: z.string(),
    recordedAt: z.string(),
    recordedByName: z.string(),
    flags: z.array(vitalFlagSchema),
  })
  .nullable();

export type VisitTriageDto = z.infer<typeof visitTriageSchema>;

const vitalSignsShape = Object.fromEntries(
  VITAL_SIGN_CODES.map((code) => [VITAL_SIGN_DEFINITIONS[code].field, z.number().optional()]),
);

const triageVitalSignsSchema = z.object(vitalSignsShape).transform((values) => {
  const typed: Partial<Record<VitalsField, number>> = {};
  for (const code of VITAL_SIGN_CODES) {
    const field = VITAL_SIGN_DEFINITIONS[code].field;
    const value = values[field];
    if (typeof value === "number") {
      typed[field] = value;
    }
  }
  return typed;
});

export const encounterTriageSchema = z.object({
  id: z.string(),
  encounterId: z.string(),
  chiefComplaint: z.string(),
  recordedAt: z.string(),
  recordedByName: z.string(),
  updatedAt: z.string(),
  lockedAt: z.string().nullable(),
  vitalSigns: triageVitalSignsSchema,
  flags: z.array(vitalFlagSchema),
});

export type EncounterTriageDto = z.infer<typeof encounterTriageSchema>;

const getTriageResponseSchema = z.object({
  data: z.object({ triage: encounterTriageSchema.nullable(), asksHeadCircumference: z.boolean() }),
});

export type EncounterTriageResultDto = z.infer<typeof getTriageResponseSchema>["data"];

const putTriageResponseSchema = z.object({ data: encounterTriageSchema });

const errorResponseSchema = z.object({ error: z.object({ message: z.string() }) });

export function triageUrl(encounterId: string): string {
  return `/api/v1/encounters/${encodeURIComponent(encounterId)}/triage`;
}

export type TriageApiResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly message: string; readonly fieldErrors: FieldErrors };

async function readResult<T>(
  response: Response,
  schema: z.ZodType<{ data: T }>,
  fallback: string,
): Promise<TriageApiResult<T>> {
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const parsed = schema.safeParse(body);
    return parsed.success
      ? { ok: true, data: parsed.data.data }
      : { ok: false, message: fallback, fieldErrors: {} };
  }
  const error = errorResponseSchema.safeParse(body);
  return {
    ok: false,
    message: error.success ? error.data.error.message : fallback,
    fieldErrors: fieldErrorsFromApiError(body),
  };
}

export async function fetchEncounterTriage(
  encounterId: string,
): Promise<TriageApiResult<EncounterTriageResultDto>> {
  try {
    const response = await apiFetch(triageUrl(encounterId), {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    return await readResult(
      response,
      getTriageResponseSchema,
      "Não foi possível carregar a triagem.",
    );
  } catch {
    return { ok: false, message: "Erro de conexão ao carregar a triagem.", fieldErrors: {} };
  }
}

export interface SaveTriageBody {
  readonly chiefComplaint: string;
  readonly vitalSigns: Partial<Record<VitalsField, number>>;
}

export async function saveEncounterTriage(
  encounterId: string,
  body: SaveTriageBody,
): Promise<TriageApiResult<EncounterTriageDto>> {
  try {
    const response = await apiFetch(triageUrl(encounterId), {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return await readResult(
      response,
      putTriageResponseSchema,
      "Não foi possível salvar a triagem.",
    );
  } catch {
    return { ok: false, message: "Erro de conexão ao salvar a triagem.", fieldErrors: {} };
  }
}
