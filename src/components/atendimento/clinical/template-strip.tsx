"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { ClinicalDocumentType, ClinicalTemplateCategory } from "@/db/schema/enums";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import {
  INCOMPATIBLE_TEMPLATE_LABEL,
  applicableTemplate,
  createTemplateRequest,
  deleteTemplateRequest,
  fetchTemplates,
  updateTemplateRequest,
} from "../templates/template-api";
import type {
  ClinicalTemplateDto,
  ClinicalTemplateListItemDto,
} from "../templates/template-schemas";

/** The documents a doctor issues (the psychology declaration has its own panel). */
export type MedicalDocumentType = Exclude<ClinicalDocumentType, "PSYCHOLOGY_DECLARATION">;

/**
 * Referrals and anaphylaxis plans (whose content is the chart's allergies) have no favorite
 * templates; a prescription's favorites are its kits.
 */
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
    case "ANAPHYLAXIS_ACTION_PLAN":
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

interface EditingTemplate {
  readonly template: ClinicalTemplateListItemDto;
  readonly title: string;
  readonly replaceContent: boolean;
}

const chipClass =
  "inline-flex items-center overflow-hidden rounded-lg border border-primary-300 bg-white text-[11px] font-semibold text-neutral-900";
const chipActionClass =
  "border-l border-neutral-100 px-1.5 py-1 text-neutral-900/60 transition-colors disabled:opacity-50";

