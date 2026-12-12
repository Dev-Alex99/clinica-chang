"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { InlineAlert } from "@/components/ui/inline-alert";
import { apiFetch } from "@/lib/client/api-fetch";
import { BRAZILIAN_UFS } from "@/lib/patients/patient-schemas";
import { stripNonDigits } from "@/lib/validators/br";
import { DuplicatePatientAlert, useDuplicatePatientCheck } from "./patient-duplicate";
import type { DuplicateDocument } from "./patient-duplicate";
import {
  EMPTY_PATIENT_FORM,
  formDisplayName,
  patientPayload,
  validatePatientForm,
} from "./patient-form-model";
import type { PatientFormState } from "./patient-form-model";
import { EssentialDataSection, EsusAddressSection, GuardianSection } from "./patient-form-sections";
import { parseApiError } from "./types";

const viaCepLookupResponseSchema = z.object({
  cep: z.string(),
  street: z.string(),
  neighborhood: z.string(),
  city: z.string(),
  uf: z.string(),
  ibgeCode: z.string().optional(),
});

type CepStatus = { readonly tone: "success" | "error"; readonly text: string } | null;

export interface PatientFormDialogProps {
  /** The patient being edited, or `null` for a new cadastro. */
  readonly editingPatientId: string | null;
  readonly initialState?: PatientFormState;
  readonly onClose: () => void;
  /** Saved: the name to show in the confirmation. */
  readonly onSaved: (message: string) => void;
}

function isDuplicateDocument(value: string | undefined): value is DuplicateDocument {
  return value === "cpf" || value === "cns";
}

