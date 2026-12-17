import { z } from "zod";

/** The 422 message of a signature request that does not say which version was reviewed. */
export const SIGN_REQUEST_VALIDATION_MESSAGE =
  "Não foi possível confirmar a versão revisada. Recarregue a página e assine novamente.";

/**
 * Body of `POST /api/v1/clinical-records/:id/sign` and `POST /api/v1/psychology-records/:id/sign`:
 * the draft's `updatedAt` the professional reviewed. It is required, so no client can sign without
 * pinning the version; the service refuses with 409 when the draft changed since (ticket
 * fiabilidad/02).
 */
const signRequestSchema = z.object({
  expectedUpdatedAt: z.string().datetime(),
});

export type SignRequest = z.infer<typeof signRequestSchema>;

/** Reads and validates a signature request; a missing or malformed body throws a `ZodError` (422). */
export async function readSignRequest(request: Request): Promise<SignRequest> {
  const body: unknown = await request.json().catch(() => null);
  return signRequestSchema.parse(body);
}
