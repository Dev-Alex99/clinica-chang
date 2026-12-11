"use client";

import { useCallback, useEffect, useState } from "react";
import type { ClinicalDocumentType, ClinicalTemplateCategory } from "@/db/schema/enums";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { apiFetch } from "@/lib/client/api-fetch";
import { extractApiErrorMessage } from "./types";
import { clinicalTemplateListResponseSchema, UNEXPECTED_RESPONSE_MESSAGE } from "./api-schemas";
import type { ClinicalTemplateDto } from "./api-schemas";

/** The documents a doctor issues (the psychology declaration has its own panel). */
export type MedicalDocumentType = Exclude<ClinicalDocumentType, "PSYCHOLOGY_DECLARATION">;

/** Referrals have no favorite templates. */
function templateCategoryOf(documentType: MedicalDocumentType): ClinicalTemplateCategory | null {
  switch (documentType) {
    case "PRESCRIPTION":
      return "PRESCRIPTION";
    case "EXAM_REQUEST":
      return "EXAM_REQUEST";
    case "MEDICAL_CERTIFICATE":
      return "MEDICAL_CERTIFICATE";
    case "ULTRASOUND_REPORT":
      return "ULTRASOUND_REPORT";
    case "REFERRAL":
      return null;
  }
}

interface TemplateCallbacks {
  /** The current form, as a favorite template stores it. */
  readonly buildContent: () => Readonly<Record<string, unknown>>;
  readonly onApply: (template: ClinicalTemplateDto) => void;
  readonly onError: (message: string | null) => void;
  readonly onSuccess: (message: string | null) => void;
}

interface TemplateStripProps extends TemplateCallbacks {
  readonly documentType: MedicalDocumentType;
}

/** The doctor's favorite templates for the selected document type, if it has any. */
export function TemplateStrip({ documentType, ...callbacks }: TemplateStripProps) {
  const category = templateCategoryOf(documentType);
  if (category === null) {
    return null;
  }
  return <CategoryTemplates key={category} category={category} {...callbacks} />;
}

interface CategoryTemplatesProps extends TemplateCallbacks {
  readonly category: ClinicalTemplateCategory;
}

