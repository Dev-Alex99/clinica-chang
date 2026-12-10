import { z } from "zod";

function emptyToUndefined(value: unknown): unknown {
  if (typeof value === "string" && value.trim().length === 0) {
    return undefined;
  }
  return value;
}

const optionalTrimmedString = z.preprocess(
  emptyToUndefined,
  z.string().trim().min(1).optional(),
);

const DEFAULT_CLINIC_NAME = "Clínica Chang";
const DEFAULT_CLINIC_ADDRESS =
  "Rua Roque Reinaldo, nº 11 - Bairro Ruy Falcão - Pau Brasil - BA - CEP 45890-000";
const DEFAULT_CLINIC_CNPJ = "51.534.778/0001-11";
const DEFAULT_CLINIC_CITY = "Pau Brasil/BA";

const clinicProfileSchema = z.object({
  name: z.preprocess(emptyToUndefined, z.string().trim().min(1).default(DEFAULT_CLINIC_NAME)),
  address: z.preprocess(emptyToUndefined, z.string().trim().min(1).default(DEFAULT_CLINIC_ADDRESS)),
  phone: optionalTrimmedString,
  email: optionalTrimmedString,
  cnpj: z.preprocess(emptyToUndefined, z.string().trim().min(1).default(DEFAULT_CLINIC_CNPJ)),
  cnes: optionalTrimmedString,
  city: z.preprocess(emptyToUndefined, z.string().trim().min(1).default(DEFAULT_CLINIC_CITY)),
});

export type ClinicProfile = z.infer<typeof clinicProfileSchema>;

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_TIMEZONE: z.string().min(1).default("America/Bahia"),
  DATABASE_URL: z.string().url(),
  CLINIC_NAME: z.preprocess(emptyToUndefined, z.string().trim().min(1).default(DEFAULT_CLINIC_NAME)),
  CLINIC_ADDRESS: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default(DEFAULT_CLINIC_ADDRESS),
  ),
  CLINIC_PHONE: optionalTrimmedString,
  CLINIC_EMAIL: optionalTrimmedString,
  CLINIC_CNPJ: z.preprocess(emptyToUndefined, z.string().trim().min(1).default(DEFAULT_CLINIC_CNPJ)),
  CLINIC_CNES: optionalTrimmedString,
  CLINIC_CITY: z.preprocess(emptyToUndefined, z.string().trim().min(1).default(DEFAULT_CLINIC_CITY)),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

/** Placeholder until the platform's final name is decided. */
const DEFAULT_PLATFORM_NAME = "Clínica Chang";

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

export function getClinicProfile(): ClinicProfile {
  return clinicProfileSchema.parse({
    name: process.env.CLINIC_NAME,
    address: process.env.CLINIC_ADDRESS,
    phone: process.env.CLINIC_PHONE,
    email: process.env.CLINIC_EMAIL,
    cnpj: process.env.CLINIC_CNPJ,
    cnes: process.env.CLINIC_CNES,
    city: process.env.CLINIC_CITY,
  });
}

export function getServerEnv(): ServerEnv {
  if (cachedEnv !== null) {
    return cachedEnv;
  }

  const parsed = serverEnvSchema.safeParse({
    NODE_ENV: process.env.NODE_ENV,
    APP_TIMEZONE: process.env.APP_TIMEZONE,
    DATABASE_URL: process.env.DATABASE_URL,
    CLINIC_NAME: process.env.CLINIC_NAME,
    CLINIC_ADDRESS: process.env.CLINIC_ADDRESS,
    CLINIC_PHONE: process.env.CLINIC_PHONE,
    CLINIC_EMAIL: process.env.CLINIC_EMAIL,
    CLINIC_CNPJ: process.env.CLINIC_CNPJ,
    CLINIC_CNES: process.env.CLINIC_CNES,
    CLINIC_CITY: process.env.CLINIC_CITY,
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
