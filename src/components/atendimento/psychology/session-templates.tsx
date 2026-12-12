"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { Field } from "@/components/ui/field";
import {
  parseTemplateContent,
  PSYCHOLOGY_SESSION_FIELD_LABELS,
  PSYCHOLOGY_SESSION_TEXT_FIELDS,
} from "@/lib/templates/template-content";
import type {
  PsychologySessionTextField,
  TemplateContentOf,
} from "@/lib/templates/template-content";
import { fetchTemplates, INCOMPATIBLE_TEMPLATE_LABEL } from "../templates/template-api";
import type { SessionFormState } from "./workspace-model";

export type SessionTemplateFields = TemplateContentOf<"PSYCHOLOGY_SESSION">["fields"];

interface SessionTemplateOption {
  readonly id: string;
  readonly title: string;
  /** `null` when the stored content no longer fits: listed, never applied. */
  readonly fields: SessionTemplateFields | null;
}

function hasText(value: string | null | undefined): value is string {
  return value !== null && value !== undefined && value.trim().length > 0;
}

/** The fields the template would fill but that already hold text: they are kept as they are. */
export function occupiedTemplateFields(
  form: SessionFormState,
  fields: SessionTemplateFields,
): readonly PsychologySessionTextField[] {
  return PSYCHOLOGY_SESSION_TEXT_FIELDS.filter(
    (field) => hasText(fields[field]) && hasText(form[field]),
  );
}

/** Fills only the empty fields of `form` with the template's text. */
export function fillEmptyFields(
  form: SessionFormState,
  fields: SessionTemplateFields,
): SessionFormState {
  const next: SessionFormState = { ...form };
  for (const field of PSYCHOLOGY_SESSION_TEXT_FIELDS) {
    const text = fields[field];
    if (hasText(text) && !hasText(form[field])) {
      next[field] = text;
    }
  }
  return next;
}

export interface PsychologySessionTemplatesProps {
  readonly form: SessionFormState;
  readonly disabled: boolean;
  /** Applies the template to the latest form: only its empty fields change. */
  readonly onApply: (fields: SessionTemplateFields) => void;
}

/**
 * The psychologist's own `PSYCHOLOGY_SESSION` templates (never shared with the clinic, spec 03 D8).
 * A template fills only the empty fields; when a field it would fill holds text, it asks first.
 */
export function PsychologySessionTemplates({
  form,
  disabled,
  onApply,
}: PsychologySessionTemplatesProps) {
  const [options, setOptions] = useState<readonly SessionTemplateOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [pending, setPending] = useState<{
    readonly option: SessionTemplateOption;
    readonly fields: SessionTemplateFields;
    readonly occupied: readonly PsychologySessionTextField[];
  } | null>(null);

  useEffect(() => {
    let active = true;
    void fetchTemplates("PSYCHOLOGY_SESSION").then((result) => {
      if (!active) {
        return;
      }
      if (!result.ok) {
        setLoadError(result.message);
        return;
      }
      setOptions(
        result.value.map((template) => {
          const parsed = template.compatible
            ? parseTemplateContent("PSYCHOLOGY_SESSION", template.content)
            : null;
          const fields =
            parsed !== null && parsed.ok && "fields" in parsed.content
              ? parsed.content.fields
              : null;
          return { id: template.id, title: template.title, fields };
        }),
      );
    });
    return () => {
      active = false;
    };
  }, []);

  function handleApply(): void {
    const option = options?.find((item) => item.id === selectedId);
    if (option === undefined || option.fields === null) {
      return;
    }
    const occupied = occupiedTemplateFields(form, option.fields);
    if (occupied.length > 0) {
      setPending({ option, fields: option.fields, occupied });
      return;
    }
    onApply(option.fields);
  }

  const selected = options?.find((item) => item.id === selectedId);

  return (
    <div className="border-b border-neutral-200 pb-4">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <Field label="Modelo de sessão">
            {(control) => (
              <select
                {...control}
                value={selectedId}
                disabled={disabled || options === null || options.length === 0}
                onChange={(event) => setSelectedId(event.target.value)}
              >
                <option value="">
                  {options !== null && options.length === 0
                    ? "Nenhum modelo de sessão salvo"
                    : "Escolha um modelo"}
                </option>
                {(options ?? []).map((option) => (
                  <option key={option.id} value={option.id} disabled={option.fields === null}>
                    {option.fields === null
                      ? `${option.title} — ${INCOMPATIBLE_TEMPLATE_LABEL}`
                      : option.title}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <Button
          variant="secondary"
          disabled={disabled || selected === undefined || selected.fields === null}
          onClick={handleApply}
        >
          Aplicar modelo
        </Button>
      </div>
      <p className="mt-1.5 text-xs text-neutral-600">
        Modelos não devem conter dados de pacientes.{" "}
        <Link
          href="/atendimento/modelos"
          className="font-medium text-primary-700 underline underline-offset-2 hover:text-primary-800"
        >
          Gerenciar meus modelos
        </Link>
      </p>
      {loadError !== null && (
        <p role="status" className="mt-1 text-xs text-danger-text">
          {loadError}
        </p>
      )}

      {pending !== null && (
        <DialogFrame
          title={`Aplicar o modelo “${pending.option.title}”?`}
          size="sm"
          onClose={() => setPending(null)}
          actions={
            <>
              <Button variant="secondary" data-autofocus onClick={() => setPending(null)}>
                Cancelar
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setPending(null);
                  onApply(pending.fields);
                }}
              >
                Aplicar aos campos vazios
              </Button>
            </>
          }
        >
          <p className="text-sm text-neutral-700">
            {`${pending.occupied.length === 1 ? "O campo" : "Os campos"} ${pending.occupied
              .map((field) => PSYCHOLOGY_SESSION_FIELD_LABELS[field])
              .join(", ")} já ${pending.occupied.length === 1 ? "tem" : "têm"} texto e ${
              pending.occupied.length === 1 ? "será mantido" : "serão mantidos"
            }. O modelo preencherá apenas os campos vazios.`}
          </p>
        </DialogFrame>
      )}
    </div>
  );
}
