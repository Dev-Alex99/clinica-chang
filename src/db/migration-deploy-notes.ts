/**
 * Every migration from {@link DEPLOY_NOTES_BASELINE} on carries its deploy note in its header
 * comment (env/03): a `-- Deploy: …` line, such as `-- Deploy: none` or `-- Deploy: stop the app
 * before migrating (…)`. The implementer writes it while it knows why the migration exists; the
 * release's deploy checklist is assembled from those lines.
 */
export const DEPLOY_NOTES_BASELINE = 63;

const DEPLOY_NOTE = /^-- Deploy:\s*\S/;

/** Whether the leading comment block of a migration's SQL holds a non-empty `-- Deploy:` line. */
export function hasDeployNote(sql: string): boolean {
  for (const line of sql.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("--")) {
      return false;
    }
    if (DEPLOY_NOTE.test(trimmed)) {
      return true;
    }
  }
  return false;
}

/** The migration files (`NNNN_name.sql`) numbered `baseline` or later, in the order given. */
export function migrationsNeedingDeployNote(
  fileNames: readonly string[],
  baseline: number,
): string[] {
  return fileNames.filter((name) => {
    const match = /^(\d{4})_.+\.sql$/.exec(name);
    return match?.[1] !== undefined && Number(match[1]) >= baseline;
  });
}
