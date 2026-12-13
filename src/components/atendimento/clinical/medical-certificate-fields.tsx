"use client";

import { useEffect, useState } from "react";
import { DateField, TimeField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/field";
import { CERTIFICATE_KIND_OPTIONS } from "./certificate-kind-options";
import type { MedicalCertificateKindValue } from "./certificate-kind-options";
import { readOptionalBoolean, readOptionalString } from "./prescription-draft";

/** The Atestado Médico being written (CFM Res. 2.381/2024): its kind, dates and CID-10. */
export interface MedicalCertificateDraft {
  readonly kind: MedicalCertificateKindValue;
  /** A Declaração de Comparecimento never carries a CID-10. */
  readonly selectKind: (kind: MedicalCertificateKindValue) => void;
  readonly startDate: string;
  readonly daysOff: string;
  readonly attendanceDate: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly companionName: string;
  readonly companionCpf: string;
  readonly purpose: string;
  readonly includeCid10: boolean;
  readonly cid10Code: string;
  readonly set: (change: Partial<CertificateText>) => void;
  readonly setIncludeCid10: (value: boolean) => void;
  readonly hasInput: boolean;
  /** Why the certificate cannot be issued yet, or null. */
  readonly validationError: () => string | null;
  /** The fields the document request carries for the chosen kind. */
  readonly payloadFields: () => Readonly<Record<string, unknown>>;
  readonly templateContent: () => Readonly<Record<string, unknown>>;
  readonly applyTemplate: (content: Readonly<Record<string, unknown>>) => void;
  /** Clears what belongs to one patient visit; the kind, days off and CID-10 code stay. */
  readonly reset: () => void;
}

interface CertificateText {
  readonly startDate: string;
  readonly daysOff: string;
  readonly attendanceDate: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly companionName: string;
  readonly companionCpf: string;
  readonly purpose: string;
  readonly cid10Code: string;
}

const EMPTY_VISIT_TEXT = {
  startDate: "",
  attendanceDate: "",
  startTime: "",
  endTime: "",
  companionName: "",
  companionCpf: "",
  purpose: "",
} as const;

function isCertificateKind(value: string | null): value is MedicalCertificateKindValue {
  return CERTIFICATE_KIND_OPTIONS.some((option) => option.value === value);
}

const hasDaysOff = (kind: MedicalCertificateKindValue): boolean =>
  kind === "AFASTAMENTO" || kind === "ACOMPANHAMENTO";
const hasAttendance = (kind: MedicalCertificateKindValue): boolean =>
  kind === "COMPARECIMENTO" || kind === "ACOMPANHAMENTO";

/** Keeps only the non-empty trimmed values. */
function filled(fields: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(fields)
      .map(([key, value]) => [key, value.trim()] as const)
      .filter(([, value]) => value.length > 0),
  );
}

export function useMedicalCertificateDraft(
  primaryCid10Code: string | null,
): MedicalCertificateDraft {
  const [kind, setKind] = useState<MedicalCertificateKindValue>("AFASTAMENTO");
  const [text, setText] = useState<CertificateText>({
    ...EMPTY_VISIT_TEXT,
    daysOff: "1",
    cid10Code: primaryCid10Code ?? "",
  });
  const [includeCid10, setIncludeCid10] = useState(false);

  // The encounter's main diagnosis fills the code once it is known, unless one was typed.
  useEffect(() => {
    if (primaryCid10Code !== null) {
      setText((prev) =>
        prev.cid10Code.trim().length === 0 ? { ...prev, cid10Code: primaryCid10Code } : prev,
      );
    }
  }, [primaryCid10Code, text.cid10Code]);

  const cidAllowed = kind !== "COMPARECIMENTO";

  return {
    kind,
    ...text,
    includeCid10,
    selectKind: (next) => {
      setKind(next);
      if (next === "COMPARECIMENTO") setIncludeCid10(false);
    },
    set: (change) => {
      setText((prev) => ({ ...prev, ...change }));
    },
    setIncludeCid10,
    hasInput: [
      text.startDate,
      text.attendanceDate,
      text.startTime,
      text.endTime,
      text.companionName,
      text.companionCpf,
      text.purpose,
    ].some((value) => value.trim().length > 0),
    validationError: () =>
      cidAllowed && includeCid10 && text.cid10Code.trim().length === 0
        ? "Informe o código CID-10 quando a inclusão estiver autorizada pelo paciente (Resolução CFM nº 2.381/2024)."
        : null,
    payloadFields: () => {
      const parsedDays = Number.parseInt(text.daysOff, 10);
      const cid = text.cid10Code.trim().toUpperCase();
      return {
        certificateKind: kind,
        ...(hasDaysOff(kind) && Number.isFinite(parsedDays) && parsedDays >= 1
          ? { daysOff: parsedDays }
          : {}),
        ...(hasDaysOff(kind) ? filled({ startDate: text.startDate }) : {}),
        ...(hasAttendance(kind)
          ? filled({
              attendanceDate: text.attendanceDate,
              startTime: text.startTime,
              endTime: text.endTime,
            })
          : {}),
        ...(kind === "ACOMPANHAMENTO"
          ? filled({ companionName: text.companionName, companionCpf: text.companionCpf })
          : {}),
        ...filled({ purpose: text.purpose }),
        ...(cidAllowed ? { includeCid10 } : {}),
        ...(cidAllowed && includeCid10 && cid.length > 0 ? { cid10Code: cid } : {}),
      };
    },
    templateContent: () => ({
      certificateKind: kind,
      daysOff: text.daysOff,
      purpose: text.purpose.trim(),
      includeCid10: cidAllowed ? includeCid10 : false,
    }),
    applyTemplate: (content) => {
      const savedKind = readOptionalString(content, "certificateKind");
      if (isCertificateKind(savedKind)) setKind(savedKind);
      const savedDaysOff = readOptionalString(content, "daysOff");
      const savedPurpose = readOptionalString(content, "purpose");
      setText((prev) => ({
        ...prev,
        ...(savedDaysOff === null ? {} : { daysOff: savedDaysOff }),
        ...(savedPurpose === null ? {} : { purpose: savedPurpose }),
      }));
      const savedIncludeCid = readOptionalBoolean(content, "includeCid10");
      if (savedIncludeCid !== null) {
        setIncludeCid10(savedKind === "COMPARECIMENTO" ? false : savedIncludeCid);
      }
    },
    reset: () => {
      setText((prev) => ({ ...prev, ...EMPTY_VISIT_TEXT }));
      setIncludeCid10(false);
    },
  };
}

