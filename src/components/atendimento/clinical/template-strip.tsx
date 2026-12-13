"use client";

import { useCallback, useEffect, useId, useState } from "react";
import type { ClinicalDocumentType, ClinicalTemplateCategory } from "@/db/schema/enums";
import { ActionMenu } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { PencilIcon } from "@/components/ui/icons";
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
import { ManageTemplatesLink } from "../templates/manage-templates-link";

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

const INPUT_CLASS =
  "block min-w-0 grow basis-48 rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 " +
  "placeholder:text-neutral-500 focus-visible:border-primary-600 focus-visible:outline-2 " +
  "focus-visible:outline-offset-1 focus-visible:outline-accent-600 pointer-coarse:min-h-11";

/** The favorite templates of one document category: apply, save, edit and delete. */
function CategoryTemplates({
  category,
  buildContent,
  onApply,
  onError,
  onSuccess,
}: CategoryTemplatesProps) {
  const headingId = useId();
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
    <section aria-labelledby={headingId} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h4 id={headingId} className="text-sm font-medium text-neutral-800">
          Modelos favoritos{templates.length > 0 ? ` (${templates.length})` : ""}
        </h4>
        <span className="flex flex-wrap items-center gap-3">
          <ManageTemplatesLink />
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={showSaveTemplateForm}
            onClick={() => {
              setShowSaveTemplateForm((prev) => !prev);
              onError(null);
            }}
          >
            {showSaveTemplateForm ? "Cancelar" : "Salvar como modelo"}
          </Button>
        </span>
      </div>

      {showSaveTemplateForm && (
        <div className="flex flex-wrap items-start gap-2">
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
            placeholder="Rinite alérgica padrão"
            className={INPUT_CLASS}
          />
          <Button
            variant="secondary"
            loading={isSaving}
            onClick={() => {
              void handleSaveTemplate();
            }}
          >
            Salvar
          </Button>
        </div>
      )}

      {editing !== null && (
        <div className="space-y-2 rounded-md border border-neutral-300 p-3">
          <Field label="Título do modelo">
            {(control) => (
              <input
                {...control}
                type="text"
                maxLength={160}
                value={editing.title}
                onChange={(event) => {
                  setEditing({ ...editing, title: event.target.value });
                }}
              />
            )}
          </Field>
          <label className="flex items-center gap-2 text-sm text-neutral-800 pointer-coarse:min-h-11">
            <input
              type="checkbox"
              checked={editing.replaceContent}
              onChange={(event) => {
                setEditing({ ...editing, replaceContent: event.target.checked });
              }}
              className="h-4 w-4 shrink-0 accent-primary-600"
            />
            Substituir o conteúdo pelo formulário atual
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setEditing(null);
              }}
            >
              Cancelar
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={isSaving}
              onClick={() => {
                void handleSaveEdit(editing);
              }}
            >
              Salvar alterações
            </Button>
          </div>
        </div>
      )}

      {isLoadingTemplates ? (
        <p className="text-sm text-neutral-600">Carregando modelos…</p>
      ) : templates.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {templates.map((tpl) => {
            const applicable = applicableTemplate(tpl);
            return (
              <li
                key={tpl.id}
                className="inline-flex max-w-full items-center gap-1 rounded-md border border-neutral-300 bg-white"
              >
                {applicable === null ? (
                  <span className="px-2.5 py-1.5 text-sm text-warning-text">
                    {tpl.title} · {INCOMPATIBLE_TEMPLATE_LABEL}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onApply(applicable);
                    }}
                    title={`Aplicar modelo "${tpl.title}"`}
                    className="min-w-0 truncate rounded-md px-2.5 py-1.5 text-left text-sm font-medium text-neutral-900 transition-colors hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11"
                  >
                    {tpl.title}
                  </button>
                )}
                {tpl.scope === "CLINIC" && (
                  <span className="mr-1.5 shrink-0 rounded-full border border-neutral-300 bg-neutral-100 px-2 py-0.5 text-xs text-neutral-700">
                    Clínica
                  </span>
                )}
                {tpl.canEdit && (
                  <ActionMenu
                    label={`Mais ações para o modelo ${tpl.title}`}
                    items={[
                      {
                        label: "Editar",
                        icon: <PencilIcon />,
                        onSelect: () => {
                          setEditing({ template: tpl, title: tpl.title, replaceContent: false });
                        },
                      },
                      {
                        label: "Excluir",
                        danger: true,
                        onSelect: () => {
                          setPendingDeletion(tpl);
                        },
                      },
                    ]}
                  />
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-neutral-600">Nenhum modelo salvo para este tipo de documento.</p>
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
    </section>
  );
}
