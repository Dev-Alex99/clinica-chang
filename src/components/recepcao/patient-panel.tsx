"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { LinkIcon, SearchIcon, UserPlusIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { Panel } from "@/components/ui/panel";
import { apiFetch } from "@/lib/client/api-fetch";
import { useLatestRequest } from "@/lib/client/use-latest-request";
import { PATIENT_SEARCH_MAX_LENGTH } from "@/lib/patients/patient-schemas";
import { OnboardingLinkDialog } from "./onboarding-link-dialog";
import { PatientFormDialog } from "./patient-form-dialog";
import { patientFormFromDetail } from "./patient-form-model";
import type { PatientFormState } from "./patient-form-model";
import { PatientList } from "./patient-list";
import { PatientPrivacyDialog } from "./patient-privacy-dialog";
import { parseApiError, patientDetailResponseSchema, patientsListResponseSchema } from "./types";
import type { PatientListItemDto } from "./types";

/** The cadastro open in the dialog: a new one, or an existing patient with its current data. */
type FormTarget =
  | { readonly kind: "new" }
  | { readonly kind: "edit"; readonly id: string; readonly state: PatientFormState };

const SEARCH_INPUT_CLASS =
  "block h-10 w-full rounded-md border border-neutral-300 bg-white pl-9 pr-3 text-sm " +
  "text-neutral-900 placeholder:text-neutral-500 pointer-coarse:min-h-11 " +
  "focus-visible:border-primary-600 focus-visible:outline-2 focus-visible:outline-offset-1 " +
  "focus-visible:outline-accent-600";

