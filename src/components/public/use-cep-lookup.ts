"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { stripNonDigits } from "@/lib/validators/br";
import { isAbortError, parsePublicApiError, readJson } from "./public-api";
import { timedFetch } from "@/lib/client/timed-fetch";

const cepResponseSchema = z.object({
  street: z.string(),
  neighborhood: z.string(),
  city: z.string(),
  uf: z.string(),
  ibgeCode: z.string(),
});

export type CepAddress = z.infer<typeof cepResponseSchema>;

export type CepLookupState = "idle" | "loading" | "found" | "error";

export interface CepLookup {
  readonly state: CepLookupState;
  /** What the lookup found or why it failed, for the CEP field's status line. */
  readonly message: string | null;
}

/**
 * Looks the address up once the CEP has its 8 digits, and hands it to `onFound`. A failed
 * lookup only says so: the patient can always type the address.
 */
export function useCepLookup(cep: string, onFound: (address: CepAddress) => void): CepLookup {
  const [lookup, setLookup] = useState<CepLookup>({ state: "idle", message: null });
  const lastLookedUpRef = useRef("");
  const onFoundRef = useRef(onFound);

  useEffect(() => {
    onFoundRef.current = onFound;
  }, [onFound]);

  useEffect(() => {
    const digits = stripNonDigits(cep);
    if (digits.length !== 8) {
      if (digits.length < 8) {
        lastLookedUpRef.current = "";
        setLookup({ state: "idle", message: null });
      }
      return;
    }
    if (lastLookedUpRef.current === digits) return;
    lastLookedUpRef.current = digits;

    const controller = new AbortController();
    let settled = false;
    setLookup({ state: "loading", message: null });

    async function run(): Promise<void> {
      try {
        await lookUp();
      } finally {
        settled = true;
      }
    }

    async function lookUp(): Promise<void> {
      try {
        const response = await timedFetch(`/api/public/cep/${encodeURIComponent(digits)}`, {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = await readJson(response);
        if (!response.ok) {
          setLookup({
            state: "error",
            message: parsePublicApiError(
              response.status,
              payload,
              "CEP não encontrado. Você pode preencher o endereço manualmente.",
            ).message,
          });
          return;
        }
        const parsed = cepResponseSchema.safeParse(payload);
        if (!parsed.success) {
          setLookup({
            state: "error",
            message: "Não foi possível consultar o CEP. Preencha o endereço manualmente.",
          });
          return;
        }
        onFoundRef.current(parsed.data);
        setLookup({ state: "found", message: "Endereço preenchido automaticamente." });
      } catch (error: unknown) {
        if (isAbortError(error)) return;
        setLookup({
          state: "error",
          message: "Consulta de CEP indisponível no momento. Preencha o endereço manualmente.",
        });
      }
    }

    void run();
    return () => {
      controller.abort();
      // An aborted lookup did not happen: the same CEP must be looked up again.
      if (!settled) lastLookedUpRef.current = "";
    };
  }, [cep]);

  return lookup;
}
