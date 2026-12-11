"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { ModalDialog } from "@/components/shared/modal-dialog";
import { VITAL_SIGN_CODES, VITAL_SIGN_DEFINITIONS } from "@/lib/clinical/vital-sign-codes";
import type { VitalSignCode, VitalsField } from "@/lib/clinical/vital-sign-codes";
import { fetchEncounterTriage, saveEncounterTriage } from "./triage-api";
import type { EncounterTriageDto } from "./triage-api";

const CHIEF_COMPLAINT_LABEL = "Motivo da consulta (relato na recepção)";
const CHIEF_COMPLAINT_MAX_LENGTH = 500;

type VitalTexts = Partial<Record<VitalsField, string>>;

const INPUT_CLASS =
  "w-full rounded-lg border border-neutral-200 px-2.5 py-1.5 text-xs tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent";

function formatValue(value: number): string {
  return String(value).replace(".", ",");
}

function textsOf(vitals: Partial<Record<VitalsField, number>>): VitalTexts {
  const texts: VitalTexts = {};
  for (const code of VITAL_SIGN_CODES) {
    const field = VITAL_SIGN_DEFINITIONS[code].field;
    const value = vitals[field];
    if (value !== undefined) {
      texts[field] = formatValue(value);
    }
  }
  return texts;
}

type ParsedVitals =
  | { readonly ok: true; readonly values: Partial<Record<VitalsField, number>> }
  | { readonly ok: false; readonly message: string };

/** Typed values in pt-BR ("38,2"), checked against each code's range before sending. */
function parseVitals(texts: VitalTexts, codes: readonly VitalSignCode[]): ParsedVitals {
  const values: Partial<Record<VitalsField, number>> = {};
  for (const code of codes) {
    const definition = VITAL_SIGN_DEFINITIONS[code];
    const text = texts[definition.field]?.trim().replace(",", ".") ?? "";
    if (text.length === 0) {
      continue;
    }
    const value = Number(text);
    const valid =
      Number.isFinite(value) &&
      value >= definition.min &&
      value <= definition.max &&
      (!definition.integer || Number.isInteger(value));
    if (!valid) {
      const range = `${formatValue(definition.min)} e ${formatValue(definition.max)}`;
      const kind = definition.integer ? "um número inteiro" : "um valor";
      return { ok: false, message: `${definition.labelPt}: informe ${kind} entre ${range}.` };
    }
    values[definition.field] = value;
  }
  return { ok: true, values };
}

interface TriageFormDialogProps {
  readonly encounterId: string;
  readonly patientDisplayName: string;
  readonly onClose: () => void;
  readonly onSaved: (triage: EncounterTriageDto) => void;
}

/**
 * The reception pre-triage form (spec 03, D3): chief complaint and vital signs, used with the
 * keyboard alone. Fields follow the reading order, take decimal input ("38,2") and `Ctrl+Enter`
 * saves from any of them. Head circumference appears only for patients under two.
 */
export function TriageFormDialog({
  encounterId,
  patientDisplayName,
  onClose,
  onSaved,
}: TriageFormDialogProps) {
  const idPrefix = useId();
  const [chiefComplaint, setChiefComplaint] = useState("");
  const [texts, setTexts] = useState<VitalTexts>({});
  const [asksHeadCircumference, setAsksHeadCircumference] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const touchedRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    let active = true;
    void fetchEncounterTriage(encounterId).then((result) => {
      if (!active) {
        return;
      }
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setAsksHeadCircumference(result.data.asksHeadCircumference);
      const triage = result.data.triage;
      if (triage !== null && !touchedRef.current) {
        setChiefComplaint(triage.chiefComplaint);
        setTexts(textsOf(triage.vitalSigns));
      }
    });
    return () => {
      active = false;
    };
  }, [encounterId]);

  const codes = VITAL_SIGN_CODES.filter(
    (code) => code !== "HEAD_CIRCUMFERENCE" || asksHeadCircumference,
  );

  async function save(): Promise<void> {
    if (isSaving) {
      return;
    }
    const complaint = chiefComplaint.trim();
    if (complaint.length === 0) {
      setError("Informe o motivo da consulta.");
      return;
    }
    const parsed = parseVitals(texts, codes);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setError(null);
    setIsSaving(true);
    const result = await saveEncounterTriage(encounterId, {
      chiefComplaint: complaint,
      vitalSigns: parsed.values,
    });
    setIsSaving(false);
    if (result.ok) {
      onSaved(result.data);
    } else {
      setError(result.message);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void save();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLFormElement>): void {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void save();
    }
  }

  return (
    <ModalDialog
      labelledBy={`${idPrefix}-title`}
      onClose={onClose}
      busy={isSaving}
      className="max-w-xl rounded-2xl border-neutral-200 p-4"
    >
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        onKeyDown={handleKeyDown}
        onInput={() => {
          touchedRef.current = true;
        }}
        className="space-y-3"
        noValidate
      >
        <div>
          <h2 id={`${idPrefix}-title`} className="text-sm font-bold text-neutral-900">
            Triagem — {patientDisplayName}
          </h2>
          <p className="text-[11px] text-neutral-500">
            Ctrl+Enter salva. Os valores alterados ficam registrados como correção.
          </p>
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-complaint`}
            className="mb-1 block text-[11px] font-semibold text-neutral-900"
          >
            {CHIEF_COMPLAINT_LABEL}
          </label>
          <textarea
            id={`${idPrefix}-complaint`}
            data-autofocus
            required
            rows={2}
            maxLength={CHIEF_COMPLAINT_MAX_LENGTH}
            value={chiefComplaint}
            onChange={(event) => setChiefComplaint(event.target.value)}
            className={INPUT_CLASS}
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {codes.map((code) => {
            const definition = VITAL_SIGN_DEFINITIONS[code];
            const inputId = `${idPrefix}-${definition.field}`;
            return (
              <div key={code}>
                <label
                  htmlFor={inputId}
                  className="mb-1 block text-[11px] font-semibold text-neutral-900"
                >
                  {definition.labelPt}
                </label>
                <input
                  id={inputId}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={texts[definition.field] ?? ""}
                  onChange={(event) => {
                    const next = event.target.value;
                    setTexts((previous) => ({ ...previous, [definition.field]: next }));
                  }}
                  className={INPUT_CLASS}
                />
              </div>
            );
          })}
        </div>

        {error !== null && (
          <p
            role="alert"
            className="rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-xs font-medium text-danger-900"
          >
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 border-t border-neutral-100 pt-2.5">
          <button
            type="button"
            data-dialog-dismiss
            onClick={onClose}
            disabled={isSaving}
            className="inline-flex min-h-8 items-center rounded-lg border border-neutral-200 bg-white px-3 text-xs font-semibold text-neutral-900 hover:bg-neutral-50 disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex min-h-8 items-center rounded-lg bg-primary-600 px-3.5 text-xs font-semibold text-white hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
          >
            {isSaving ? "Salvando..." : "Salvar triagem"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
