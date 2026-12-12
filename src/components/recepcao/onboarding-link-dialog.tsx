"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { formatPhoneInput } from "@/components/public/input-masks";
import { useActiveClinicName } from "@/components/layout/active-clinic";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { Field } from "@/components/ui/field";
import { CopyIcon, MessageIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { apiFetch } from "@/lib/client/api-fetch";
import { onboardingLinkMessage, whatsAppHref } from "@/lib/client/patient-messages";
import { parseApiError } from "./types";

const onboardingLinkCreatedResponseSchema = z.object({
  data: z.object({
    id: z.string(),
    token: z.string(),
    path: z.string(),
    expectedName: z.string().nullable(),
    expectedPhone: z.string().nullable(),
    expiresAt: z.string(),
  }),
});

type GeneratedOnboardingLink = z.infer<typeof onboardingLinkCreatedResponseSchema>["data"];

const LINK_CLASS =
  "inline-flex h-10 items-center justify-center gap-2 rounded-md bg-primary-600 px-4 text-sm " +
  "font-medium text-white hover:bg-primary-700 focus-visible:outline-2 " +
  "focus-visible:outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11";

/** The one-time link (24 h) the patient opens to fill in their own cadastro. */
export function OnboardingLinkDialog({ onClose }: { readonly onClose: () => void }) {
  const clinicName = useActiveClinicName();
  const formId = useId();
  const [expectedName, setExpectedName] = useState("");
  const [expectedPhone, setExpectedPhone] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generated, setGenerated] = useState<GeneratedOnboardingLink | null>(null);
  const [copied, setCopied] = useState(false);

  const url =
    generated === null
      ? ""
      : typeof window === "undefined"
        ? generated.path
        : `${window.location.origin}${generated.path}`;

  async function handleGenerate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isGenerating) return;
    setError(null);
    setCopied(false);
    setIsGenerating(true);
    try {
      const body: Record<string, string> = {};
      if (expectedName.trim().length > 0) body.expectedName = expectedName.trim();
      if (expectedPhone.trim().length > 0) body.expectedPhone = expectedPhone.trim();
      const response = await apiFetch("/api/v1/onboarding-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      const rawBody: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const parsed = parseApiError(rawBody, "Não foi possível gerar o link de pré-cadastro.");
        setError(parsed.fieldMessages[0] ?? parsed.message);
        return;
      }
      const parsed = onboardingLinkCreatedResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        setError("Não foi possível gerar o link de pré-cadastro. Tente de novo.");
        return;
      }
      setGenerated(parsed.data.data);
    } catch {
      setError("Não foi possível gerar o link. Verifique a conexão e tente de novo.");
    } finally {
      setIsGenerating(false);
    }
  }

  async function handleCopy(): Promise<void> {
    if (url.length === 0) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setError("Não foi possível copiar automaticamente. Selecione o link acima e copie.");
    }
  }

  const whatsApp = whatsAppHref(
    generated?.expectedPhone ?? expectedPhone,
    onboardingLinkMessage(clinicName, generated?.expectedName ?? "", url),
  );

  return (
    <DialogFrame
      title="Link de pré-cadastro"
      description="Uso único, válido por 24 horas: o paciente preenche os próprios dados."
      size="sm"
      busy={isGenerating}
      onClose={onClose}
      actions={
        generated === null ? (
          <>
            <Button data-dialog-dismiss onClick={onClose} disabled={isGenerating}>
              Cancelar
            </Button>
            <Button type="submit" form={formId} variant="primary" loading={isGenerating}>
              Gerar link
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setGenerated(null);
                setCopied(false);
                setError(null);
              }}
            >
              Gerar outro link
            </Button>
            <Button onClick={onClose}>Concluir</Button>
          </>
        )
      }
    >
      {generated === null ? (
        <form
          method="post"
          id={formId}
          noValidate
          onSubmit={(event) => {
            void handleGenerate(event);
          }}
          className="flex flex-col gap-4"
        >
          {error === null ? null : <InlineAlert tone="error">{error}</InlineAlert>}
          <Field label="Nome do paciente" hint="Opcional.">
            {(control) => (
              <input
                {...control}
                data-autofocus
                type="text"
                autoComplete="off"
                value={expectedName}
                onChange={(event) => setExpectedName(event.target.value)}
              />
            )}
          </Field>
          <Field label="WhatsApp" hint="Opcional: para enviar o link direto.">
            {(control) => (
              <input
                {...control}
                type="tel"
                inputMode="numeric"
                autoComplete="off"
                placeholder="(71) 99999-0000"
                value={expectedPhone}
                onChange={(event) => setExpectedPhone(formatPhoneInput(event.target.value))}
              />
            )}
          </Field>
        </form>
      ) : (
        <div className="flex flex-col gap-4">
          {error === null ? null : <InlineAlert tone="warning">{error}</InlineAlert>}
          <InlineAlert tone="success">Link gerado. Envie ao paciente.</InlineAlert>
          <Field label="Link de uso único">
            {(control) => (
              <input
                {...control}
                type="text"
                readOnly
                value={url}
                onFocus={(event) => event.currentTarget.select()}
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              icon={<CopyIcon />}
              onClick={() => {
                void handleCopy();
              }}
            >
              {copied ? "Link copiado" : "Copiar link"}
            </Button>
            <a href={whatsApp} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
              <MessageIcon />
              Enviar por WhatsApp
            </a>
          </div>
        </div>
      )}
    </DialogFrame>
  );
}
