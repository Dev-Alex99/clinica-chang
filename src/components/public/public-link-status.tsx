"use client";

import { useId } from "react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  AlertCircleIcon,
  CheckCircleIcon,
  ClockIcon,
  LinkIcon,
  LockIcon,
  RotateCcwIcon,
} from "@/components/ui/icons";

/**
 * Why a link sent to a patient (pré-cadastro, documento, termo) cannot show its page. The three
 * pages share this vocabulary so the same situation always looks and reads the same.
 */
export type PublicLinkProblem =
  "invalid" | "expired" | "used" | "signed" | "blocked" | "unavailable" | "rate-limited" | "failed";

/** Which page the link opens: the next step names what to ask the clinic for. */
export type PublicLinkSubject = "cadastro" | "documento" | "termo";

const PROBLEM_BY_CODE: Readonly<Record<string, PublicLinkProblem>> = {
  ONBOARDING_LINK_NOT_FOUND: "invalid",
  ONBOARDING_LINK_USED: "used",
  ONBOARDING_LINK_EXPIRED: "expired",
  CONSENT_TERM_NOT_FOUND: "invalid",
  CONSENT_TERM_ALREADY_SIGNED: "signed",
  CONSENT_TERM_EXPIRED: "expired",
  CONSENT_TERM_BLOCKED: "blocked",
  DOCUMENT_SHARE_UNAVAILABLE: "unavailable",
  RATE_LIMITED: "rate-limited",
};

/** Maps a public API error (`status` 0 when the request never reached the server) to a problem. */
export function problemFromApiError(status: number, code: string): PublicLinkProblem {
  const known = PROBLEM_BY_CODE[code];
  if (known !== undefined) return known;
  if (status === 0 || status >= 500) return "failed";
  if (status === 429) return "rate-limited";
  return "invalid";
}

type Tone = "neutral" | "done";

interface ProblemCopy {
  readonly tone: Tone;
  readonly icon: ReactNode;
  readonly title: (subject: PublicLinkSubject) => string;
  readonly explanation: string;
  readonly nextStep: (subject: PublicLinkSubject) => string;
  /** Whether loading the page again can succeed. */
  readonly retryable: boolean;
}

const ASK_FOR_A_NEW_LINK: Readonly<Record<PublicLinkSubject, string>> = {
  cadastro: "Peça um novo link à recepção da clínica ou faça seu cadastro ao chegar.",
  documento: "Peça um novo envio do documento à recepção da clínica.",
  termo: "Peça um novo link de assinatura à recepção ou ao profissional responsável.",
};

const askForANewLink = (subject: PublicLinkSubject): string => ASK_FOR_A_NEW_LINK[subject];

const COPY: Readonly<Record<PublicLinkProblem, ProblemCopy>> = {
  invalid: {
    tone: "neutral",
    icon: <LinkIcon size="lg" />,
    title: () => "Link não encontrado",
    explanation:
      "O endereço pode estar incompleto ou ter sido substituído por um link mais recente.",
    nextStep: askForANewLink,
    retryable: false,
  },
  expired: {
    tone: "neutral",
    icon: <ClockIcon size="lg" />,
    title: () => "Link expirado",
    explanation: "Por segurança, os links valem por tempo limitado.",
    nextStep: askForANewLink,
    retryable: false,
  },
  unavailable: {
    tone: "neutral",
    icon: <LockIcon size="lg" />,
    title: () => "Documento indisponível",
    explanation: "Este link expirou, foi revogado ou atingiu o limite de tentativas.",
    nextStep: askForANewLink,
    retryable: false,
  },
  blocked: {
    tone: "neutral",
    icon: <LockIcon size="lg" />,
    title: (subject) => (subject === "termo" ? "Termo bloqueado" : "Link bloqueado"),
    explanation: "Por segurança, este link não aceita novas tentativas.",
    nextStep: askForANewLink,
    retryable: false,
  },
  used: {
    tone: "done",
    icon: <CheckCircleIcon size="lg" />,
    title: () => "Pré-cadastro já enviado",
    explanation: "Este link já foi usado para enviar um pré-cadastro.",
    nextStep: () =>
      "Basta informar seu nome na recepção ao chegar. Se algum dado mudou, avise a recepção.",
    retryable: false,
  },
  signed: {
    tone: "done",
    icon: <CheckCircleIcon size="lg" />,
    title: () => "Este termo já foi assinado",
    explanation: "A assinatura já foi registrada no seu prontuário.",
    nextStep: () => "Não é necessário assinar novamente.",
    retryable: false,
  },
  "rate-limited": {
    tone: "neutral",
    icon: <ClockIcon size="lg" />,
    title: () => "Muitas tentativas",
    explanation: "Aguarde alguns minutos antes de tentar de novo.",
    nextStep: () => "Se o problema continuar, fale com a recepção da clínica.",
    retryable: true,
  },
  failed: {
    tone: "neutral",
    icon: <AlertCircleIcon size="lg" />,
    title: () => "Não foi possível abrir a página",
    explanation: "A conexão falhou ou o servidor não respondeu.",
    nextStep: () => "Verifique sua internet e tente novamente.",
    retryable: true,
  },
};

const TONE_CLASS: Readonly<Record<Tone, string>> = {
  neutral: "bg-neutral-100 text-neutral-700",
  done: "bg-success-bg text-success-text",
};

export interface PublicLinkStatusProps {
  readonly subject: PublicLinkSubject;
  readonly problem: PublicLinkProblem;
  /** The server's pt-BR explanation, when it gave one; otherwise the problem's own. */
  readonly message?: string | undefined;
  /** Loads the page again; offered only for problems that a new attempt can solve. */
  readonly onRetry?: (() => void) | undefined;
}

/**
 * The one way the public pages say a link cannot be used: an icon, what happened (the page's
 * h1), why, and what the patient can do next. Never red: an expired link is not a danger.
 */
export function PublicLinkStatus({ subject, problem, message, onRetry }: PublicLinkStatusProps) {
  const titleId = useId();
  const copy = COPY[problem];
  const title = copy.title(subject);
  const explanation =
    message !== undefined && message.trim().length > 0 ? message : copy.explanation;

  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col items-start gap-4 rounded-lg border border-neutral-200 bg-white p-6 sm:p-8"
    >
      <span
        className={`inline-flex h-11 w-11 items-center justify-center rounded-full ${TONE_CLASS[copy.tone]}`}
      >
        {copy.icon}
      </span>
      <div className="flex flex-col gap-2">
        <h1 id={titleId} className="text-2xl font-semibold text-neutral-900">
          {title}
        </h1>
        <p className="text-base text-neutral-700">{explanation}</p>
      </div>
      <p className="w-full border-t border-neutral-200 pt-4 text-sm text-neutral-700">
        {copy.nextStep(subject)}
      </p>
      {copy.retryable && onRetry !== undefined ? (
        <Button variant="primary" icon={<RotateCcwIcon />} onClick={onRetry}>
          Tentar novamente
        </Button>
      ) : null}
    </section>
  );
}
