import { z } from "zod";

/**
 * `POST /api/auth/login` with the right password for an account that has a second factor: a 200
 * that names the next step of the login, not an error (F15). The browser logs every 4xx in the
 * console, and asking for the code is part of a normal login.
 */
export const LOGIN_SECOND_FACTOR_STEP = { step: "MFA" } as const;

export const loginSecondFactorStepSchema = z.object({ step: z.literal("MFA") });
