import { z } from "zod";

function emptyToUndefined(value: unknown): unknown {
  if (typeof value === "string" && value.trim().length === 0) {
    return undefined;
  }
  return value;
}

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_TIMEZONE: z.string().min(1).default("America/Bahia"),
  DATABASE_URL: z.string().url(),
  /**
   * Connections the process's pool may open. The E2E server of each worktree lowers it, so parallel
   * worktrees stay within the server's `max_connections` (env/03).
   */
  DATABASE_POOL_MAX: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(50).default(10),
  ),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

/** The platform's name (each clinic, such as Clínica Chang, is a tenant with its own name). */
const DEFAULT_PLATFORM_NAME = "CuraDesk";

const platformNameSchema = z.preprocess(
  emptyToUndefined,
  z.string().trim().min(1).max(80).default(DEFAULT_PLATFORM_NAME),
);

/**
 * Name of the platform itself, shown where no clinic is chosen yet (login, clinic picker).
 * Clinic screens show the clinic's own name instead. Configured with `PLATFORM_NAME`.
 */
export function getPlatformName(): string {
  const parsed = platformNameSchema.safeParse(process.env.PLATFORM_NAME);
  if (!parsed.success) {
    throw new Error("Invalid server environment variable: PLATFORM_NAME");
  }
  return parsed.data;
}

/** The platform's own privacy contact, as operator of the clinics' data (LGPD art. 5, VII). */
const DEFAULT_PLATFORM_PRIVACY_EMAIL = "privacidade@curadesk.com.br";

const platformPrivacyEmailSchema = z.preprocess(
  emptyToUndefined,
  z.string().trim().toLowerCase().email().max(160).default(DEFAULT_PLATFORM_PRIVACY_EMAIL),
);

/**
 * E-mail where the platform answers privacy questions as the clinics' operator, shown on the
 * `/privacidade` page. Configured with `PLATFORM_PRIVACY_EMAIL`.
 */
export function getPlatformPrivacyEmail(
  source: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const parsed = platformPrivacyEmailSchema.safeParse(source.PLATFORM_PRIVACY_EMAIL);
  if (!parsed.success) {
    throw new Error("Invalid server environment variable: PLATFORM_PRIVACY_EMAIL");
  }
  return parsed.data;
}

let cachedEnv: ServerEnv | null = null;

/** The server settings read from `source`; throws naming the invalid or missing variables. */
export function parseServerEnv(source: Readonly<Record<string, string | undefined>>): ServerEnv {
  const parsed = serverEnvSchema.safeParse({
    NODE_ENV: source.NODE_ENV,
    APP_TIMEZONE: source.APP_TIMEZONE,
    DATABASE_URL: source.DATABASE_URL,
    DATABASE_POOL_MAX: source.DATABASE_POOL_MAX,
  });

  if (!parsed.success) {
    const missingKeys = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid or missing server environment variables: ${missingKeys}`);
  }
  return parsed.data;
}

export function getServerEnv(): ServerEnv {
  if (cachedEnv === null) {
    cachedEnv = parseServerEnv(process.env);
  }
  return cachedEnv;
}
