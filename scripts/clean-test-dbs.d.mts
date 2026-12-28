export declare const PROTECTED_MAIN_DATABASES: Set<string>;
export declare const WORKTREE_TEST_DB_PATTERN: RegExp;

export interface CliArgs {
  apply: boolean;
  force: boolean;
  help: boolean;
}

export interface ConnectionTarget {
  host: string | null;
  port: string | null;
  database: string | null;
}

export interface ServerUrlContext {
  processEnv: Readonly<Record<string, string | undefined>>;
  worktreeEnvFile: Readonly<Record<string, string | undefined>>;
  mainEnvFile: Readonly<Record<string, string | undefined>>;
}

export interface SkippedDatabase {
  name: string;
  reason: string;
}

export interface ClassificationResult {
  orphans: string[];
  skipped: SkippedDatabase[];
  ignored: string[];
  protectedNames: Set<string>;
}

export interface QueryClient {
  query: (
    text: string,
    values?: readonly unknown[],
  ) => Promise<{ rows: ReadonlyArray<Record<string, unknown>> }>;
}

export interface DropOutcome {
  database: string;
  status: "would_drop" | "dropped" | "refused_active_connections";
  activeConnections?: number;
  idleConnections?: number;
  terminatedIdle?: number;
  forced?: boolean;
}

export interface CleanTestDatabasesOptions {
  client: QueryClient;
  serverUrl: string;
  activeWorktrees: readonly string[];
  apply: boolean;
  force: boolean;
}

export interface CleanTestDatabasesResult {
  orphans: string[];
  skipped: SkippedDatabase[];
  outcomes: DropOutcome[];
}

export declare function parseCliArgs(argv: readonly string[]): CliArgs;
export declare function connectionTarget(databaseUrl: string): ConnectionTarget;
export declare function isLocalDisposableServerUrl(databaseUrl: string): boolean;
export declare function formatSafeTarget(databaseUrl: string): string;
export declare function resolveServerUrl(context: ServerUrlContext): string;
export declare function readEnvFile(directory: string): Record<string, string>;
export declare function parseWorktreeListPorcelain(porcelainOutput: string): string[];
export declare function worktreeDatabaseNames(
  worktreeRoot: string,
): readonly [string, string, string];
export declare function isWorktreeTestDatabaseName(databaseName: string): boolean;
export declare function classifyDatabases(
  serverDatabases: readonly string[],
  activeWorktrees: readonly string[],
): ClassificationResult;
export declare function assertSafeToDrop(
  databaseName: string,
  serverUrl: string,
  protectedNames: ReadonlySet<string>,
): void;
export declare function toMaintenanceUrl(databaseUrl: string): string;
export declare function cleanTestDatabases(
  options: CleanTestDatabasesOptions,
): Promise<CleanTestDatabasesResult>;
