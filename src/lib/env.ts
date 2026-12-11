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

let cachedEnv: ServerEnv | null = null;

export function getServerEnv(): ServerEnv {
  if (cachedEnv !== null) {
    return cachedEnv;
  }

  const parsed = serverEnvSchema.safeParse({
    NODE_ENV: process.env.NODE_ENV,
    APP_TIMEZONE: process.env.APP_TIMEZONE,
    DATABASE_URL: process.env.DATABASE_URL,
  });

  if (!parsed.success) {
    const missingKeys = parsed.error.issues
      .map((issue) => issue.path.join("."))
      .join(", ");
    throw new Error(`Invalid or missing server environment variables: ${missingKeys}`);
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}
