"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { Field } from "@/components/ui/field";
import { InlineAlert } from "@/components/ui/inline-alert";
import { VITAL_SIGN_CODES, VITAL_SIGN_DEFINITIONS } from "@/lib/clinical/vital-sign-codes";
import type { VitalSignCode, VitalsField } from "@/lib/clinical/vital-sign-codes";
import { fetchEncounterTriage, saveEncounterTriage } from "./triage-api";
import type { EncounterTriageDto } from "./triage-api";

const CHIEF_COMPLAINT_LABEL = "Motivo da consulta (relato na recepção)";
const CHIEF_COMPLAINT_MAX_LENGTH = 500;

type VitalTexts = Partial<Record<VitalsField, string>>;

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
  const formId = useId();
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
    <DialogFrame
      title={`Triagem — ${patientDisplayName}`}
      description="Ctrl+Enter salva. Os valores alterados ficam registrados como correção."
      onClose={onClose}
      busy={isSaving}
      size="lg"
      actions={
        <>
          <Button data-dialog-dismiss disabled={isSaving} onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={isSaving}>
            Salvar triagem
          </Button>
        </>
      }
    >
      <form
        id={formId}
        ref={formRef}
        onSubmit={handleSubmit}
        onKeyDown={handleKeyDown}
        onInput={() => {
          touchedRef.current = true;
        }}
        className="flex flex-col gap-4"
        noValidate
      >
        <Field label={CHIEF_COMPLAINT_LABEL}>
          {(control) => (
            <textarea
              {...control}
              data-autofocus
              required
              rows={2}
              maxLength={CHIEF_COMPLAINT_MAX_LENGTH}
              value={chiefComplaint}
              onChange={(event) => setChiefComplaint(event.target.value)}
            />
          )}
        </Field>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {codes.map((code) => {
            const definition = VITAL_SIGN_DEFINITIONS[code];
            return (
              <Field key={code} label={definition.labelPt}>
                {(control) => (
                  <input
                    {...control}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={texts[definition.field] ?? ""}
                    onChange={(event) => {
                      const next = event.target.value;
                      setTexts((previous) => ({ ...previous, [definition.field]: next }));
                    }}
                  />
                )}
              </Field>
            );
          })}
        </div>

        {error !== null && <InlineAlert tone="error">{error}</InlineAlert>}
      </form>
    </DialogFrame>
  );
}
