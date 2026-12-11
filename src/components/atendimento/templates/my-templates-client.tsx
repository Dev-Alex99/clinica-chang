"use client";

import { useEffect, useId, useMemo, useState } from "react";
import type { ClinicalTemplateCategory } from "@/db/schema/enums";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { TEMPLATE_CATEGORY_LABELS, templateCategoriesOf } from "@/lib/templates/template-content";
import type { TemplateDomain } from "@/lib/templates/template-content";
import type { ClinicalTemplateListItemDto } from "../clinical/api-schemas";
import {
  INCOMPATIBLE_TEMPLATE_LABEL,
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

interface MyTemplatesClientProps {
  /** The professional's council domain; `null` for an ADMIN without council (clinic templates only). */
  readonly domain: TemplateDomain | null;
}

/** What "Meus modelos" creates from scratch: the text templates no other screen saves. */
const CREATABLE: Readonly<
  Record<TemplateDomain, { readonly category: ClinicalTemplateCategory; readonly label: string }>
> = {
  MEDICAL: { category: "SOAP_SNIPPET", label: "Novo trecho SOAP" },
  PSYCHOLOGY: { category: "PSYCHOLOGY_SESSION", label: "Novo modelo de sessão" },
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

const actionClass =
  "rounded-md border border-[#9ED8DF] bg-white px-2 py-0.5 text-xs font-semibold text-[#1E7A84] hover:bg-[#E6F6F8] disabled:opacity-50";

/** "Meus modelos": the professional's templates by category, with search, inline edit and sharing. */
export function MyTemplatesClient({ domain }: MyTemplatesClientProps) {
  const [templates, setTemplates] = useState<readonly ClinicalTemplateListItemDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [pendingDeletion, setPendingDeletion] = useState<ClinicalTemplateListItemDto | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const idPrefix = useId();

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

  const filtered = useMemo(() => {
    const term = normalize(search.trim());
    if (term.length === 0) return templates;
    return templates.filter(
      (template) =>
        normalize(template.title).includes(term) ||
        normalize(template.trigger ?? "").includes(term),
    );
  }, [templates, search]);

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
    setIsCreating(false);
  }

  const creatable = domain === null ? null : CREATABLE[domain];
  const categories = templateCategoriesOf(domain ?? "MEDICAL");

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4">
      <header className="space-y-1">
        <h1 className="text-xl font-bold text-[#263547]">Meus modelos</h1>
        <p
          role="note"
          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          Modelos não devem conter dados de pacientes.
        </p>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          aria-label="Buscar modelo"
          placeholder="Buscar por título ou atalho"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
          className="min-w-0 flex-1 rounded-lg border border-[#C3E7EC] bg-white px-3 py-1.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
        />
        {creatable !== null && !isCreating && (
          <button
            type="button"
            onClick={() => {
              setIsCreating(true);
            }}
            className="rounded-lg bg-[#1E7A84] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#17626A]"
          >
            {creatable.label}
          </button>
        )}
      </div>

      <div aria-live="polite">
        {errorMessage !== null && (
          <p role="alert" className="text-sm text-red-700">
            {errorMessage}
          </p>
        )}
        {successMessage !== null && <p className="text-sm text-[#1E7A84]">{successMessage}</p>}
      </div>

      {creatable !== null && isCreating && (
        <TemplateEditor
          category={creatable.category}
          initial={{ title: "", trigger: null, content: emptyContentOf(creatable.category) }}
          saveLabel="Criar modelo"
          isSaving={isSaving}
          onCancel={() => {
            setIsCreating(false);
          }}
          onSave={(draft) => {
            void run(
              createTemplateRequest({
                category: creatable.category,
                ...draftBody(creatable.category, draft),
              }),
              appendTemplate,
              `Modelo "${draft.title.trim()}" criado.`,
            );
          }}
        />
      )}

      {isLoading ? (
        <p className="text-sm text-[#263547]/70">Carregando modelos...</p>
      ) : (
        categories.map((category) => {
          const inCategory = filtered.filter((template) => template.category === category);
          if (inCategory.length === 0) return null;
          const headingId = `${idPrefix}-${category}`;
          return (
            <section key={category} aria-labelledby={headingId} className="space-y-2">
              <h2
                id={headingId}
                className="text-sm font-bold uppercase tracking-wide text-[#1E7A84]"
              >
                {TEMPLATE_CATEGORY_LABELS[category]}
              </h2>
              <ul className="space-y-2">
                {inCategory.map((template) => (
                  <li
                    key={template.id}
                    aria-label={template.title}
                    className="space-y-2 rounded-xl border border-[#C3E7EC] bg-white p-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#263547]">{template.title}</span>
                      {template.trigger !== null && (
                        <code className="rounded bg-slate-100 px-1 text-xs text-[#263547]">
                          .{template.trigger}
                        </code>
                      )}
                      {template.scope === "CLINIC" && (
                        <span className="rounded bg-[#E6F6F8] px-1.5 text-[10px] font-bold uppercase text-[#1E7A84]">
                          Clínica
                        </span>
                      )}
                      {!template.compatible && (
                        <span className="text-xs font-semibold text-amber-800">
                          {INCOMPATIBLE_TEMPLATE_LABEL}
                        </span>
                      )}
                      <span className="ml-auto flex flex-wrap gap-1.5">
                        {template.canEdit && (
                          <button
                            type="button"
                            className={actionClass}
                            onClick={() => {
                              setEditingId(template.id);
                            }}
                          >
                            Editar
                          </button>
                        )}
                        {domain !== null && template.compatible && (
                          <button
                            type="button"
                            className={actionClass}
                            disabled={isSaving}
                            onClick={() => {
                              void run(
                                duplicateTemplateRequest(template.id),
                                appendTemplate,
                                `Modelo "${template.title}" duplicado.`,
                              );
                            }}
                          >
                            Duplicar
                          </button>
                        )}
                        {template.isOwn &&
                          template.scope === "PERSONAL" &&
                          template.compatible &&
                          template.category !== "PSYCHOLOGY_SESSION" && (
                            <button
                              type="button"
                              className={actionClass}
                              disabled={isSaving}
                              onClick={() => {
                                void run(
                                  shareTemplateRequest(template.id),
                                  appendTemplate,
                                  `Modelo "${template.title}" compartilhado com a clínica.`,
                                );
                              }}
                            >
                              Compartilhar com a clínica
                            </button>
                          )}
                        {template.canEdit && (
                          <button
                            type="button"
                            className={`${actionClass} border-red-200 text-red-700 hover:bg-red-50`}
                            onClick={() => {
                              setPendingDeletion(template);
                            }}
                          >
                            Excluir
                          </button>
                        )}
                      </span>
                    </div>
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
            </section>
          );
        })
      )}

      {!isLoading && filtered.length === 0 && (
        <p className="text-sm text-[#263547]/70">Nenhum modelo encontrado.</p>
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
