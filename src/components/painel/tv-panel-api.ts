import { z } from "zod";

/*
 * The TV panel's API responses, validated where they enter the client (CODING_STANDARDS: Zod at
 * every boundary). A response that does not match is treated like a failed request.
 */

const painelCallItemSchema = z.object({
  id: z.string(),
  queueNumber: z.string(),
  fullDisplayName: z.string(),
  privacyDisplayName: z.string(),
  roomName: z.string(),
  status: z.enum(["CALLED", "IN_PROGRESS", "FINISHED"]),
  calledAt: z.string(),
});

export type PainelCallItem = z.infer<typeof painelCallItemSchema>;

/** `GET /api/v1/painel/calls`. */
export const painelCallsResponseSchema = z.object({
  data: z.object({
    dateBahia: z.string(),
    fullNamesAllowed: z.boolean(),
    currentCall: painelCallItemSchema.nullable(),
    recentCalls: z.array(painelCallItemSchema),
  }),
});

export type PainelCalls = z.infer<typeof painelCallsResponseSchema>["data"];

/** `POST /api/public/painel/pair`. */
export const pairRequestResponseSchema = z.object({
  data: z.object({ pairingCode: z.string(), expiresAt: z.string() }),
});

/** `GET /api/public/painel/status`. */
export const pairStatusResponseSchema = z.object({
  data: z.object({
    status: z.enum(["PAIRED", "PENDING", "REVOKED", "UNPAIRED"]),
    pairingCode: z.string().optional(),
    expiresAt: z.string().optional(),
  }),
});

const tvDeviceSchema = z.object({
  id: z.string(),
  label: z.string(),
  status: z.enum(["PENDING", "PAIRED", "REVOKED"]),
  pairedAt: z.string().nullable(),
  lastSeenAt: z.string().nullable(),
});

export type TvDevice = z.infer<typeof tvDeviceSchema>;

/** `GET /api/v1/tv-devices`. */
export const tvDeviceListResponseSchema = z.object({ data: z.array(tvDeviceSchema) });

/** `POST /api/v1/tv-devices`. */
export const tvDeviceResponseSchema = z.object({ data: tvDeviceSchema });

const apiErrorSchema = z.object({
  error: z.object({ message: z.string().trim().min(1) }),
});

/** The pt-BR message an API error carries, or `fallback` when it carries none. */
export function apiErrorMessage(payload: unknown, fallback: string): string {
  const parsed = apiErrorSchema.safeParse(payload);
  return parsed.success ? parsed.data.error.message : fallback;
}

/** The response body as JSON, or `null` when it is not JSON. */
export async function readJson(response: Response): Promise<unknown> {
  try {
    const body: unknown = await response.json();
    return body;
  } catch {
    return null;
  }
}