interface MedicalCertificateFieldsProps {
  readonly draft: MedicalCertificateDraft;
  /** The panel retitles the document when the kind changes. */
  readonly onKindChange: (kind: MedicalCertificateKindValue) => void;
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
  required,
  name,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder?: string;
  readonly required?: boolean;
  readonly name?: string;
}) {
  return (
    <Field label={label} required={required} name={name}>
      {(control) => (
        <input
          {...control}
          type="text"
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          placeholder={placeholder}
        />
      )}
    </Field>
  );
}

/** The kind of atestado and the fields that kind asks for. */
export function MedicalCertificateFields({ draft, onKindChange }: MedicalCertificateFieldsProps) {
  const { kind } = draft;
  return (
    <div className="@container space-y-3">
      <Field label="Tipo de atestado / declaração (CFM Res. 2.381/2024)">
        {(control) => (
          <select
            {...control}
            value={kind}
            onChange={(event) => {
              const next = event.target.value;
              if (isCertificateKind(next)) onKindChange(next);
            }}
          >
            {CERTIFICATE_KIND_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        )}
      </Field>

      {hasDaysOff(kind) && (
        <div className="grid gap-3 @sm:grid-cols-2">
          <Field label="Data de início">
            {(control) => (
              <DateField
                {...control}
                value={draft.startDate}
                onValueChange={(startDate) => {
                  draft.set({ startDate });
                }}
              />
            )}
          </Field>
          <Field label="Dias de afastamento">
            {(control) => (
              <input
                {...control}
                className={`${control.className} tabular-nums`}
                type="number"
                inputMode="numeric"
                min={1}
                max={365}
                value={draft.daysOff}
                onChange={(event) => {
                  draft.set({ daysOff: event.target.value });
                }}
              />
            )}
          </Field>
        </div>
      )}

      {hasAttendance(kind) && (
        <div className="grid gap-3 @sm:grid-cols-3">
          <Field label="Data do atendimento">
            {(control) => (
              <DateField
                {...control}
                value={draft.attendanceDate}
                onValueChange={(attendanceDate) => {
                  draft.set({ attendanceDate });
                }}
              />
            )}
          </Field>
          <Field label="Horário de início">
            {(control) => (
              <TimeField
                {...control}
                value={draft.startTime}
                onValueChange={(startTime) => {
                  draft.set({ startTime });
                }}
              />
            )}
          </Field>
          <Field label="Horário de fim">
            {(control) => (
              <TimeField
                {...control}
                value={draft.endTime}
                onValueChange={(endTime) => {
                  draft.set({ endTime });
                }}
              />
            )}
          </Field>
        </div>
      )}

      {kind === "ACOMPANHAMENTO" && (
        <div className="grid gap-3 @sm:grid-cols-2">
          <TextField
            label="Nome do acompanhante"
            value={draft.companionName}
            onChange={(companionName) => {
              draft.set({ companionName });
            }}
          />
          <TextField
            label="CPF do acompanhante"
            value={draft.companionCpf}
            onChange={(companionCpf) => {
              draft.set({ companionCpf });
            }}
            placeholder="000.000.000-00"
          />
        </div>
      )}

      <TextField
        label="Finalidade"
        value={draft.purpose}
        onChange={(purpose) => {
          draft.set({ purpose });
        }}
        placeholder="Afastamento laboral, escolar, comparecimento…"
      />

      {kind !== "COMPARECIMENTO" && (
        <>
          <label className="flex items-start gap-2 text-sm text-neutral-800 pointer-coarse:min-h-11">
            <input
              type="checkbox"
              checked={draft.includeCid10}
              onChange={(event) => {
                draft.setIncludeCid10(event.target.checked);
              }}
              className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600"
            />
            <span>
              Incluir CID-10 com autorização expressa do paciente (Res. CFM nº 2.381/2024)
            </span>
          </label>
          {draft.includeCid10 && (
            <TextField
              label="Código CID-10"
              name="cid10Code"
              required
              value={draft.cid10Code}
              onChange={(value) => {
                draft.set({ cid10Code: value.toUpperCase() });
              }}
              placeholder="J06.9"
            />
          )}
        </>
      )}
    </div>
  );
}
