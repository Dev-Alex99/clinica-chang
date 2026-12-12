import type { ClinicalTemplateCategory } from "@/db/schema/enums";
import { apiFetch } from "@/lib/client/api-fetch";
import { UNEXPECTED_RESPONSE_MESSAGE } from "@/lib/client/api-response";
import {
  clinicalTemplateListResponseSchema,
  clinicalTemplateResponseSchema,
} from "./template-schemas";
import type { ClinicalTemplateDto, ClinicalTemplateListItemDto } from "./template-schemas";
import { extractApiErrorMessage } from "../clinical/types";

/** Client of `/api/v1/templates`: every answer is parsed before it reaches component state. */

export type TemplateResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

const COMMUNICATION_ERROR = "Erro de comunicação com o servidor. Tente novamente.";

export const INCOMPATIBLE_TEMPLATE_LABEL = "Modelo incompatível — edite ou remova";

/** The template as a form may apply it, or `null` when its stored content no longer fits. */
export function applicableTemplate(
  template: ClinicalTemplateListItemDto,
): ClinicalTemplateDto | null {
  const { content } = template;
  if (!template.compatible || content === null) {
    return null;
  }
  return { ...template, content };
}

async function readJson(response: Response): Promise<unknown> {
  return response.json().catch(() => null);
}

export async function fetchTemplates(
  category?: ClinicalTemplateCategory,
): Promise<TemplateResult<readonly ClinicalTemplateListItemDto[]>> {
  const query = category === undefined ? "" : `?category=${encodeURIComponent(category)}`;
  try {
    const response = await apiFetch(`/api/v1/templates${query}`, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    const json = await readJson(response);
    if (!response.ok) {
      return {
        ok: false,
        message: extractApiErrorMessage(json, "Não foi possível carregar os modelos."),
      };
    }
    const parsed = clinicalTemplateListResponseSchema.safeParse(json);
    return parsed.success
      ? { ok: true, value: parsed.data.data }
      : { ok: false, message: UNEXPECTED_RESPONSE_MESSAGE };
  } catch {
    return { ok: false, message: COMMUNICATION_ERROR };
  }
}

async function sendTemplateMutation(
  url: string,
  method: "POST" | "PATCH",
  body: unknown,
  fallback: string,
): Promise<TemplateResult<ClinicalTemplateListItemDto>> {
  try {
    const response = await apiFetch(url, {
      method,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = await readJson(response);
    if (!response.ok) {
      return { ok: false, message: extractApiErrorMessage(json, fallback) };
    }
    const parsed = clinicalTemplateResponseSchema.safeParse(json);
    return parsed.success
      ? { ok: true, value: parsed.data.data }
      : { ok: false, message: UNEXPECTED_RESPONSE_MESSAGE };
  } catch {
    return { ok: false, message: COMMUNICATION_ERROR };
  }
}

export interface NewTemplateBody {
  readonly category: ClinicalTemplateCategory;
  readonly title: string;
  readonly content: unknown;
  readonly trigger?: string | null;
}

export interface TemplateChangeBody {
  readonly title?: string;
  readonly content?: unknown;
  readonly trigger?: string | null;
}

export function createTemplateRequest(
  body: NewTemplateBody,
): Promise<TemplateResult<ClinicalTemplateListItemDto>> {
  return sendTemplateMutation(
    "/api/v1/templates",
    "POST",
    body,
    "Não foi possível salvar o modelo.",
  );
}

export function updateTemplateRequest(
  id: string,
  body: TemplateChangeBody,
): Promise<TemplateResult<ClinicalTemplateListItemDto>> {
  return sendTemplateMutation(
    `/api/v1/templates/${encodeURIComponent(id)}`,
    "PATCH",
    body,
    "Não foi possível atualizar o modelo.",
  );
}

export function shareTemplateRequest(
  id: string,
): Promise<TemplateResult<ClinicalTemplateListItemDto>> {
  return sendTemplateMutation(
    `/api/v1/templates/${encodeURIComponent(id)}/share`,
    "POST",
    undefined,
    "Não foi possível compartilhar o modelo.",
  );
}

export function duplicateTemplateRequest(
  id: string,
): Promise<TemplateResult<ClinicalTemplateListItemDto>> {
  return sendTemplateMutation(
    `/api/v1/templates/${encodeURIComponent(id)}/duplicate`,
    "POST",
    undefined,
    "Não foi possível duplicar o modelo.",
  );
}

export async function deleteTemplateRequest(id: string): Promise<TemplateResult<null>> {
  try {
    const response = await apiFetch(`/api/v1/templates/${encodeURIComponent(id)}`, {
      method: "DELETE",
      credentials: "same-origin",
    });
    if (!response.ok) {
      return {
        ok: false,
        message: extractApiErrorMessage(
          await readJson(response),
          "Não foi possível excluir o modelo.",
        ),
      };
    }
    return { ok: true, value: null };
  } catch {
    return { ok: false, message: COMMUNICATION_ERROR };
  }
}
