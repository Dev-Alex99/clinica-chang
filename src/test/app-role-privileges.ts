import type { ClientBase } from "pg";

/**
 * What the application role may do, object by object (spec 02, ticket 15). The role has no default
 * privileges: a migration that creates a table, sequence or `SECURITY DEFINER` routine grants it
 * explicitly and adds it here. `findAppRolePrivilegeDrift` compares this list with the effective
 * privileges PostgreSQL reports, so a grant broader than the list fails the privileges test.
 */
export const APP_ROLE = "clinica_chang_app";

export type TablePrivilege =
  "SELECT" | "INSERT" | "UPDATE" | "DELETE" | "TRUNCATE" | "REFERENCES" | "TRIGGER";
export type SequencePrivilege = "USAGE" | "SELECT" | "UPDATE";
export type SchemaPrivilege = "USAGE" | "CREATE";

/** Schemas other than the system ones: the app role reaches `public` and creates nothing. */
export const APP_ROLE_SCHEMA_PRIVILEGES: ReadonlyMap<string, readonly SchemaPrivilege[]> = new Map([
  ["public", ["USAGE"]],
]);

const READ_WRITE: readonly TablePrivilege[] = ["SELECT", "INSERT", "UPDATE", "DELETE"];
/** Append-only tables: a trigger also refuses UPDATE and DELETE (CODING_STANDARDS §3.2, §3.3). */
const APPEND_ONLY: readonly TablePrivilege[] = ["SELECT", "INSERT"];
/** Global catalogues: only migrations change them. */
const READ_ONLY: readonly TablePrivilege[] = ["SELECT"];
/** Upserted, never deleted by the app (an account removed from the platform cascades). */
const UPSERT_ONLY: readonly TablePrivilege[] = ["SELECT", "INSERT", "UPDATE"];

/** Tables and views of `public`; one missing here must give the app role nothing. */
export const APP_ROLE_TABLE_PRIVILEGES: ReadonlyMap<string, readonly TablePrivilege[]> = new Map([
  ["appointments", READ_WRITE],
  ["attachments", READ_WRITE],
  ["audit_logs", APPEND_ONLY],
  ["chart_access_grants", APPEND_ONLY],
  ["ciap2_codes", READ_ONLY],
  ["cid10_codes", READ_ONLY],
  ["clinic_invitations", READ_WRITE],
  ["clinical_document_files", APPEND_ONLY],
  ["clinical_documents", READ_WRITE],
  ["clinical_record_addendums", APPEND_ONLY],
  // The images of a report: arranged or marked removed until the record is signed (trigger), never deleted.
  ["clinical_record_images", ["SELECT", "INSERT", "UPDATE"]],
  ["clinical_records", READ_WRITE],
  ["clinical_templates", READ_WRITE],
  // A clinic edits its own settings; clinics are created and removed by the operator CLI only.
  ["clinics", ["SELECT", "UPDATE"]],
  ["consent_terms", READ_WRITE],
  // LGPD Art. 18 data subject requests: status/response updated and audited, never deleted (trigger).
  ["data_subject_requests", ["SELECT", "INSERT", "UPDATE"]],
  ["document_issuance_requests", APPEND_ONLY],
  ["document_share_links", READ_WRITE],
  // Edited while the patient waits, frozen by a trigger once locked; never deleted.
  ["encounter_triages", ["SELECT", "INSERT", "UPDATE"]],
  ["encounters", READ_WRITE],
  ["exam_orders", READ_WRITE],
  // Edited by the doctor until closed; never deleted. UPDATE is granted on the columns the doctor
  // changes only, never the patient or author (review N2). Doses and their reactions are append-only.
  ["immunotherapy_courses", ["SELECT", "INSERT", "UPDATE"]],
  ["immunotherapy_dose_reactions", APPEND_ONLY],
  ["immunotherapy_doses", APPEND_ONLY],
  ["internal_referrals", READ_WRITE],
  ["observation_code_reference_ranges", READ_ONLY],
  ["observation_codes", READ_ONLY],
  ["observation_panel_members", READ_ONLY],
  ["observation_panels", READ_ONLY],
  ["observations", APPEND_ONLY],
  ["patient_allergies", READ_WRITE],
  ["payload_schemas", READ_ONLY],
  // Reports are reviewed (UPDATE) but never deleted.
  ["patient_allergy_reports", ["SELECT", "INSERT", "UPDATE"]],
  ["patient_conditions", READ_WRITE],
  ["patient_medications", READ_WRITE],
  ["patient_onboarding_links", READ_WRITE],
  ["patient_privacy_records", APPEND_ONLY],
  ["patients", READ_WRITE],
  ["payments", READ_WRITE],
  ["product_tour_progress", UPSERT_ONLY],
  ["professional_schedules", READ_WRITE],
  ["professional_specialties", READ_WRITE],
  ["professionals", READ_WRITE],
  ["psychology_record_addendums", APPEND_ONLY],
  ["psychology_records", READ_WRITE],
  ["rate_limit_counters", READ_WRITE],
  ["rooms", READ_WRITE],
  ["schedule_blocks", READ_WRITE],
  ["service_prices", READ_WRITE],
  ["sessions", READ_WRITE],
  ["specialties", READ_WRITE],
  ["tv_display_devices", READ_WRITE],
  ["tv_pairing_requests", READ_WRITE],
  ["user_mfa_recovery_codes", READ_WRITE],
  ["user_remembered_devices", READ_WRITE],
  ["user_terms_acceptances", APPEND_ONLY],
  ["user_roles", READ_WRITE],
  ["users", READ_WRITE],
]);

