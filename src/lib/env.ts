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

const clinicProfileSchema = z.object({
  name: z.preprocess(emptyToUndefined, z.string().trim().min(1).default("Clínica Chang")),
  address: z.preprocess(emptyToUndefined, z.string().trim().min(1).default("Salvador - BA")),
  phone: optionalTrimmedString,
  cnpj: optionalTrimmedString,
  cnes: optionalTrimmedString,
});

export type ClinicProfile = z.infer<typeof clinicProfileSchema>;

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_TIMEZONE: z.string().min(1).default("America/Bahia"),
  DATABASE_URL: z.string().url(),
  CLINIC_NAME: z.preprocess(emptyToUndefined, z.string().trim().min(1).default("Clínica Chang")),
  CLINIC_ADDRESS: z.preprocess(emptyToUndefined, z.string().trim().min(1).default("Salvador - BA")),
  CLINIC_PHONE: optionalTrimmedString,
  CLINIC_CNPJ: optionalTrimmedString,
  CLINIC_CNES: optionalTrimmedString,
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cachedEnv: ServerEnv | null = null;

export function getClinicProfile(): ClinicProfile {
  return clinicProfileSchema.parse({
    name: process.env.CLINIC_NAME,
    address: process.env.CLINIC_ADDRESS,
    phone: process.env.CLINIC_PHONE,
    cnpj: process.env.CLINIC_CNPJ,
    cnes: process.env.CLINIC_CNES,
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
    CLINIC_CNPJ: process.env.CLINIC_CNPJ,
    CLINIC_CNES: process.env.CLINIC_CNES,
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
