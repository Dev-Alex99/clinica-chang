import { apiFetch } from "@/lib/client/api-fetch";
import { observationSeriesResponseSchema } from "../evolution/evolution-model";

/**
 * The patient's last recorded weight in kg (triage or a signed consultation), from the observation
 * series (spec 04, D3), or `null` when there is none. Pediatria's dose calculator reads it.
 */
export async function fetchLatestWeightKg(patientId: string): Promise<number | null> {
  const response = await apiFetch(
    `/api/v1/patients/${encodeURIComponent(patientId)}/observations?codes=WEIGHT`,
    {
      cache: "no-store",
    },
  );
  const parsed = observationSeriesResponseSchema.safeParse(await response.json().catch(() => null));
  if (!response.ok || !parsed.success) {
    return null;
  }
  const points = parsed.data.data.series.find((series) => series.code === "WEIGHT")?.points ?? [];
  let latest: { readonly time: number; readonly value: number } | null = null;
  for (const point of points) {
    const time = Date.parse(point.measuredAt);
    if (point.value !== null && (latest === null || time > latest.time)) {
      latest = { time, value: point.value };
    }
  }
  return latest?.value ?? null;
}
