import { z } from "zod";
import { loginSecondFactorStepSchema } from "@/lib/auth/login-step";
import { getActiveClinicId } from "./clinic-context";
import { timedFetch } from "./timed-fetch";

const loginErrorSchema = z.object({ error: z.string(), code: z.string().optional() });
const loginSuccessSchema = z.object({ actor: z.object({ userId: z.string() }) });

export type SignInAgainResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly message: string;
      /** The password was accepted; ask for the authenticator (or recovery) code and resend. */
      readonly secondFactorRequired?: true;
    };

/** Second factor to send with the credentials once the server asked for it. */
export type SignInSecondFactor = { readonly totpCode: string } | { readonly recoveryCode: string };

/**
 * Re-authenticates in place. Rejects a different account so that text typed by one
 * user is never saved under another user's identity.
 */
export async function signInAgain(
  identifier: string,
  password: string,
  expectedUserId: string,
  secondFactor?: SignInSecondFactor,
): Promise<SignInAgainResult> {
  const clinicId = getActiveClinicId();
  try {
    const response = await timedFetch("/api/auth/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      // Keep the clinic this tab works in, so its unsaved work is still saved there.
      body: JSON.stringify({
        identifier,
        password,
        ...secondFactor,
        ...(clinicId !== null ? { clinicId } : {}),
      }),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const parsedError = loginErrorSchema.safeParse(body);
      return {
        ok: false,
        message: parsedError.success
          ? parsedError.data.error
          : "Não foi possível autenticar no momento. Tente novamente.",
      };
    }
    if (loginSecondFactorStepSchema.safeParse(body).success) {
      return {
        ok: false,
        message: "Informe o código do aplicativo autenticador.",
        secondFactorRequired: true,
      };
    }
    const parsed = loginSuccessSchema.safeParse(body);
    if (!parsed.success) {
      return { ok: false, message: "Resposta inesperada do servidor ao autenticar." };
    }
    if (parsed.data.actor.userId !== expectedUserId) {
      await timedFetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
      return {
        ok: false,
        message: "Entre com a mesma conta desta tela para não perder o que foi digitado.",
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, message: "Erro de conexão com o servidor. Verifique sua rede." };
  }
}
