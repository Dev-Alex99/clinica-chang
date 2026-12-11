import type { ConsentTermListStatus } from "@/lib/consents/consent-term-status";
import {
  CONSENT_SIGNER_ROLE_LABELS,
  UNVERIFIED_SIGNER_IDENTITY_LABEL,
} from "@/lib/consents/consent-signer-labels";
import type { ConsentTermDto } from "./api-schemas";
import { formatDateTimeBahia } from "./types";

const CONSENT_STATUS_META: Readonly<
  Record<ConsentTermListStatus, { readonly label: string; readonly className: string }>
> = {
  PENDING: {
    label: "Pendente",
    className: "border-warning-300 bg-warning-50 text-warning-900",
  },
  SIGNED: {
    label: "Assinado",
    className: "border-success-300 bg-success-50 text-success-900",
  },
  EXPIRED: {
    label: "Expirado",
    className: "border-neutral-300 bg-neutral-100 text-neutral-700",
  },
  BLOCKED: {
    label: "Bloqueado (identidade não confirmada)",
    className: "border-danger-300 bg-danger-50 text-danger-900",
  },
};

interface ConsentTermListItemProps {
  readonly consent: ConsentTermDto;
  /** Requests a new signing link for a blocked term; the blocked term itself stays unchanged. */
  readonly onReissue: (consentId: string) => void;
  readonly isReissuing: boolean;
}

/**
 * One TCLE in the patient's consent list: status, signer and, once signed, the PDF link.
 * A term blocked by failed identity checks offers "Gerar novo link" instead, until a newer term
 * replaces it.
 */
export function ConsentTermListItem({ consent, onReissue, isReissuing }: ConsentTermListItemProps) {
  const statusMeta = CONSENT_STATUS_META[consent.status];
  const referenceDate =
    consent.status === "SIGNED" && consent.signedAt !== null ? consent.signedAt : consent.createdAt;
  const signerRoleSuffix =
    consent.signerRole === null ? "" : ` (${CONSENT_SIGNER_ROLE_LABELS[consent.signerRole]})`;

  return (
    <li className="flex items-start justify-between gap-2 rounded-xl border border-neutral-200 bg-neutral-50/70 p-2.5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusMeta.className}`}
          >
            {statusMeta.label}
          </span>
          <span className="text-[10px] tabular-nums text-neutral-900/70">
            {formatDateTimeBahia(referenceDate)}
          </span>
        </div>
        <p className="mt-1 truncate text-xs font-bold text-neutral-900">{consent.title}</p>
        {consent.status === "SIGNED" && consent.signerName !== null && (
          <p className="mt-0.5 truncate text-[11px] text-neutral-900/75">
            Assinado por {consent.signerName}
            {signerRoleSuffix}
          </p>
        )}
        {consent.status === "SIGNED" && consent.signerIdentityVerified === false && (
          <span className="mt-1 inline-flex rounded-full border border-warning-300 bg-warning-50 px-2 py-0.5 text-[10px] font-semibold text-warning-900">
            {UNVERIFIED_SIGNER_IDENTITY_LABEL}
          </span>
        )}
      </div>

      {consent.status === "SIGNED" && (
        <a
          href={`/api/v1/consents/${encodeURIComponent(consent.id)}/pdf`}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 rounded-lg bg-primary-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-2xs transition-colors hover:bg-primary-700"
        >
          PDF Assinado
        </a>
      )}

      {consent.status === "BLOCKED" && consent.isSuperseded && (
        <span className="shrink-0 text-[11px] font-semibold text-neutral-900/70">
          Novo link gerado
        </span>
      )}

      {consent.status === "BLOCKED" && !consent.isSuperseded && (
        <button
          type="button"
          disabled={isReissuing}
          onClick={() => {
            onReissue(consent.id);
          }}
          className="shrink-0 rounded-lg bg-primary-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-2xs transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-55"
        >
          {isReissuing ? "Gerando novo link..." : "Gerar novo link"}
        </button>
      )}
    </li>
  );
}
