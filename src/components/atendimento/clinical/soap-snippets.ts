"use client";

import { useCallback, useEffect, useState } from "react";
import { soapSnippetContentSchema } from "@/lib/templates/template-content";
import type { SoapSnippetSection } from "@/lib/templates/template-content";
import { fetchTemplates } from "../templates/template-api";
import type { ClinicalTemplateListItemDto } from "../templates/template-schemas";

export type SoapTextField = "subjective" | "objective" | "assessment" | "plan";

export const SECTION_OF_FIELD: Readonly<Record<SoapTextField, Exclude<SoapSnippetSection, "ANY">>> =
  {
    subjective: "S",
    objective: "O",
    assessment: "A",
    plan: "P",
  };

/** A doctor's SOAP snippet (`SOAP_SNIPPET` template) as the SOAP fields use it. */
export interface SoapSnippet {
  readonly id: string;
  /** `name` is the title the picker lists and searches. */
  readonly name: string;
  readonly trigger: string | null;
  readonly section: SoapSnippetSection;
  readonly text: string;
  /** Which of the snippets sharing a trigger `.trigger` expands: see {@link snippetAtCursor}. */
  readonly scope: "PERSONAL" | "CLINIC";
  readonly isOwn: boolean;
}

/** Templates whose content no longer fits are left out: they cannot be applied. */
export function snippetsFromTemplates(
  templates: readonly ClinicalTemplateListItemDto[],
): readonly SoapSnippet[] {
  return templates.flatMap((template) => {
    const content = soapSnippetContentSchema.safeParse(template.content);
    if (template.category !== "SOAP_SNIPPET" || !template.compatible || !content.success) {
      return [];
    }
    return [
      {
        id: template.id,
        name: template.title,
        trigger: template.trigger,
        ...content.data,
        scope: template.scope,
        isOwn: template.isOwn,
      },
    ];
  });
}

export function snippetsForField(
  snippets: readonly SoapSnippet[],
  field: SoapTextField,
): readonly SoapSnippet[] {
  const section = SECTION_OF_FIELD[field];
  return snippets.filter((snippet) => snippet.section === section || snippet.section === "ANY");
}

const TRIGGER_BEFORE_CURSOR = /\.([a-z0-9-]{2,24})$/;

/**
 * Triggers are unique per scope only, so a doctor's PERSONAL `.hda` can coexist with a colleague's
 * CLINIC `.hda` (review I10). The doctor's own wording wins: PERSONAL, then their own CLINIC
 * snippet, then a colleague's.
 */
function precedence(snippet: SoapSnippet): number {
  if (snippet.scope === "PERSONAL") {
    return 0;
  }
  return snippet.isOwn ? 1 : 2;
}

/** The snippet whose `.trigger` ends the text before the cursor, and how many characters it spans. */
export function snippetAtCursor(
  snippets: readonly SoapSnippet[],
  textBeforeCursor: string,
): { readonly snippet: SoapSnippet; readonly length: number } | null {
  const match = TRIGGER_BEFORE_CURSOR.exec(textBeforeCursor);
  const trigger = match?.[1];
  if (match === null || trigger === undefined) {
    return null;
  }
  const snippet = snippets
    .filter((candidate) => candidate.trigger === trigger)
    .reduce<SoapSnippet | undefined>(
      (best, candidate) =>
        best === undefined || precedence(candidate) < precedence(best) ? candidate : best,
      undefined,
    );
  return snippet === undefined ? null : { snippet, length: match[0].length };
}

/**
 * Replaces `start`–`end` of the field with `text` as one native edit, so a single Ctrl+Z
 * undoes it. Returns `false` when the browser cannot (no `insertText` command): the caller then
 * writes the new value itself.
 */
export function insertAsOneEdit(
  field: HTMLTextAreaElement,
  start: number,
  end: number,
  text: string,
): boolean {
  field.focus();
  field.setSelectionRange(start, end);
  return (
    typeof document.execCommand === "function" && document.execCommand("insertText", false, text)
  );
}

/** The signed-in doctor's snippets; a failed load leaves the fields without snippets, still usable. */
export function useSoapSnippets(enabled: boolean): {
  readonly snippets: readonly SoapSnippet[];
  readonly reload: () => void;
} {
  const [snippets, setSnippets] = useState<readonly SoapSnippet[]>([]);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let isCurrent = true;
    void fetchTemplates("SOAP_SNIPPET").then((result) => {
      if (isCurrent && result.ok) {
        setSnippets(snippetsFromTemplates(result.value));
      }
    });
    return () => {
      isCurrent = false;
    };
  }, [enabled, version]);

  const reload = useCallback((): void => {
    setVersion((current) => current + 1);
  }, []);
  return { snippets, reload };
}
