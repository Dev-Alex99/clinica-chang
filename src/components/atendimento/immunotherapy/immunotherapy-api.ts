import { useEffect, useState } from "react";
import { z } from "zod";
import { extractApiErrorMessage } from "@/components/atendimento/clinical/types";
import { apiFetch } from "@/lib/client/api-fetch";
import {
  encounterImmunotherapySchema,
  immunotherapyCourseViewSchema,
  immunotherapyDoseViewSchema,
  immunotherapyObservationSchema,
} from "@/lib/immunotherapy/immunotherapy-schemas";
import type {
  EncounterImmunotherapy,
  ImmunotherapyCourseView,
  ImmunotherapyDoseView,
  ImmunotherapyObservation,
  RecordImmunotherapyDoseInput,
  RecordImmunotherapyReactionInput,
  StartImmunotherapyCourseInput,
  UpdateImmunotherapyCourseInput,
} from "@/lib/immunotherapy/immunotherapy-schemas";

/** Client calls of allergen immunotherapy (spec 04, D7); every answer is parsed, never cast. */

export type ApiResult<T> =
  { readonly ok: true; readonly data: T } | { readonly ok: false; readonly message: string };

const UNEXPECTED = "Resposta inesperada do servidor.";
const NETWORK = "Falha de comunicação com o servidor.";

async function call<T>(
  url: string,
  init: RequestInit,
  schema: z.ZodType<T>,
  fallback: string,
): Promise<ApiResult<T>> {
  try {
    const response = await apiFetch(url, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
      ...(init.body === undefined ? {} : { headers: { "Content-Type": "application/json" } }),
    });
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      return { ok: false, message: extractApiErrorMessage(json, fallback) };
    }
    if (typeof json !== "object" || json === null || !("data" in json)) {
      return { ok: false, message: UNEXPECTED };
    }
    const parsed = schema.safeParse(json.data);
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, message: UNEXPECTED };
  } catch {
    return { ok: false, message: NETWORK };
  }
}

function post<T>(
  url: string,
  body: unknown,
  schema: z.ZodType<T>,
  fallback: string,
): Promise<ApiResult<T>> {
  return call(url, { method: "POST", body: JSON.stringify(body) }, schema, fallback);
}

export function fetchOwnObservations(): Promise<ApiResult<ImmunotherapyObservation[]>> {
  return call(
    "/api/v1/immunotherapy/observations",
    { method: "GET" },
    z.array(immunotherapyObservationSchema),
    "Não foi possível carregar as observações de imunoterapia.",
  );
}

export function fetchPatientCourses(
  patientId: string,
): Promise<ApiResult<{ courses: ImmunotherapyCourseView[] }>> {
  return call(
    `/api/v1/patients/${encodeURIComponent(patientId)}/immunotherapy-courses`,
    { method: "GET" },
    z.object({ courses: z.array(immunotherapyCourseViewSchema) }),
    "Não foi possível carregar a imunoterapia do paciente.",
  );
}

export function fetchEncounterImmunotherapy(
  encounterId: string,
): Promise<ApiResult<EncounterImmunotherapy>> {
  return call(
    `/api/v1/encounters/${encodeURIComponent(encounterId)}/immunotherapy`,
    { method: "GET" },
    encounterImmunotherapySchema,
    "Não foi possível carregar a imunoterapia do atendimento.",
  );
}

export function startCourse(
  patientId: string,
  input: StartImmunotherapyCourseInput,
): Promise<ApiResult<ImmunotherapyCourseView>> {
  return post(
    `/api/v1/patients/${encodeURIComponent(patientId)}/immunotherapy-courses`,
    input,
    immunotherapyCourseViewSchema,
    "Não foi possível iniciar a imunoterapia.",
  );
}

export function updateCourse(
  courseId: string,
  input: UpdateImmunotherapyCourseInput,
): Promise<ApiResult<ImmunotherapyCourseView>> {
  return call(
    `/api/v1/immunotherapy-courses/${encodeURIComponent(courseId)}`,
    { method: "PATCH", body: JSON.stringify(input) },
    immunotherapyCourseViewSchema,
    "Não foi possível atualizar a imunoterapia.",
  );
}

export function recordDose(
  courseId: string,
  input: RecordImmunotherapyDoseInput,
): Promise<ApiResult<ImmunotherapyDoseView>> {
  return post(
    `/api/v1/immunotherapy-courses/${encodeURIComponent(courseId)}/doses`,
    input,
    immunotherapyDoseViewSchema,
    "Não foi possível registrar a aplicação.",
  );
}

export function recordReaction(
  doseId: string,
  input: RecordImmunotherapyReactionInput,
): Promise<ApiResult<ImmunotherapyDoseView>> {
  return post(
    `/api/v1/immunotherapy-doses/${encodeURIComponent(doseId)}/reaction`,
    input,
    immunotherapyDoseViewSchema,
    "Não foi possível registrar a reação.",
  );
}

const BAHIA_TIMEZONE = "America/Bahia";

/** `HH:MM` in the clinic's time zone. */
export function formatClinicTime(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: BAHIA_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** `DD/MM/AAAA` of a `YYYY-MM-DD` clinic date. */
export function formatClinicDate(isoDate: string): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(
    new Date(`${isoDate}T12:00:00.000Z`),
  );
}

const TICK_MS = 15_000;

/** The current time, refreshed every 15 seconds: enough for "Em observação até HH:MM" to flip. */
export function useNow(): number {
  const [now, setNow] = useState<number>(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(id);
  }, []);
  return now;
}