/** The patient's cadastro (SCR-04) in three sections, new or edited. */
export function PatientFormDialog({
  editingPatientId,
  initialState = EMPTY_PATIENT_FORM,
  onClose,
  onSaved,
}: PatientFormDialogProps) {
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const isEditing = editingPatientId !== null;
  const [state, setState] = useState<PatientFormState>(initialState);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitFieldErrors, setSubmitFieldErrors] = useState<readonly string[]>([]);
  const [submitAttempts, setSubmitAttempts] = useState(0);
  const [isLookingUpCep, setIsLookingUpCep] = useState(false);
  const [cepStatus, setCepStatus] = useState<CepStatus>(null);
  const lastLookedUpCepRef = useRef<string>(stripNonDigits(initialState.addressCep));
  const duplicates = useDuplicatePatientCheck(editingPatientId);

  const errors = validatePatientForm(state);

  const update = useCallback((patch: Partial<PatientFormState>): void => {
    setState((previous) => ({ ...previous, ...patch }));
  }, []);

  // After a refused submit, take the reception to the first field that needs fixing.
  useEffect(() => {
    if (submitAttempts === 0) return;
    formRef.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
  }, [submitAttempts]);

  const lookupCepAddress = useCallback(async (rawCep: string): Promise<void> => {
    const digits = stripNonDigits(rawCep);
    if (digits.length !== 8 || lastLookedUpCepRef.current === digits) return;
    lastLookedUpCepRef.current = digits;
    setIsLookingUpCep(true);
    setCepStatus(null);
    try {
      const response = await apiFetch(`/api/public/cep/${digits}`, { cache: "no-store" });
      const rawBody: unknown = await response.json().catch(() => null);
      if (lastLookedUpCepRef.current !== digits) return;
      if (!response.ok) {
        setCepStatus({
          tone: "error",
          text: parseApiError(rawBody, "CEP não encontrado.").message,
        });
        return;
      }
      const parsed = viaCepLookupResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        setCepStatus({ tone: "error", text: "Não foi possível ler o endereço deste CEP." });
        return;
      }
      const data = parsed.data;
      const uf = (BRAZILIAN_UFS as readonly string[]).includes(data.uf) ? data.uf : "";
      setState((previous) => ({
        ...previous,
        addressStreet: data.street.length > 0 ? data.street : previous.addressStreet,
        addressNeighborhood:
          data.neighborhood.length > 0 ? data.neighborhood : previous.addressNeighborhood,
        addressCity: data.city.length > 0 ? data.city : previous.addressCity,
        addressUf: uf.length > 0 ? uf : previous.addressUf,
      }));
      setCepStatus({ tone: "success", text: "Endereço preenchido pelo CEP." });
    } catch {
      setCepStatus({ tone: "error", text: "Não foi possível consultar o CEP. Preencha à mão." });
    } finally {
      setIsLookingUpCep(false);
    }
  }, []);

  function handleCepChange(value: string): void {
    update({ addressCep: value });
    setCepStatus(null);
    const digits = stripNonDigits(value);
    if (digits.length < 8) {
      lastLookedUpCepRef.current = "";
    } else {
      void lookupCepAddress(value);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSubmitting) return;
    setSubmitError(null);
    setSubmitFieldErrors([]);
    if (Object.keys(errors).length > 0) {
      setSubmitAttempts((count) => count + 1);
      return;
    }
    setIsSubmitting(true);
    try {
      const response = await apiFetch(
        isEditing ? `/api/v1/patients/${editingPatientId}` : "/api/v1/patients",
        {
          method: isEditing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(patientPayload(state)),
        },
      );
      const rawBody: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const parsed = parseApiError(
          rawBody,
          isEditing
            ? "Não foi possível atualizar o cadastro. Verifique a conexão e tente de novo."
            : "Não foi possível cadastrar o paciente. Verifique a conexão e tente de novo.",
        );
        if (response.status === 409 && isDuplicateDocument(parsed.field)) {
          // The server's unique check is the last word: find whom it collides with, to link it.
          await duplicates.check(parsed.field, state[parsed.field], true);
        }
        setSubmitError(parsed.message);
        setSubmitFieldErrors(parsed.fieldMessages);
        return;
      }
      const name = formDisplayName(state);
      onSaved(isEditing ? `Cadastro de ${name} atualizado.` : `${name} cadastrado(a) na clínica.`);
    } catch {
      setSubmitError("Não foi possível salvar o cadastro. Verifique a conexão e tente de novo.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const duplicateAlerts = (["cpf", "cns"] as const).map((document) => {
    const patient = duplicates.existing[document];
    return patient === null ? null : <DuplicatePatientAlert key={document} patient={patient} />;
  });

  return (
    <DialogFrame
      title={isEditing ? "Editar cadastro" : "Novo paciente"}
      description="Campos com * são obrigatórios."
      size="lg"
      busy={isSubmitting}
      onClose={onClose}
      actions={
        <>
          <Button data-dialog-dismiss onClick={onClose} disabled={isSubmitting}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={isSubmitting}>
            {isEditing ? "Salvar alterações" : "Cadastrar paciente"}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        ref={formRef}
        noValidate
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="flex flex-col gap-8"
      >
        {submitError !== null ? (
          <InlineAlert tone="error" title={submitError}>
            {submitFieldErrors.length > 0 ? (
              <ul className="list-disc pl-5">
                {submitFieldErrors.map((message, index) => (
                  <li key={`${index}-${message}`}>{message}</li>
                ))}
              </ul>
            ) : (
              "Revise os dados e tente de novo."
            )}
          </InlineAlert>
        ) : null}
        <EssentialDataSection
          state={state}
          errors={errors}
          update={(patch) => {
            update(patch);
            if (patch.cpf !== undefined) duplicates.forget("cpf");
            if (patch.cns !== undefined) duplicates.forget("cns");
          }}
          onDocumentBlur={(document) => {
            void duplicates.check(document, state[document]);
          }}
          duplicateAlerts={duplicateAlerts}
        />
        <EsusAddressSection
          state={state}
          errors={errors}
          update={update}
          onCepChange={handleCepChange}
          onCepBlur={() => {
            void lookupCepAddress(state.addressCep);
          }}
          isLookingUpCep={isLookingUpCep}
          cepStatus={cepStatus}
        />
        <GuardianSection state={state} errors={errors} update={update} />
      </form>
    </DialogFrame>
  );
}
