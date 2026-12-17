"use client";

import { AppLink } from "@/components/ui/app-link";
import { useCallback, useRef, useState } from "react";
import { InlineAlert } from "@/components/ui/inline-alert";
import { apiFetch } from "@/lib/client/api-fetch";
import { isValidCns, isValidCpf, stripNonDigits } from "@/lib/validators/br";
import { getPatientDisplayName, patientsListResponseSchema } from "./types";

/** The documents that identify one patient per clinic (unique CPF and CNS). */
export type DuplicateDocument = "cpf" | "cns";

export interface ExistingPatient {
  readonly document: DuplicateDocument;
  readonly id: string;
  readonly displayName: string;
}

const DOCUMENT_IS_VALID: Readonly<Record<DuplicateDocument, (value: string) => boolean>> = {
  cpf: isValidCpf,
  cns: isValidCns,
};

/** The other patient of this clinic (active or not) with this CPF or CNS, if any. */
async function findPatientByDocument(
  document: DuplicateDocument,
  digits: string,
  excludeId: string | null,
): Promise<ExistingPatient | null> {
  const params = new URLSearchParams({ [document]: digits, includeInactive: "true", limit: "2" });
  const response = await apiFetch(`/api/v1/patients?${params.toString()}`, {
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!response.ok) return null;
  const parsed = patientsListResponseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) return null;
  const match = parsed.data.data.find((patient) => patient.id !== excludeId);
  return match === undefined
    ? null
    : { document, id: match.id, displayName: getPatientDisplayName(match) };
}

/**
 * Looks for another patient with the CPF or CNS the reception typed (SCR-04 anti-duplicate
 * banner). Only the latest value of each document counts: an answer for a value the field no
 * longer holds is dropped.
 */
export function useDuplicatePatientCheck(editingPatientId: string | null) {
  const [existing, setExisting] = useState<
    Readonly<Record<DuplicateDocument, ExistingPatient | null>>
  >({ cpf: null, cns: null });
  const latestDigits = useRef<Record<DuplicateDocument, string>>({ cpf: "", cns: "" });

  const forget = useCallback((document: DuplicateDocument): void => {
    latestDigits.current[document] = "";
    setExisting((previous) =>
      previous[document] === null ? previous : { ...previous, [document]: null },
    );
  }, []);

  const check = useCallback(
    async (document: DuplicateDocument, value: string, force = false): Promise<void> => {
      const digits = stripNonDigits(value);
      if (!DOCUMENT_IS_VALID[document](digits)) {
        forget(document);
        return;
      }
      if (!force && latestDigits.current[document] === digits) return;
      latestDigits.current[document] = digits;
      let match: ExistingPatient | null = null;
      try {
        match = await findPatientByDocument(document, digits, editingPatientId);
      } catch {
        // Without the lookup the server's unique check still refuses the duplicate on save.
        match = null;
      }
      if (latestDigits.current[document] !== digits) return;
      setExisting((previous) => ({ ...previous, [document]: match }));
    },
    [editingPatientId, forget],
  );

  return { existing, check, forget };
}

const DOCUMENT_LABEL: Readonly<Record<DuplicateDocument, string>> = { cpf: "CPF", cns: "CNS" };

/** "Já existe um cadastro com este CPF", with the link that opens that patient's record. */
export function DuplicatePatientAlert({ patient }: { readonly patient: ExistingPatient }) {
  const label = DOCUMENT_LABEL[patient.document];
  return (
    <InlineAlert tone="warning" title={`Já existe um cadastro com este ${label}`}>
      <p>
        {patient.displayName} já está cadastrado(a) nesta clínica com este {label}. Abra o cadastro
        existente em vez de criar outro.
      </p>
      <AppLink
        href={`/recepcao/pacientes?paciente=${patient.id}`}
        className="mt-1 inline-block font-semibold underline underline-offset-2"
      >
        Ver cadastro de {patient.displayName}
      </AppLink>
    </InlineAlert>
  );
}
