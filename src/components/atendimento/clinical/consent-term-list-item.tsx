import { Button, ButtonLink } from "@/components/ui/button";
import { DocumentIcon } from "@/components/ui/icons";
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
    className: "border-warning-border bg-warning-bg text-warning-text",
  },
  SIGNED: {
    label: "Assinado",
    className: "border-success-border bg-success-bg text-success-text",
  },
  EXPIRED: {
    label: "Expirado",
    className: "border-neutral-300 bg-neutral-100 text-neutral-700",
  },
  BLOCKED: {
    label: "Bloqueado (identidade não confirmada)",
    className: "border-danger-border bg-danger-bg text-danger-text",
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
    <li className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${statusMeta.className}`}
          >
            {statusMeta.label}
          </span>
          <span className="text-xs tabular-nums text-neutral-600">
            {formatDateTimeBahia(referenceDate)}
          </span>
        </div>
        <p className="mt-1 truncate text-sm font-medium text-neutral-900">{consent.title}</p>
        {consent.status === "SIGNED" && consent.signerName !== null && (
          <p className="mt-0.5 truncate text-xs text-neutral-600">
            Assinado por {consent.signerName}
            {signerRoleSuffix}
          </p>
        )}
        {consent.status === "SIGNED" && consent.signerIdentityVerified === false && (
          <span className="mt-1 inline-flex rounded-full border border-warning-border bg-warning-bg px-2 py-0.5 text-xs font-medium text-warning-text">
            {UNVERIFIED_SIGNER_IDENTITY_LABEL}
          </span>
        )}
      </div>

      {consent.status === "SIGNED" && (
        <ButtonLink
          size="sm"
          target="external"
          icon={<DocumentIcon />}
          href={`/api/v1/consents/${encodeURIComponent(consent.id)}/pdf`}
        >
          PDF assinado
        </ButtonLink>
      )}

      {consent.status === "BLOCKED" && consent.isSuperseded && (
        <span className="shrink-0 text-xs text-neutral-600">Novo link gerado</span>
      )}

      {consent.status === "BLOCKED" && !consent.isSuperseded && (
        <Button
          size="sm"
          loading={isReissuing}
          onClick={() => {
            onReissue(consent.id);
          }}
        >
          Gerar novo link
        </Button>
      )}
    </li>
  );
}