/** Sequences of `public`: ids are UUIDs, so there are none today. */
export const APP_ROLE_SEQUENCE_PRIVILEGES: ReadonlyMap<string, readonly SequencePrivilege[]> =
  new Map();

/**
 * Callable `SECURITY DEFINER` routines of `public` the app role may execute, as `regprocedure`
 * prints them. Trigger functions are left out: nobody can call them directly.
 */
export const APP_ROLE_DEFINER_ROUTINES: ReadonlySet<string> = new Set([
  "account_has_pending_invitation(uuid,timestamp with time zone)",
  "list_user_clinics(uuid)",
  "locate_clinic_by_consent_token(character)",
  "locate_clinic_by_invitation_code(character)",
  "locate_clinic_by_onboarding_token(character)",
  "locate_clinic_by_share_token(text)",
  "locate_clinic_by_slug(text)",
  "locate_clinic_by_tv_device_token(character)",
  "locate_clinic_by_verification_code(text)",
  "psychology_record_ownership(uuid)",
  "user_belongs_to_other_clinic(uuid)",
]);

export interface PrivilegeDrift {
  readonly object: string;
  readonly problem: string;
}

const TABLE_PRIVILEGES: readonly TablePrivilege[] = [
  "SELECT",
  "INSERT",
  "UPDATE",
  "DELETE",
  "TRUNCATE",
  "REFERENCES",
  "TRIGGER",
];
const SEQUENCE_PRIVILEGES: readonly SequencePrivilege[] = ["USAGE", "SELECT", "UPDATE"];
const SCHEMA_PRIVILEGES: readonly SchemaPrivilege[] = ["USAGE", "CREATE"];

/** Privileges a column grant can carry too: `has_any_column_privilege` sees table and column grants. */
const COLUMN_GRANTABLE: ReadonlySet<TablePrivilege> = new Set([
  "SELECT",
  "INSERT",
  "UPDATE",
  "REFERENCES",
]);

interface HeldRow {
  readonly object_name: string;
  readonly privilege: string;
}

function tableCheck(privilege: TablePrivilege): string {
  return COLUMN_GRANTABLE.has(privilege)
    ? `has_any_column_privilege($1, c.oid, '${privilege}')`
    : `has_table_privilege($1, c.oid, '${privilege}')`;
}

/** Effective table privileges of the role (direct, through PUBLIC or a membership, or on a column). */
const TABLES_SQL = `
  SELECT c.relname AS object_name, held.privilege
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  CROSS JOIN LATERAL (VALUES ${TABLE_PRIVILEGES.map((privilege) => `('${privilege}', ${tableCheck(privilege)})`).join(", ")})
    AS held(privilege, granted)
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND held.granted
  ORDER BY c.relname`;