/** The doctor's favorite templates for one document category: apply, save and delete. */
function CategoryTemplates({
  category,
  buildContent,
  onApply,
  onError,
  onSuccess,
}: CategoryTemplatesProps) {
  const [templates, setTemplates] = useState<readonly ClinicalTemplateDto[]>([]);
  const [isLoadingTemplates, setIsLoadingTemplates] = useState(false);
  const [showSaveTemplateForm, setShowSaveTemplateForm] = useState(false);
  const [templateTitleInput, setTemplateTitleInput] = useState("");
  const [isSavingTemplate, setIsSavingTemplate] = useState(false);
  const [deletingTemplateId, setDeletingTemplateId] = useState<string | null>(null);
  const [pendingDeletion, setPendingDeletion] = useState<ClinicalTemplateDto | null>(null);

  const loadTemplates = useCallback(async (): Promise<void> => {
    setIsLoadingTemplates(true);
    try {
      const response = await apiFetch(
        `/api/v1/templates?category=${encodeURIComponent(category)}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        },
      );
      if (!response.ok) {
        return;
      }
      const json: unknown = await response.json().catch(() => null);
      const parsed = clinicalTemplateListResponseSchema.safeParse(json);
      if (!parsed.success) {
        onError(UNEXPECTED_RESPONSE_MESSAGE);
        return;
      }
      setTemplates(parsed.data.data);
    } catch {
      // Non-blocking template load
    } finally {
      setIsLoadingTemplates(false);
    }
  }, [category, onError]);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  async function handleSaveTemplate(): Promise<void> {
    const cleanTitle = templateTitleInput.trim();
    if (cleanTitle.length === 0) {
      onError("Informe um título para salvar o modelo favorito.");
      return;
    }

    setIsSavingTemplate(true);
    onError(null);
    onSuccess(null);
    try {
      const response = await apiFetch("/api/v1/templates", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, title: cleanTitle, content: buildContent() }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        onError(extractApiErrorMessage(json, "Não foi possível salvar o modelo favorito."));
        return;
      }
      setTemplateTitleInput("");
      setShowSaveTemplateForm(false);
      onSuccess(`Modelo "${cleanTitle}" salvo nos seus favoritos.`);
      await loadTemplates();
    } catch {
      onError("Erro de comunicação ao salvar o modelo favorito.");
    } finally {
      setIsSavingTemplate(false);
    }
  }

  async function handleDeleteTemplate(template: ClinicalTemplateDto): Promise<void> {
    setDeletingTemplateId(template.id);
    onError(null);
    try {
      const response = await apiFetch(`/api/v1/templates/${encodeURIComponent(template.id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        onError(extractApiErrorMessage(json, "Não foi possível excluir o modelo."));
        return;
      }
      setTemplates((prev) => prev.filter((item) => item.id !== template.id));
      onSuccess(`Modelo "${template.title}" removido.`);
    } catch {
      onError("Erro de comunicação ao excluir o modelo.");
    } finally {
      setDeletingTemplateId(null);
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB]/80 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wide text-[#1E7A84]">
          Modelos Favoritos{templates.length > 0 ? ` (${templates.length})` : ""}
        </span>
        <button
          type="button"
          onClick={() => {
            setShowSaveTemplateForm((prev) => !prev);
            onError(null);
          }}
          className="rounded-md border border-[#9ED8DF] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1E7A84] transition-colors hover:bg-[#E6F6F8] hover:text-[#263547]"
        >
          {showSaveTemplateForm ? "Cancelar" : "Salvar como Modelo"}
        </button>
      </div>

      {showSaveTemplateForm && (
        <div className="flex gap-1.5">
          <input
            type="text"
            maxLength={160}
            value={templateTitleInput}
            onChange={(event) => {
              setTemplateTitleInput(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Enter") {
                event.preventDefault();
                void handleSaveTemplate();
              }
            }}
            placeholder="Nome do modelo (ex.: Rinite Alérgica Padrão)"
            className="min-w-0 flex-1 rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
          />
          <button
            type="button"
            disabled={isSavingTemplate}
            onClick={() => {
              void handleSaveTemplate();
            }}
            className="shrink-0 rounded-lg bg-[#1E7A84] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#17626A] disabled:opacity-60"
          >
            {isSavingTemplate ? "Salvando..." : "Salvar"}
          </button>
        </div>
      )}

      {isLoadingTemplates ? (
        <p className="text-[11px] text-[#263547]/65">Carregando modelos...</p>
      ) : templates.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {templates.map((tpl) => (
            <span
              key={tpl.id}
              className="inline-flex items-center overflow-hidden rounded-lg border border-[#9ED8DF] bg-white text-[11px] font-semibold text-[#263547]"
            >
              <button
                type="button"
                onClick={() => {
                  onApply(tpl);
                }}
                title={`Aplicar modelo "${tpl.title}"`}
                className="px-2 py-1 text-left transition-colors hover:bg-[#E6F6F8] hover:text-[#1E7A84]"
              >
                {tpl.title}
              </button>
              <button
                type="button"
                disabled={deletingTemplateId === tpl.id}
                aria-label={`Excluir modelo ${tpl.title}`}
                title="Excluir modelo"
                onClick={() => {
                  setPendingDeletion(tpl);
                }}
                className="border-l border-[#E6F6F8] px-1.5 py-1 text-[#263547]/60 transition-colors hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-[#263547]/65">
          Nenhum modelo salvo para este tipo de documento.
        </p>
      )}

      {pendingDeletion !== null && (
        <ConfirmDialog
          title={`Excluir o modelo "${pendingDeletion.title}"?`}
          message="Esta ação não pode ser desfeita."
          confirmLabel="Excluir"
          onConfirm={() => {
            setPendingDeletion(null);
            void handleDeleteTemplate(pendingDeletion);
          }}
          onCancel={() => {
            setPendingDeletion(null);
          }}
        />
      )}
    </div>
  );
}
