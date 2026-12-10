/** Identifier of a clinic (tenant). Only {@link parseClinicId} and {@link isClinicId} produce one. */
export type ClinicId = string & { readonly __brand: "ClinicId" };

/** Canonical lowercase UUID, the form PostgreSQL returns for `uuid` columns. */
const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isClinicId(value: string): value is ClinicId {
  return CANONICAL_UUID.test(value);
}

/** Validates a clinic id that comes from a trusted source (session, locator, fixture); throws otherwise. */
export function parseClinicId(value: string): ClinicId {
  const normalized = value.toLowerCase();
  if (!isClinicId(normalized)) {
    throw new TypeError("Invalid clinic id: expected a UUID.");
  }
  return normalized;
}

/**
 * Clinic nº 1 (Clínica Chang). Fixed and well known: the expand migration assigns every row that
 * existed before multi-tenancy to it, and `clinic_id` falls back to it while code runs unscoped.
 */
export const LEGACY_CLINIC_ID: ClinicId = parseClinicId("00000000-0000-7000-8000-000000000001");
