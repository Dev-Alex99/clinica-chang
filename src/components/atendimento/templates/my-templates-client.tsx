"use client";

import { useEffect, useMemo, useState } from "react";
import type { ClinicalTemplateCategory } from "@/db/schema/enums";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { InfoIcon, PlusIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { TEMPLATE_CATEGORY_LABELS, templateCategoriesOf } from "@/lib/templates/template-content";
import type { TemplateDomain } from "@/lib/templates/template-content";
import type { ClinicalTemplateListItemDto } from "./template-schemas";
import {
  createTemplateRequest,
  deleteTemplateRequest,
  duplicateTemplateRequest,
  fetchTemplates,
  shareTemplateRequest,
  updateTemplateRequest,
} from "./template-api";
import type { TemplateResult } from "./template-api";
import { TemplateEditor } from "./template-editor";
import type { TemplateDraft } from "./template-editor";
import { emptyContentOf } from "./template-fields";
import { TEMPLATE_CATEGORY_GUIDES, templatesIntroOf } from "./template-guide";
import { TemplateRow } from "./template-row";

interface MyTemplatesClientProps {
  /** The professional's council domain; `null` for an ADMIN without council (clinic templates only). */
  readonly domain: TemplateDomain | null;
}

/**
 * The button that starts a new template of each category. A prescription kit has none: its
 * medications are added in the prescription builder, where "Salvar como modelo" creates it.
 */
const CREATE_LABELS: Readonly<Record<ClinicalTemplateCategory, string | null>> = {
  PRESCRIPTION: null,
  PRESCRIPTION_ITEM: "Novo medicamento favorito",
  EXAM_REQUEST: "Novo pedido de exame",
  MEDICAL_CERTIFICATE: "Novo atestado",
  ULTRASOUND_REPORT: "Novo laudo de ultrassonografia",
  SOAP_SNIPPET: "Novo trecho SOAP",
  PSYCHOLOGY_SESSION: "Novo modelo de sessão",
};

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

function draftBody(category: ClinicalTemplateCategory, draft: TemplateDraft) {
  return {
    title: draft.title.trim(),
    content: draft.content,
    ...(category === "SOAP_SNIPPET"
      ? {
          trigger:
            draft.trigger === null || draft.trigger.trim() === "" ? null : draft.trigger.trim(),
        }
      : {}),
  };
}

/** "Modelos": the professional's templates by category, with search, inline edit and sharing. */
export function MyTemplatesClient({ domain }: MyTemplatesClientProps) {
  const [templates, setTemplates] = useState<readonly ClinicalTemplateListItemDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<ClinicalTemplateCategory | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pendingDeletion, setPendingDeletion] = useState<ClinicalTemplateListItemDto | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchTemplates().then((result) => {
      if (cancelled) return;
      setIsLoading(false);
      if (result.ok) {
        setTemplates(result.value);
      } else {
        setErrorMessage(result.message);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const term = normalize(search.trim());
  const filtered = useMemo(() => {
    if (term.length === 0) return templates;
    return templates.filter(
      (template) =>
        normalize(template.title).includes(term) ||
        normalize(template.trigger ?? "").includes(term),
    );
  }, [templates, term]);

  async function run(
    request: Promise<TemplateResult<ClinicalTemplateListItemDto | null>>,
    onDone: (value: ClinicalTemplateListItemDto | null) => void,
    message: string,
  ): Promise<void> {
    setIsSaving(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    const result = await request;
    setIsSaving(false);
    if (!result.ok) {
      setErrorMessage(result.message);
      return;
    }
    onDone(result.value);
    setSuccessMessage(message);
  }

  function replaceTemplate(updated: ClinicalTemplateListItemDto | null): void {
    if (updated === null) return;
    setTemplates((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    setEditingId(null);
  }

  function appendTemplate(created: ClinicalTemplateListItemDto | null): void {
    if (created === null) return;
    setTemplates((prev) => [...prev, created]);
    setCreating(null);
  }

  const categories = templateCategoriesOf(domain ?? "MEDICAL");
  const isSearching = term.length > 0;
  const intro = templatesIntroOf(domain);

  function renderCategory(category: ClinicalTemplateCategory) {
    const inCategory = filtered.filter((template) => template.category === category);
    if (isSearching && inCategory.length === 0) return null;
    const createLabel = domain === null ? null : CREATE_LABELS[category];
    const isCreatingHere = creating === category;
    const guide = TEMPLATE_CATEGORY_GUIDES[category];
    return (
      <Panel
        key={category}
        title={TEMPLATE_CATEGORY_LABELS[category]}
        actions={
          createLabel === null || isCreatingHere ? undefined : (
            <Button
              size="sm"
              icon={<PlusIcon size="sm" />}
              onClick={() => {
                setCreating(category);
              }}
            >
              {createLabel}
            </Button>
          )
        }
      >
        <div className="flex flex-col gap-3">
          {isCreatingHere && (
            <TemplateEditor
              category={category}
              initial={{ title: "", trigger: null, content: emptyContentOf(category) }}
              saveLabel="Criar modelo"
              isSaving={isSaving}
              onCancel={() => {
                setCreating(null);
              }}
              onSave={(draft) => {
                void run(
                  createTemplateRequest({ category, ...draftBody(category, draft) }),
                  appendTemplate,
                  `Modelo "${draft.title.trim()}" criado.`,
                );
              }}
            />
          )}
          <p className="max-w-prose text-sm text-neutral-600">{guide.summary}</p>
          {inCategory.length === 0 ? (
            isCreatingHere ? null : (
              <div className="flex max-w-prose flex-col gap-1 rounded-md bg-neutral-50 px-3 py-2.5 text-sm text-neutral-700">
                {domain === null ? (
                  <p>Nenhum modelo da clínica nesta seção.</p>
                ) : (
                  <>
                    <p>{guide.example}</p>
                    <p>{guide.howToCreate}</p>
                  </>
                )}
              </div>
            )
          ) : (
            <ul className="divide-y divide-neutral-200">
              {inCategory.map((template) => (
                <li
                  key={template.id}
                  aria-label={template.title}
                  className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <TemplateRow
                    template={template}
                    canDuplicate={domain !== null}
                    isSaving={isSaving}
                    onEdit={() => {
                      setEditingId(template.id);
                    }}
                    onDuplicate={() => {
                      void run(
                        duplicateTemplateRequest(template.id),
                        appendTemplate,
                        `Modelo "${template.title}" duplicado.`,
                      );
                    }}
                    onShare={() => {
                      void run(
                        shareTemplateRequest(template.id),
                        appendTemplate,
                        `Modelo "${template.title}" compartilhado com a clínica.`,
                      );
                    }}
                    onDelete={() => {
                      setPendingDeletion(template);
                    }}
                  />
                  {editingId === template.id && (
                    <TemplateEditor
                      category={template.category}
                      initial={{
                        title: template.title,
                        trigger: template.trigger,
                        content: template.content ?? {},
                      }}
                      saveLabel="Salvar alterações"
                      isSaving={isSaving}
                      onCancel={() => {
                        setEditingId(null);
                      }}
                      onSave={(draft) => {
                        void run(
                          updateTemplateRequest(template.id, draftBody(template.category, draft)),
                          replaceTemplate,
                          `Modelo "${draft.title.trim()}" atualizado.`,
                        );
                      }}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Panel>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <PageHeader title="Modelos" description={intro.description} />
        <p className="flex items-start gap-2 text-sm text-neutral-700">
          <span className="mt-0.5 text-primary-700">
            <InfoIcon size="md" />
          </span>
          <span>{intro.privacyNote}</span>
        </p>
      </div>

      <div className="max-w-md">
        <Field label="Buscar modelo">
          {(control) => (
            <input
              {...control}
              type="search"
              placeholder="Título ou atalho"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
              }}
            />
          )}
        </Field>
      </div>

      {errorMessage !== null && <InlineAlert tone="error">{errorMessage}</InlineAlert>}
      {successMessage !== null && <InlineAlert tone="success">{successMessage}</InlineAlert>}

      {isLoading ? (
        <LoadingState label="Carregando modelos" rows={4} />
      ) : (
        categories.map(renderCategory)
      )}

      {!isLoading && isSearching && filtered.length === 0 && (
        <EmptyState
          title="Nenhum modelo encontrado."
          description="Busque por outro título ou atalho."
        />
      )}

      {pendingDeletion !== null && (
        <ConfirmDialog
          title={`Excluir o modelo "${pendingDeletion.title}"?`}
          message="Esta ação não pode ser desfeita."
          confirmLabel="Excluir"
          onConfirm={() => {
            const target = pendingDeletion;
            setPendingDeletion(null);
            void run(
              deleteTemplateRequest(target.id),
              () => {
                setTemplates((prev) => prev.filter((item) => item.id !== target.id));
              },
              `Modelo "${target.title}" removido.`,
            );
          }}
          onCancel={() => {
            setPendingDeletion(null);
          }}
        />
      )}
    </div>
  );
}
