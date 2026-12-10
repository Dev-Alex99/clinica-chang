/** SQLSTATE of a PostgreSQL error, whether thrown directly or wrapped by Drizzle as `cause`. */
export function extractPgErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  if ("code" in error && typeof error.code === "string") {
    return error.code;
  }
  if ("cause" in error && typeof error.cause === "object" && error.cause !== null) {
    if ("code" in error.cause && typeof error.cause.code === "string") {
      return error.cause.code;
    }
  }
  return undefined;
}

/** Name of the constraint a PostgreSQL error names, whether thrown directly or wrapped by Drizzle as `cause`. */
export function extractPgConstraint(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  if ("constraint" in error && typeof error.constraint === "string") {
    return error.constraint;
  }
  if ("cause" in error) {
    return extractPgConstraint(error.cause);
  }
  return undefined;
}
