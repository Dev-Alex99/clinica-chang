import { z } from "zod";

const apiErrorSchema = z.object({
  error: z
    .union([
      z.string(),
      z.object({
        code: z.string().optional(),
        message: z.string().optional(),
      }),
    ])
    .optional(),
  message: z.string().optional(),
});

/** pt-BR message from either API error shape (`{ error }` or `{ error: { message } }`), else `fallback`. */
export function extractApiErrorMessage(payload: unknown, fallback: string): string {
  const parsed = apiErrorSchema.safeParse(payload);
  if (parsed.success) {
    if (typeof parsed.data.error === "string" && parsed.data.error.trim().length > 0) {
      return parsed.data.error;
    }
    if (
      typeof parsed.data.error === "object" &&
      parsed.data.error.message !== undefined &&
      parsed.data.error.message.trim().length > 0
    ) {
      return parsed.data.error.message;
    }
    if (parsed.data.message !== undefined && parsed.data.message.trim().length > 0) {
      return parsed.data.message;
    }
  }
  return fallback;
}
