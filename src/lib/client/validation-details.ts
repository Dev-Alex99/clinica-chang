import { z } from "zod";

/** Field errors keyed by the control's `name`, which is the path the API validates. */
export type FieldErrors = Readonly<Record<string, string>>;

const detailsSchema = z.array(z.object({ path: z.string(), message: z.string() }));

/** `{ error: { details } }` (the app's envelope) or `{ errors }` (problem+json). */
const validationBodySchema = z.union([
  z.object({ error: z.object({ details: detailsSchema }) }),
  z.object({ errors: detailsSchema }),
]);

/**
 * The per-field messages of a 422 answer (`details[].path` → message, the first one per path),
 * so a `Form` can mark and focus the fields the server refused. Anything else gives no errors.
 */
export function fieldErrorsFromApiError(body: unknown): FieldErrors {
  const parsed = validationBodySchema.safeParse(body);
  if (!parsed.success) return {};
  const details = "error" in parsed.data ? parsed.data.error.details : parsed.data.errors;
  const errors: Record<string, string> = {};
  for (const { path, message } of details) {
    if (path.length > 0 && errors[path] === undefined) errors[path] = message;
  }
  return errors;
}