/** The favorite templates of one document category: apply, save, edit and delete. */
function CategoryTemplates({
  category,
  buildContent,
  onApply,
  onError,
  onSuccess,
}: CategoryTemplatesProps) {
  const [templates, setTemplates] = useState<readonly ClinicalTemplateListItemDto[]>([]);
  const [isLoadingTemplates, setIsLoadingTemplates] = useState(false);
  const [showSaveTemplateForm, setShowSaveTemplateForm] = useState(false);
  const [templateTitleInput, setTemplateTitleInput] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [editing, setEditing] = useState<EditingTemplate | null>(null);
  const [pendingDeletion, setPendingDeletion] = useState<ClinicalTemplateListItemDto | null>(null);

  const loadTemplates = useCallback(async (): Promise<void> => {
    setIsLoadingTemplates(true);
    const result = await fetchTemplates(category);
    setIsLoadingTemplates(false);
    // Favorites are a convenience: a failed load leaves the strip empty and the form usable.
    if (result.ok) {
      setTemplates(result.value);
    }
  }, [category]);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  async function handleSaveTemplate(): Promise<void> {
    const cleanTitle = templateTitleInput.trim();
    if (cleanTitle.length === 0) {
      onError("Informe um título para salvar o modelo favorito.");
      return;
    }
    setIsSaving(true);
    onError(null);
    onSuccess(null);
    const result = await createTemplateRequest({
      category,
      title: cleanTitle,
      content: buildContent(),
    });
    setIsSaving(false);
    if (!result.ok) {
      onError(result.message);
      return;
    }
    setTemplateTitleInput("");
    setShowSaveTemplateForm(false);
    onSuccess(`Modelo "${cleanTitle}" salvo nos seus favoritos.`);
    await loadTemplates();
  }

  async function handleSaveEdit(change: EditingTemplate): Promise<void> {
    const cleanTitle = change.title.trim();
    if (cleanTitle.length === 0) {
      onError("Informe um título para o modelo.");
      return;
    }
    setIsSaving(true);
    onError(null);
    const result = await updateTemplateRequest(change.template.id, {
      title: cleanTitle,
      ...(change.replaceContent ? { content: buildContent() } : {}),
    });
    setIsSaving(false);
    if (!result.ok) {
      onError(result.message);
      return;
    }
    setEditing(null);
    setTemplates((prev) => prev.map((item) => (item.id === result.value.id ? result.value : item)));
    onSuccess(`Modelo "${cleanTitle}" atualizado.`);
  }

  async function handleDeleteTemplate(template: ClinicalTemplateListItemDto): Promise<void> {
    onError(null);
    const result = await deleteTemplateRequest(template.id);
    if (!result.ok) {
      onError(result.message);
      return;
    }
    setTemplates((prev) => prev.filter((item) => item.id !== template.id));
    onSuccess(`Modelo "${template.title}" removido.`);
  }

  return (
    <div className="space-y-2 rounded-xl border border-neutral-200 bg-neutral-50/80 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wide text-primary-700">
          Modelos Favoritos{templates.length > 0 ? ` (${templates.length})` : ""}
        </span>
        <span className="flex items-center gap-1.5">
          <Link
            href="/atendimento/modelos"
            className="text-[11px] font-semibold text-primary-700 underline-offset-2 hover:underline"
          >
            Meus modelos
          </Link>
          <button
            type="button"
            onClick={() => {
              setShowSaveTemplateForm((prev) => !prev);
              onError(null);
            }}
            className="rounded-md border border-primary-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-primary-700 transition-colors hover:bg-primary-50 hover:text-neutral-900"
          >
            {showSaveTemplateForm ? "Cancelar" : "Salvar como Modelo"}
          </button>
        </span>
      </div>

      {showSaveTemplateForm && (
        <div className="flex gap-1.5">
          <input
            type="text"
            maxLength={160}
            value={templateTitleInput}
            aria-label="Nome do novo modelo"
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
            className="min-w-0 flex-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
          />
          <button
            type="button"
            disabled={isSaving}
            onClick={() => {
              void handleSaveTemplate();
            }}
            className="shrink-0 rounded-lg bg-primary-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
          >
            {isSaving ? "Salvando..." : "Salvar"}
          </button>
        </div>
      )}

      {editing !== null && (
        <div className="space-y-1.5 rounded-lg border border-primary-300 bg-white p-2">
          <input
            type="text"
            maxLength={160}
            value={editing.title}
            aria-label="Título do modelo"
            onChange={(event) => {
              setEditing({ ...editing, title: event.target.value });
            }}
            className="w-full rounded-lg border border-neutral-200 px-2.5 py-1 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent"
          />
          <label className="flex items-center gap-1.5 text-[11px] text-neutral-900">
            <input
              type="checkbox"
              checked={editing.replaceContent}
              onChange={(event) => {
                setEditing({ ...editing, replaceContent: event.target.checked });
              }}
            />
            Substituir o conteúdo pelo formulário atual
          </label>
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => {
                setEditing(null);
              }}
              className="rounded-md border border-neutral-300 px-2 py-0.5 text-[11px] font-semibold text-neutral-900"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => {
                void handleSaveEdit(editing);
              }}
              className="rounded-md bg-primary-600 px-2 py-0.5 text-[11px] font-semibold text-white disabled:opacity-60"
            >
              Salvar alterações
            </button>
          </div>
        </div>
      )}

      {isLoadingTemplates ? (
        <p className="text-[11px] text-neutral-900/65">Carregando modelos...</p>
      ) : templates.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {templates.map((tpl) => {
            const applicable = applicableTemplate(tpl);
            return (
              <span key={tpl.id} className={chipClass}>
                {applicable === null ? (
                  <span className="px-2 py-1 text-warning-800" title={INCOMPATIBLE_TEMPLATE_LABEL}>
                    {tpl.title} · {INCOMPATIBLE_TEMPLATE_LABEL}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onApply(applicable);
                    }}
                    title={`Aplicar modelo "${tpl.title}"`}
                    className="px-2 py-1 text-left transition-colors hover:bg-primary-50 hover:text-primary-700"
                  >
                    {tpl.title}
                  </button>
                )}
                {tpl.scope === "CLINIC" && (
                  <span className="mr-1 rounded bg-primary-50 px-1 text-[10px] font-bold uppercase text-primary-700">
                    Clínica
                  </span>
                )}
                {tpl.canEdit && (
                  <>
                    <button
                      type="button"
                      aria-label={`Editar modelo ${tpl.title}`}
                      title="Editar modelo"
                      onClick={() => {
                        setEditing({ template: tpl, title: tpl.title, replaceContent: false });
                      }}
                      className={`${chipActionClass} hover:bg-primary-50 hover:text-primary-700`}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      aria-label={`Excluir modelo ${tpl.title}`}
                      title="Excluir modelo"
                      onClick={() => {
                        setPendingDeletion(tpl);
                      }}
                      className={`${chipActionClass} hover:bg-danger-50 hover:text-danger-700`}
                    >
                      ×
                    </button>
                  </>
                )}
              </span>
            );
          })}
        </div>
      ) : (
        <p className="text-[11px] text-neutral-900/65">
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