/** Recepção › Pacientes: search, the list, and the cadastro (SCR-04). */
export function PatientPanel({ openPatientId = null }: { readonly openPatientId?: string | null }) {
  const [searchQuery, setSearchQuery] = useState("");
  const [patients, setPatients] = useState<PatientListItemDto[]>([]);
  const [totalPatients, setTotalPatients] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingEditId, setLoadingEditId] = useState<string | null>(null);
  const [formTarget, setFormTarget] = useState<FormTarget | null>(null);
  const [isLinkDialogOpen, setIsLinkDialogOpen] = useState(false);
  const [privacyTarget, setPrivacyTarget] = useState<{
    readonly id: string;
    readonly name: string;
  } | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const beginPatientsRequest = useLatestRequest();

  const fetchPatients = useCallback(
    async (query: string) => {
      const isLatest = beginPatientsRequest();
      setIsLoading(true);
      setLoadError(null);
      try {
        const params = new URLSearchParams({ limit: "30" });
        if (query.trim().length > 0) params.set("q", query.trim());
        const response = await apiFetch(`/api/v1/patients?${params.toString()}`, {
          credentials: "same-origin",
          cache: "no-store",
        });
        const rawBody: unknown = await response.json().catch(() => null);
        if (!isLatest()) return;
        if (!response.ok) {
          setLoadError(parseApiError(rawBody, "Não foi possível carregar os pacientes.").message);
          return;
        }
        const parsed = patientsListResponseSchema.safeParse(rawBody);
        if (!parsed.success) {
          setLoadError("Não foi possível carregar os pacientes. Tente de novo.");
          return;
        }
        setPatients(parsed.data.data);
        setTotalPatients(parsed.data.pagination?.total ?? parsed.data.data.length);
      } catch {
        if (isLatest()) {
          setLoadError("Não foi possível buscar os pacientes. Verifique a conexão.");
        }
      } finally {
        if (isLatest()) setIsLoading(false);
      }
    },
    [beginPatientsRequest],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchPatients(searchQuery);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery, fetchPatients]);

  async function openEditForm(patientId: string): Promise<void> {
    if (loadingEditId !== null) return;
    setLoadError(null);
    setSavedMessage(null);
    setLoadingEditId(patientId);
    try {
      const response = await apiFetch(`/api/v1/patients/${patientId}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      const rawBody: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setLoadError(
          parseApiError(rawBody, "Não foi possível abrir o cadastro do paciente.").message,
        );
        return;
      }
      const parsed = patientDetailResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        setLoadError("Não foi possível abrir o cadastro do paciente. Tente de novo.");
        return;
      }
      const detail = parsed.data.data;
      setFormTarget({ kind: "edit", id: detail.id, state: patientFormFromDetail(detail) });
    } catch {
      setLoadError("Não foi possível abrir o cadastro. Verifique a conexão.");
    } finally {
      setLoadingEditId(null);
    }
  }

  // The patient search (`/recepcao/pacientes?paciente=`) opens this patient's cadastro once.
  const openedFromSearchRef = useRef(false);
  useEffect(() => {
    if (openPatientId !== null && !openedFromSearchRef.current) {
      openedFromSearchRef.current = true;
      void openEditForm(openPatientId);
    }
  });

  const hasQuery = searchQuery.trim().length > 0;

  return (
    <Panel
      title="Cadastro de pacientes"
      actions={
        <>
          <Button
            icon={<LinkIcon />}
            onClick={() => {
              setSavedMessage(null);
              setIsLinkDialogOpen(true);
            }}
          >
            Link de pré-cadastro
          </Button>
          <Button
            variant="primary"
            icon={<UserPlusIcon />}
            onClick={() => {
              setSavedMessage(null);
              setFormTarget({ kind: "new" });
            }}
          >
            Novo paciente
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <search
          aria-label="Buscar pacientes"
          className="flex flex-wrap items-center gap-x-4 gap-y-2"
        >
          <div className="relative min-w-0 flex-1 basis-64">
            <label htmlFor="patient-search-input" className="sr-only">
              Buscar paciente por CPF, CNS, nome, nome social ou telefone
            </label>
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-neutral-500">
              <SearchIcon />
            </span>
            <input
              id="patient-search-input"
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={PATIENT_SEARCH_MAX_LENGTH}
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Nome, CPF, CNS ou telefone"
              className={SEARCH_INPUT_CLASS}
            />
          </div>
          <p aria-live="polite" className="text-xs tabular-nums text-neutral-600">
            {isLoading ? "Buscando…" : `${patients.length} de ${totalPatients} registro(s)`}
          </p>
        </search>

        {savedMessage === null ? null : <InlineAlert tone="success">{savedMessage}</InlineAlert>}
        {loadError === null ? null : <InlineAlert tone="error">{loadError}</InlineAlert>}

        {isLoading && patients.length === 0 ? (
          <LoadingState label="Carregando pacientes" rows={5} />
        ) : patients.length === 0 ? (
          <EmptyState
            title={
              hasQuery
                ? "Nenhum paciente encontrado para o filtro informado."
                : "Nenhum paciente cadastrado ainda."
            }
            description={
              hasQuery
                ? "Confira o CPF, o CNS ou o nome, ou cadastre um novo paciente."
                : "Cadastre o primeiro paciente ou envie um link de pré-cadastro."
            }
          />
        ) : (
          <div className="-mx-4 border-t border-neutral-200">
            <PatientList
              patients={patients}
              loadingEditId={loadingEditId}
              onEdit={(patientId) => {
                void openEditForm(patientId);
              }}
              onPrivacy={(patientId, name) => {
                setSavedMessage(null);
                setPrivacyTarget({ id: patientId, name });
              }}
            />
          </div>
        )}
      </div>

      {formTarget === null ? null : (
        <PatientFormDialog
          key={formTarget.kind === "edit" ? formTarget.id : "new"}
          editingPatientId={formTarget.kind === "edit" ? formTarget.id : null}
          {...(formTarget.kind === "edit" ? { initialState: formTarget.state } : {})}
          onClose={() => setFormTarget(null)}
          onSaved={(message) => {
            setFormTarget(null);
            setSavedMessage(message);
            void fetchPatients(searchQuery);
          }}
        />
      )}
      {privacyTarget === null ? null : (
        <PatientPrivacyDialog
          key={privacyTarget.id}
          patientId={privacyTarget.id}
          patientName={privacyTarget.name}
          onClose={() => setPrivacyTarget(null)}
        />
      )}
      {isLinkDialogOpen ? (
        <OnboardingLinkDialog onClose={() => setIsLinkDialogOpen(false)} />
      ) : null}
    </Panel>
  );
}
