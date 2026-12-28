import type { ClientBase } from "pg";

/**
 * Tables without `clinic_id`, each with the reason. Every other table of `public` is a clinic table
 * and must carry the tenant column and policies (spec 02, D6).
 */
export const GLOBAL_TABLES: ReadonlyMap<string, string> = new Map([
  ["clinics", "the tenants themselves; their own RLS lets a clinic read only itself"],
  ["users", "platform identity: one account may belong to several clinics"],
  ["sessions", "platform identity: login sessions"],
  ["user_mfa_recovery_codes", "platform identity: MFA of the account"],
  ["user_remembered_devices", "platform identity: browsers that skip the account's MFA"],
  [
    "user_terms_acceptances",
    "platform identity: append-only proof of Platform Terms of Use acceptance per account and version",
  ],
  ["cid10_codes", "shared clinical catalogue"],
  ["ciap2_codes", "shared clinical catalogue"],
  [
    "observation_codes",
    "shared clinical catalogue of observation codes, curated by the platform (spec 04, D2)",
  ],
  [
    "observation_code_reference_ranges",
    "default reference ranges of the observation catalogue; no patient data",
  ],
  ["observation_panels", "shared catalogue of lab panels, curated by the platform (spec 04, D4)"],
  ["observation_panel_members", "the analytes of each shared lab panel; no patient data"],
  [
    "payload_schemas",
    "the clinical form keys and their record domain, shipped by the platform (env/03)",
  ],
  ["rate_limit_counters", "hashed keys; the key builder declares a platform or clinic scope"],
  [
    "tv_pairing_requests",
    "a TV asks to pair before any clinic claims it; code, token hash and expiry only",
  ],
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

/** `clinic_id` default of every clinic table, as PostgreSQL prints it: the scope's clinic, or NULL. */
export const CANONICAL_TENANT_DEFAULT = "app_current_clinic_id()";

/** `tenant_isolation` expression (USING and WITH CHECK) of clinic tables, as PostgreSQL prints it. */
export const CANONICAL_ISOLATION_EXPRESSION =
  "(clinic_id = ( SELECT app_current_clinic_id() AS app_current_clinic_id))";

/** `tenant_isolation` expression of mixed tables, as PostgreSQL prints it. */
export const CANONICAL_MIXED_ISOLATION_EXPRESSION =
  "(NOT (clinic_id IS DISTINCT FROM ( SELECT app_current_clinic_id() AS app_current_clinic_id)))";

export interface TenancyViolation {
  readonly table: string;
  readonly problem: string;
}

interface TableRow {
  readonly table_name: string;
  readonly rls_enabled: boolean;
  readonly rls_forced: boolean;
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
         c.relforcerowsecurity AS rls_forced,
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

interface ForeignKeyRow {
  readonly table_name: string;
  readonly constraint_name: string;
  readonly parent_table: string;
  readonly through_clinic_id: boolean;
}

/** Foreign keys between two tables that both carry `clinic_id`, and whether they pair it up. */
const FOREIGN_KEYS_SQL = `
  SELECT child.relname AS table_name,
         k.conname AS constraint_name,
         parent.relname AS parent_table,
         EXISTS (
           SELECT 1
           FROM unnest(k.conkey, k.confkey) AS pair(child_attnum, parent_attnum)
           JOIN pg_attribute ca ON ca.attrelid = k.conrelid AND ca.attnum = pair.child_attnum
           JOIN pg_attribute pa ON pa.attrelid = k.confrelid AND pa.attnum = pair.parent_attnum
           WHERE ca.attname = 'clinic_id' AND pa.attname = 'clinic_id'
         ) AS through_clinic_id
  FROM pg_constraint k
  JOIN pg_class child ON child.oid = k.conrelid
  JOIN pg_class parent ON parent.oid = k.confrelid
  JOIN pg_namespace n ON n.oid = child.relnamespace
  WHERE k.contype = 'f' AND n.nspname = 'public'
    AND EXISTS (
      SELECT 1 FROM pg_attribute a
      WHERE a.attrelid = k.conrelid AND a.attname = 'clinic_id' AND NOT a.attisdropped
    )
    AND EXISTS (
      SELECT 1 FROM pg_attribute a
      WHERE a.attrelid = k.confrelid AND a.attname = 'clinic_id' AND NOT a.attisdropped
    )
  ORDER BY child.relname, k.conname`;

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
 * every clinic table that lacks the tenant column, forced RLS or the canonical policies, and every
 * reference between clinic tables that does not pair `clinic_id` with its parent's. Empty means the
 * schema honours spec 02 (D4, D5, D6).
 */
export async function findTenancyViolations(client: ClientBase): Promise<TenancyViolation[]> {
  const tables = await client.query<TableRow>(TABLES_SQL);
  const policies = await client.query<PolicyRow>(POLICIES_SQL);
  const foreignKeys = await client.query<ForeignKeyRow>(FOREIGN_KEYS_SQL);

  const violations: TenancyViolation[] = [];
  for (const table of tables.rows) {
    if (GLOBAL_TABLES.has(table.table_name)) {
      continue;
    }
    const tablePolicies = policies.rows.filter((policy) => policy.table_name === table.table_name);
    const problems = [
      ...columnProblems(table),
      ...(table.rls_enabled ? [] : ["row-level security is disabled"]),
      ...(table.rls_forced ? [] : ["row-level security is not forced on the table owner"]),
      ...isolationProblems(table.table_name, tablePolicies),
      ...permissiveProblems(table.table_name, tablePolicies),
    ];
    violations.push(...problems.map((problem) => ({ table: table.table_name, problem })));
  }
  for (const foreignKey of foreignKeys.rows) {
    if (!GLOBAL_TABLES.has(foreignKey.table_name) && !foreignKey.through_clinic_id) {
      violations.push({
        table: foreignKey.table_name,
        problem: `foreign key ${foreignKey.constraint_name} to ${foreignKey.parent_table} does not pair clinic_id`,
      });
    }
  }
  return violations;
}
