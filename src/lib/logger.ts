export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];

export const REDACTION_PLACEHOLDER = "[REDACTED]";
const REDACTED_CPF_PLACEHOLDER = "[REDACTED_CPF]";
const REDACTED_CNS_PLACEHOLDER = "[REDACTED_CNS]";

const MAX_REDACTION_DEPTH = 10;

/**
 * Normalized (lowercase, non-alphanumeric stripped) keys that MUST ALWAYS be
 * redacted before writing any log entry (LGPD / CFM / CFP compliance).
 */
const SENSITIVE_KEY_NAMES = new Set<string>([
  "cpf",
  "cns",
  "password",
  "passwordhash",
  "passwd",
  "secret",
  "token",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "sessiontoken",
  "authorization",
  "cookie",
  "fullname",
  "socialname",
  "mothername",
  "fathername",
  "patientname",
  "birthdate",
  "dateofbirth",
  "phone",
  "phonenumber",
  "whatsapp",
  "email",
  "address",
  "clinicalnotes",
  "subjective",
  "objective",
  "assessment",
  "plan",
  "psychologynotes",
  "sessionnotes",
  "psychologysummary",
  "diagnosis",
  "cid10",
  "pricktest",
  "reportcontent",
  "laudo",
  "prescription",
  "allergies",
]);

/**
 * Patterns for Brazilian personal health identifiers embedded in free-form strings.
 * Order matters: 15-digit CNS patterns are redacted before 11-digit CPF patterns.
 */
const FORMATTED_CNS_REGEX = /\b\d{3}\s\d{4}\s\d{4}\s\d{4}\b/g;
const RAW_CNS_REGEX = /(?<!\d)\d{15}(?!\d)/g;
const FORMATTED_CPF_REGEX = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g;
const RAW_CPF_REGEX = /(?<!\d)\d{11}(?!\d)/g;

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isSensitiveKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (SENSITIVE_KEY_NAMES.has(normalized)) {
    return true;
  }
  return (
    normalized.includes("password") ||
    normalized.includes("token") ||
    normalized.includes("secret")
  );
}

/**
 * Redacts raw or formatted CPF (11 digits) and CNS (15 digits) patterns inside a string.
 */
export function redactSensitivePatterns(input: string): string {
  return input
    .replace(FORMATTED_CNS_REGEX, REDACTED_CNS_PLACEHOLDER)
    .replace(RAW_CNS_REGEX, REDACTED_CNS_PLACEHOLDER)
    .replace(FORMATTED_CPF_REGEX, REDACTED_CPF_PLACEHOLDER)
    .replace(RAW_CPF_REGEX, REDACTED_CPF_PLACEHOLDER);
}

function redactValueInternal(
  value: unknown,
  seen: WeakSet<object>,
  depth: number,
): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === "string") {
    return redactSensitivePatterns(value);
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (typeof value === "bigint") {
    return redactSensitivePatterns(value.toString());
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (depth >= MAX_REDACTION_DEPTH) {
    return "[MAX_DEPTH]";
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactSensitivePatterns(value.message),
    };
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return "[CIRCULAR]";
    }
    seen.add(value);
    return value.map((item) => redactValueInternal(item, seen, depth + 1));
  }

  if (typeof value === "object") {
    if (seen.has(value)) {
      return "[CIRCULAR]";
    }
    seen.add(value);

    const sanitized: Record<string, unknown> = {};
    for (const [key, entryValue] of Object.entries(value)) {
      if (isSensitiveKey(key)) {
        sanitized[key] = REDACTION_PLACEHOLDER;
      } else {
        sanitized[key] = redactValueInternal(entryValue, seen, depth + 1);
      }
    }
    return sanitized;
  }

  return String(value);
}

/**
 * Deeply clones and redacts PII/PHI keys and CPF/CNS patterns from any log value.
 */
export function redactPii(value: unknown): unknown {
  return redactValueInternal(value, new WeakSet<object>(), 0);
}

function redactContextRecord(
  context: Record<string, unknown>,
): Record<string, unknown> {
  const seen = new WeakSet<object>();
  seen.add(context);

  const sanitized: Record<string, unknown> = {};
  for (const [key, entryValue] of Object.entries(context)) {
    if (isSensitiveKey(key)) {
      sanitized[key] = REDACTION_PLACEHOLDER;
    } else {
      sanitized[key] = redactValueInternal(entryValue, seen, 1);
    }
  }
  return sanitized;
}

export interface LogEntry {
  readonly timestamp: string;
  readonly level: LogLevel;
  readonly message: string;
  readonly context?: Record<string, unknown>;
}

export interface LoggerWriter {
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
}

export interface LoggerOptions {
  readonly writer?: LoggerWriter;
  readonly now?: () => Date;
}

export interface Logger {
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

const defaultWriter: LoggerWriter = {
  stdout: (line: string) => {
    process.stdout.write(line);
  },
  stderr: (line: string) => {
    process.stderr.write(line);
  },
};

/**
 * Creates a structured JSON logger that writes directly to stdout/stderr
 * (avoiding console.*) and redacts all PII/PHI keys and CPF/CNS patterns.
 */
export function createLogger(options?: LoggerOptions): Logger {
  const writer = options?.writer ?? defaultWriter;
  const now = options?.now ?? (() => new Date());

  const write = (
    level: LogLevel,
    message: string,
    context?: Record<string, unknown>,
  ): void => {
    const sanitizedMessage = redactSensitivePatterns(message);
    const entry: LogEntry =
      context !== undefined
        ? {
            timestamp: now().toISOString(),
            level,
            message: sanitizedMessage,
            context: redactContextRecord(context),
          }
        : {
            timestamp: now().toISOString(),
            level,
            message: sanitizedMessage,
          };

    const line = `${JSON.stringify(entry)}\n`;
    if (level === "error") {
      writer.stderr(line);
    } else {
      writer.stdout(line);
    }
  };

  return {
    debug: (message, context) => write("debug", message, context),
    info: (message, context) => write("info", message, context),
    warn: (message, context) => write("warn", message, context),
    error: (message, context) => write("error", message, context),
  };
}

export const logger: Logger = createLogger();