const SEQUENCES_SQL = `
  SELECT c.relname AS object_name, held.privilege
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  CROSS JOIN LATERAL (VALUES ${SEQUENCE_PRIVILEGES.map((privilege) => `('${privilege}', has_sequence_privilege($1, c.oid, '${privilege}'))`).join(", ")})
    AS held(privilege, granted)
  WHERE n.nspname = 'public' AND c.relkind = 'S' AND held.granted
  ORDER BY c.relname`;

const SCHEMAS_SQL = `
  SELECT n.nspname AS object_name, held.privilege
  FROM pg_namespace n
  CROSS JOIN LATERAL (VALUES ${SCHEMA_PRIVILEGES.map((privilege) => `('${privilege}', has_schema_privilege($1, n.oid, '${privilege}'))`).join(", ")})
    AS held(privilege, granted)
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%' AND held.granted
  ORDER BY n.nspname`;

/** Routines that run with their owner's rights, which the role can execute. */
const DEFINER_ROUTINES_SQL = `
  SELECT p.oid::regprocedure::text AS object_name, 'EXECUTE' AS privilege
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prosecdef AND p.prorettype <> 'trigger'::regtype
    AND has_function_privilege($1, p.oid, 'EXECUTE')
  ORDER BY 1`;

/** Default privileges that would hand the role future objects without a migration granting them. */
const DEFAULT_PRIVILEGES_SQL = `
  SELECT format('%s objects created by %s%s', d.defaclobjtype, pg_get_userbyid(d.defaclrole),
                COALESCE(' in schema ' || n.nspname, '')) AS object_name,
         acl.privilege_type AS privilege
  FROM pg_default_acl d
  LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
  CROSS JOIN LATERAL aclexplode(d.defaclacl) AS acl
  WHERE acl.grantee = $1::regrole
  ORDER BY 1, 2`;

function heldByObject(rows: readonly HeldRow[]): Map<string, Set<string>> {
  const held = new Map<string, Set<string>>();
  for (const row of rows) {
    const privileges = held.get(row.object_name) ?? new Set<string>();
    privileges.add(row.privilege);
    held.set(row.object_name, privileges);
  }
  return held;
}

/** Compares what the role holds of one kind of object with what `allowed` lists for it. */
function compare(
  kind: string,
  held: ReadonlyMap<string, ReadonlySet<string>>,
  allowed: ReadonlyMap<string, readonly string[]>,
): PrivilegeDrift[] {
  const drift: PrivilegeDrift[] = [];
  const names = [...new Set([...held.keys(), ...allowed.keys()])].sort();
  for (const name of names) {
    const actual = held.get(name) ?? new Set<string>();
    const expected = new Set(allowed.get(name) ?? []);
    const excess = [...actual].filter((privilege) => !expected.has(privilege)).sort();
    const missing = [...expected].filter((privilege) => !actual.has(privilege)).sort();
    if (excess.length > 0) {
      drift.push({
        object: `${kind} ${name}`,
        problem: `granted beyond the allowlist: ${excess.join(", ")}`,
      });
    }
    if (missing.length > 0) {
      drift.push({
        object: `${kind} ${name}`,
        problem: `allowlisted but not granted: ${missing.join(", ")}`,
      });
    }
  }
  return drift;
}

/**
 * Reads the effective privileges of the app role from the catalogue through `client` (so a caller's
 * open transaction is included) and lists every difference with the allowlists above. Empty means
 * the role holds exactly what the code declares.
 */
export async function findAppRolePrivilegeDrift(client: ClientBase): Promise<PrivilegeDrift[]> {
  const held = async (sql: string): Promise<Map<string, Set<string>>> =>
    heldByObject((await client.query<HeldRow>(sql, [APP_ROLE])).rows);
  const routineAllowlist = new Map(
    [...APP_ROLE_DEFINER_ROUTINES].map((routine) => [routine, ["EXECUTE"]]),
  );
  return [
    ...compare("schema", await held(SCHEMAS_SQL), APP_ROLE_SCHEMA_PRIVILEGES),
    ...compare("table", await held(TABLES_SQL), APP_ROLE_TABLE_PRIVILEGES),
    ...compare("sequence", await held(SEQUENCES_SQL), APP_ROLE_SEQUENCE_PRIVILEGES),
    ...compare("routine", await held(DEFINER_ROUTINES_SQL), routineAllowlist),
    ...compare("default privileges for", await held(DEFAULT_PRIVILEGES_SQL), new Map()),
  ];
}
