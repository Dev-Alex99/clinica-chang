import type { RouteGuard } from "./route-guards";

function exempt(reason: string): RouteGuard {
  return { guard: "exempt", reason };
}

const NO_PATIENT_DATA = "no patient clinical data";
const ADMIN_ONLY = "clinic administration (ADMIN), no clinical content";
const PSYCHOLOGY =
  "psychology record: CRP owner rule and its own RLS (ticket 09 gave the patient list chart access)";
const SCHEDULING = "scheduling and queue metadata, role- and owner-scoped; no clinical content";
const INBOX =
  "metadata of the actor's own pending items (ids, display name, dates); no clinical text (ticket 10)";

/**
 * The route methods that need no chart access (no patient clinical content, or a rule of their own),
 * each with the reason. `API_ROUTE_GUARDS` spreads them before the probed routes.
 */
export const EXEMPT_API_ROUTE_GUARDS: Readonly<Record<string, RouteGuard>> = {
  "GET /api/v1/admin/audit-logs": exempt("audit console: ADMIN, or a clinician's own events only"),
  "GET /api/v1/admin/audit-logs/export": exempt(
    "audit trail CSV: ADMIN only, metadata without content",
  ),
  "GET /api/v1/admin/invitations": exempt(ADMIN_ONLY),
  "DELETE /api/v1/admin/invitations/[id]": exempt(ADMIN_ONLY),
  "GET /api/v1/admin/overview": exempt(ADMIN_ONLY),
  "PATCH /api/v1/admin/overview": exempt(ADMIN_ONLY),
  "POST /api/v1/admin/overview": exempt(ADMIN_ONLY),
  "GET /api/v1/admin/privacy-requests": exempt(ADMIN_ONLY),
  "POST /api/v1/admin/privacy-requests": exempt(ADMIN_ONLY),
  "GET /api/v1/admin/privacy-requests/[id]": exempt(ADMIN_ONLY),
  "PATCH /api/v1/admin/privacy-requests/[id]": exempt(ADMIN_ONLY),
  "GET /api/v1/admin/reports/daily": exempt("aggregate counts for ADMIN, no patient rows"),
  "DELETE /api/v1/admin/rooms/[id]": exempt(ADMIN_ONLY),
  "PATCH /api/v1/admin/rooms/[id]": exempt(ADMIN_ONLY),
  "GET /api/v1/admin/settings": exempt(ADMIN_ONLY),
  "PATCH /api/v1/admin/settings": exempt(ADMIN_ONLY),
  "POST /api/v1/admin/specialties": exempt(ADMIN_ONLY),
  "DELETE /api/v1/admin/specialties/[id]": exempt(ADMIN_ONLY),
  "PATCH /api/v1/admin/specialties/[id]": exempt(ADMIN_ONLY),
  "GET /api/v1/admin/users": exempt(ADMIN_ONLY),
  "POST /api/v1/admin/users": exempt(ADMIN_ONLY),
  "DELETE /api/v1/admin/users/[id]": exempt(ADMIN_ONLY),
  "GET /api/v1/admin/users/[id]": exempt(ADMIN_ONLY),
  "PATCH /api/v1/admin/users/[id]": exempt(ADMIN_ONLY),
  "POST /api/v1/admin/users/[id]/mfa-reset": exempt(ADMIN_ONLY),
  "GET /api/v1/agenda": exempt(
    "the actor's own appointments: scheduling metadata and a triage flag, no clinical content",
  ),
  "GET /api/v1/appointments": exempt(SCHEDULING),
  "POST /api/v1/appointments": exempt(SCHEDULING),
  "PATCH /api/v1/appointments/[id]": exempt(SCHEDULING),
  "GET /api/v1/appointments/slots": exempt(SCHEDULING),
  "GET /api/v1/catalog/autocomplete": exempt(NO_PATIENT_DATA),
  "GET /api/v1/catalog/codes": exempt(NO_PATIENT_DATA),
  "GET /api/v1/clinic/catalog": exempt(NO_PATIENT_DATA),
  "GET /api/v1/encounters": exempt(SCHEDULING),
  "POST /api/v1/encounters": exempt(SCHEDULING),
  "POST /api/v1/encounters/[id]/reassign": exempt(SCHEDULING),
  "POST /api/v1/encounters/[id]/transition": exempt(SCHEDULING),
  "GET /api/v1/encounters/stream": exempt(SCHEDULING),
  "GET /api/v1/finance/payments": exempt("billing, reception and ADMIN; no clinical content"),
  "POST /api/v1/finance/payments": exempt("billing, reception and ADMIN; no clinical content"),
  "PATCH /api/v1/finance/payments/[id]": exempt(
    "billing, reception and ADMIN; no clinical content",
  ),
  "GET /api/v1/finance/payments/[id]/receipt": exempt("billing receipt; no clinical content"),
  "GET /api/v1/finance/prices": exempt(NO_PATIENT_DATA),
  "POST /api/v1/finance/prices": exempt(NO_PATIENT_DATA),
  "GET /api/v1/immunotherapy/observations": exempt(
    "the actor's own doses of today awaiting a reaction: ids, display name and times; no clinical text. " +
      "Not audited, like the inbox, though it reveals that the patient is on immunotherapy (review N18)",
  ),
  "GET /api/v1/inbox": exempt(INBOX),
  "GET /api/v1/inbox/count": exempt(INBOX),
  "GET /api/v1/my-patients": exempt(
    "the patients of the actor's own prontuários or sessions: name, age, last visit date and, for a " +
      "doctor, the diagnosis code he recorded and a severe-allergy flag; audited as PATIENTS_LISTED " +
      "(spec 07, ticket 01). Opening one goes through the chart, which asks for the reason",
  ),
  // Decided 2026-12-12 (coordinator, 07/01): the diagnosis code and the severe-allergy flag stay in
  // the list without chart access, because they come from the doctor's own record and every listing is audited.
  "GET /api/v1/onboarding-links": exempt("reception pre-registration links"),
  "POST /api/v1/onboarding-links": exempt("reception pre-registration links"),
  "GET /api/v1/painel/calls": exempt("TV call panel: display name and room only"),
  "GET /api/v1/patients": exempt("patient search: registration data, audited PATIENTS_LISTED"),
  "POST /api/v1/patients": exempt("patient registration by reception"),
  "GET /api/v1/patients/[id]": exempt(
    "registration data; its active allergies are included only with the chart open (resolveChartAccess)",
  ),
  "PATCH /api/v1/patients/[id]": exempt("registration data by reception"),
  "GET /api/v1/patients/[id]/chart-access": exempt(
    "the chart access status itself, no chart content",
  ),
  "POST /api/v1/patients/[id]/chart-access": exempt(
    "grants chart access with an audited reason (ticket 09)",
  ),
  "GET /api/v1/patients/[id]/privacy": exempt(
    "privacy notice acknowledgement and consents: registration data, audited, no clinical content",
  ),
  "POST /api/v1/patients/[id]/privacy": exempt(
    "privacy notice acknowledgement and consents recorded by reception, no clinical content",
  ),
  "GET /api/v1/patients/[id]/privacy-declaration": exempt(
    "LGPD Art. 19 II administrative declaration (ADMIN or active-CRM DOCTOR), zero clinical or psychology content, audited",
  ),
  "GET /api/v1/patients/[id]/psychology-records": exempt(PSYCHOLOGY),
  "POST /api/v1/patients/[id]/psychology-records": exempt(PSYCHOLOGY),
  "GET /api/v1/product-tour": exempt("the account's own first-run tour flags (spec 07/03)"),
  "PUT /api/v1/product-tour": exempt("the account's own first-run tour flags (spec 07/03)"),
  "GET /api/v1/psychology-records/[id]": exempt(PSYCHOLOGY),
  "PATCH /api/v1/psychology-records/[id]": exempt(PSYCHOLOGY),
  "POST /api/v1/psychology-records/[id]/addendums": exempt(PSYCHOLOGY),
  "POST /api/v1/psychology-records/[id]/sign": exempt(PSYCHOLOGY),
  "GET /api/v1/psychology-records/carry-over": exempt(PSYCHOLOGY),
  "GET /api/v1/referrals": exempt(
    "referral queue for reception; notes reach author, target or a physician with the chart open, audited",
  ),
  "POST /api/v1/referrals": exempt("created by the professional from their own encounter"),
  "PATCH /api/v1/referrals/[id]": exempt("reception resolves the referral; no clinical content"),
  "GET /api/v1/schedule-blocks": exempt(SCHEDULING),
  "POST /api/v1/schedule-blocks": exempt(SCHEDULING),
  "DELETE /api/v1/schedule-blocks/[id]": exempt(SCHEDULING),
  "GET /api/v1/schedules": exempt(SCHEDULING),
  "POST /api/v1/schedules": exempt(SCHEDULING),
  "DELETE /api/v1/schedules/[id]": exempt(SCHEDULING),
  "GET /api/v1/templates": exempt(NO_PATIENT_DATA),
  "POST /api/v1/templates": exempt(NO_PATIENT_DATA),
  "DELETE /api/v1/templates/[id]": exempt(NO_PATIENT_DATA),
  "PATCH /api/v1/templates/[id]": exempt(NO_PATIENT_DATA),
  "POST /api/v1/templates/[id]/duplicate": exempt(NO_PATIENT_DATA),
  "POST /api/v1/templates/[id]/share": exempt(NO_PATIENT_DATA),
  "GET /api/v1/tv-devices": exempt(ADMIN_ONLY),
  "POST /api/v1/tv-devices": exempt(ADMIN_ONLY),
  "DELETE /api/v1/tv-devices/[id]": exempt(ADMIN_ONLY),
};
