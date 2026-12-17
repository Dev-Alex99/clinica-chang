import { z } from "zod";

/**
 * What `pnpm rehearsal` passes to Playwright (docs/14). Read by the config, the suite and the
 * report writer from the environment, validated here so a run without them stops at once.
 */
export interface RehearsalEnvironment {
  readonly baseUrl: string;
  readonly credentialsFile: string;
  readonly reportFile: string;
  /** A local build has no backup sidecar: its health says `unknown`, which is then accepted. */
  readonly allowUnknownBackup: boolean;
}

const rehearsalEnvSchema = z.object({
  REHEARSAL_BASE_URL: z
    .string()
    .url()
    .transform((url) => url.replace(/\/+$/, "")),
  REHEARSAL_CREDENTIALS_FILE: z.string().min(1),
  REHEARSAL_REPORT_FILE: z.string().min(1),
  REHEARSAL_ALLOW_UNKNOWN_BACKUP: z.enum(["0", "1"]).default("0"),
});

export function readRehearsalEnvironment(
  source: Readonly<Record<string, string | undefined>> = process.env,
): RehearsalEnvironment {
  const parsed = rehearsalEnvSchema.safeParse(source);
  if (!parsed.success) {
    const names = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Run the rehearsal with \`pnpm rehearsal\` (missing or invalid: ${names}).`);
  }
  return {
    baseUrl: parsed.data.REHEARSAL_BASE_URL,
    credentialsFile: parsed.data.REHEARSAL_CREDENTIALS_FILE,
    reportFile: parsed.data.REHEARSAL_REPORT_FILE,
    allowUnknownBackup: parsed.data.REHEARSAL_ALLOW_UNKNOWN_BACKUP === "1",
  };
}
