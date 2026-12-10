import type { ClientBase } from "pg";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";

/**
 * Tables without `clinic_id`, each with the reason. Every other table of `public` is a clinic table
 * and must carry the tenant column and policies (spec 02, D6).
 */
export const GLOBAL_TABLES: ReadonlyMap<string, string> = new Map([
  ["clinics", "the tenants themselves; their own RLS lets a clinic read only itself"],
  ["users", "platform identity: one account may belong to several clinics"],
  ["sessions", "platform identity: login sessions"],
  ["user_mfa_recovery_codes", "platform identity: MFA of the account"],
  ["cid10_codes", "shared clinical catalogue"],
  ["ciap2_codes", "shared clinical catalogue"],
  ["rate_limit_counters", "hashed keys; the key builder declares a platform or clinic scope"],
  ["tv_pairing_requests", "a TV asks to pair before any clinic claims it; code, token hash and expiry only"],
  ["clinic_settings", "legacy single-clinic settings, copied into clinics; dropped by the contract"],
]);

/** Clinic tables whose `clinic_id` may be NULL (platform events) and compare with IS NOT DISTINCT FROM. */
export const MIXED_TABLES: ReadonlySet<string> = new Set(["audit_logs"]);

/**
 * Clinic tables whose permissive policy is an owner policy instead of `tenant_rows`, so the
 * effective rule is clinic AND owner.
 */
export const OWNER_SCOPED_TABLES: ReadonlySet<string> = new Set([
  "psychology_records",
  "psychology_record_addendums",
]);

/** `clinic_id` default of every clinic table during the expand phase, as PostgreSQL prints it. */
export const CANONICAL_TENANT_DEFAULT = `COALESCE(app_current_clinic_id(), '${LEGACY_CLINIC_ID}'::uuid)`;

/** `tenant_isolation` expression (USING and WITH CHECK) of clinic tables, as PostgreSQL prints it. */
export const CANONICAL_ISOLATION_EXPRESSION =
  "((( SELECT app_current_clinic_id() AS app_current_clinic_id) IS NULL) OR (clinic_id = ( SELECT app_current_clinic_id() AS app_current_clinic_id)))";

/** `tenant_isolation` expression of mixed tables, as PostgreSQL prints it. */
export const CANONICAL_MIXED_ISOLATION_EXPRESSION =
  "((( SELECT app_current_clinic_id() AS app_current_clinic_id) IS NULL) OR (NOT (clinic_id IS DISTINCT FROM ( SELECT app_current_clinic_id() AS app_current_clinic_id))))";

export interface TenancyViolation {
  readonly table: string;
  readonly problem: string;
}

interface TableRow {
  readonly table_name: string;
  readonly rls_enabled: boolean;
  readonly clinic_id_present: boolean;
  readonly clinic_id_not_null: boolean | null;
  readonly clinic_id_default: string | null;
  readonly clinic_id_references_clinics: boolean;
}

interface PolicyRow {
  readonly table_name: string;
  readonly policy_name: string;
  readonly permissive: boolean;
  readonly command: string;
  readonly using_expression: string | null;
  readonly check_expression: string | null;
}

const TABLES_SQL = `
  SELECT c.relname AS table_name,
         c.relrowsecurity AS rls_enabled,
         a.attnum IS NOT NULL AS clinic_id_present,
         a.attnotnull AS clinic_id_not_null,
         pg_get_expr(d.adbin, d.adrelid) AS clinic_id_default,
         EXISTS (
           SELECT 1 FROM pg_constraint k
           WHERE k.conrelid = c.oid AND k.contype = 'f'
             AND k.confrelid = 'public.clinics'::regclass AND k.conkey = ARRAY[a.attnum]
         ) AS clinic_id_references_clinics
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'clinic_id' AND NOT a.attisdropped
  LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
  ORDER BY c.relname`;

const POLICIES_SQL = `
  SELECT c.relname AS table_name,
         p.polname AS policy_name,
         p.polpermissive AS permissive,
         p.polcmd::text AS command,
         pg_get_expr(p.polqual, p.polrelid) AS using_expression,
         pg_get_expr(p.polwithcheck, p.polrelid) AS check_expression
  FROM pg_policy p
  JOIN pg_class c ON c.oid = p.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
  ORDER BY c.relname, p.polname`;

