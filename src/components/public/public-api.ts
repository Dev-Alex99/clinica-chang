import { z } from "zod";

/** The `{ error }` body every public endpoint answers with when it refuses a request. */
export interface PublicApiError {
  /** HTTP status; 0 when the request never reached the server. */
  readonly status: number;
  readonly code: string;
  /** pt-BR, safe to show to the patient. */
  readonly message: string;
  /** Field-level messages of a validation error, keyed by the field's name. */
  readonly details: readonly { readonly path: string; readonly message: string }[];
}

const errorBodySchema = z.object({
  error: z.object({
    code: z.string().optional(),
    message: z.string().optional(),
    details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  }),
});

/** Reads a failed response's JSON body into a {@link PublicApiError}, with `fallback` as message. */
export function parsePublicApiError(
  status: number,
  payload: unknown,
  fallback: string,
): PublicApiError {
  const parsed = errorBodySchema.safeParse(payload);
  if (!parsed.success) {
    return { status, code: "UNKNOWN_ERROR", message: fallback, details: [] };
  }
  const { code, message, details } = parsed.data.error;
  return {
    status,
    code: code ?? "UNKNOWN_ERROR",
    message: message !== undefined && message.trim().length > 0 ? message : fallback,
    details: details ?? [],
  };
}

/** The error a request that never got an answer stands for. */
export const NETWORK_ERROR: PublicApiError = {
  status: 0,
  code: "NETWORK_ERROR",
  message: "Não foi possível conectar ao servidor. Verifique sua internet e tente novamente.",
  details: [],
};

/** Reads a response body as JSON, or `null` when it has none. */
export async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** Whether a fetch failed because the page aborted it (unmount, new token). */
export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}