/** `polcmd` of a policy that applies to every command. */
const ALL_COMMANDS = "*";

function columnProblems(table: TableRow): string[] {
  if (!table.clinic_id_present) {
    return ["missing clinic_id column"];
  }
  const problems: string[] = [];
  if (!MIXED_TABLES.has(table.table_name) && table.clinic_id_not_null !== true) {
    problems.push("clinic_id is nullable");
  }
  if (table.clinic_id_default !== CANONICAL_TENANT_DEFAULT) {
    problems.push("clinic_id default is not the canonical tenant default");
  }
  if (!table.clinic_id_references_clinics) {
    problems.push("clinic_id does not reference clinics");
  }
  return problems;
}

function isolationProblems(tableName: string, policies: readonly PolicyRow[]): string[] {
  const isolation = policies.find((policy) => policy.policy_name === "tenant_isolation");
  if (isolation === undefined) {
    return ["missing restrictive policy tenant_isolation"];
  }
  const expected = MIXED_TABLES.has(tableName)
    ? CANONICAL_MIXED_ISOLATION_EXPRESSION
    : CANONICAL_ISOLATION_EXPRESSION;
  const problems: string[] = [];
  if (isolation.permissive || isolation.command !== ALL_COMMANDS) {
    problems.push("policy tenant_isolation must be RESTRICTIVE FOR ALL");
  }
  if (isolation.using_expression !== expected || isolation.check_expression !== expected) {
    problems.push("policy tenant_isolation does not use the canonical expression");
  }
  return problems;
}

function permissiveProblems(tableName: string, policies: readonly PolicyRow[]): string[] {
  const openRows = policies.find((policy) => policy.policy_name === "tenant_rows");
  if (OWNER_SCOPED_TABLES.has(tableName)) {
    const problems: string[] = [];
    if (openRows !== undefined) {
      problems.push("owner-scoped table must not have policy tenant_rows");
    }
    if (!policies.some((policy) => policy.permissive && policy.policy_name !== "tenant_rows")) {
      problems.push("missing permissive owner policy");
    }
    return problems;
  }
  if (openRows === undefined) {
    return ["missing permissive policy tenant_rows"];
  }
  const canonical =
    openRows.permissive &&
    openRows.command === ALL_COMMANDS &&
    openRows.using_expression === "true" &&
    openRows.check_expression === "true";
  const extraPermissive = policies.some(
    (policy) => policy.permissive && policy.policy_name !== "tenant_rows",
  );
  const problems: string[] = [];
  if (!canonical) {
    problems.push("policy tenant_rows is not PERMISSIVE FOR ALL USING (true) WITH CHECK (true)");
  }
  if (extraPermissive) {
    problems.push("unexpected permissive policy besides tenant_rows");
  }
  return problems;
}

/**
 * Inspects the catalogue through `client` (so a caller's open transaction is included) and lists
 * every clinic table that lacks the tenant column, RLS or the canonical policies. Empty means the
 * schema honours spec 02 (D4, D6).
 */
export async function findTenancyViolations(client: ClientBase): Promise<TenancyViolation[]> {
  const tables = await client.query<TableRow>(TABLES_SQL);
  const policies = await client.query<PolicyRow>(POLICIES_SQL);

  const violations: TenancyViolation[] = [];
  for (const table of tables.rows) {
    if (GLOBAL_TABLES.has(table.table_name)) {
      continue;
    }
    const tablePolicies = policies.rows.filter((policy) => policy.table_name === table.table_name);
    const problems = [
      ...columnProblems(table),
      ...(table.rls_enabled ? [] : ["row-level security is disabled"]),
      ...isolationProblems(table.table_name, tablePolicies),
      ...permissiveProblems(table.table_name, tablePolicies),
    ];
    violations.push(...problems.map((problem) => ({ table: table.table_name, problem })));
  }
  return violations;
}
