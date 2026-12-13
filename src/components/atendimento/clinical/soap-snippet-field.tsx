"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { AutocompleteInput } from "@/components/shared/autocomplete-input";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { useListedShortcuts } from "@/lib/client/shortcuts/bound-shortcuts";
import { matchShortcut } from "@/lib/client/shortcuts/shortcut-map";
import { isComposingKey, keyboardPlatform } from "@/lib/client/shortcuts/use-shortcuts";
import { useDraftFieldError } from "../draft-field-errors";
import { useDraftField } from "./draft-store";
import type { DraftStore } from "./draft-store";
import { SaveSnippetForm } from "./save-snippet-form";
import {
  insertAsOneEdit,
  SECTION_OF_FIELD,
  snippetAtCursor,
  snippetsForField,
} from "./soap-snippets";
import type { SoapSnippet, SoapTextField } from "./soap-snippets";
import { appendDictatedText } from "./text-append";
import { VoiceDictationButton } from "./voice-dictation-button";

interface SoapSnippetFieldProps {
  readonly store: DraftStore;
  readonly field: SoapTextField;
  readonly label: string;
  readonly dictationLabel: string;
  readonly placeholder: string;
  readonly disabled: boolean;
  readonly snippets: readonly SoapSnippet[];
  readonly onSnippetSaved: () => void;
  /** Structured fields of the section, under its text (the vital signs of O). */
  readonly children?: ReactNode;
  /** Shown beside the label: the copy-forward button and badge. */
  readonly labelAccessory?: ReactNode;
}

interface Range {
  readonly start: number;
  readonly end: number;
}

const PICKER_LABEL = "Buscar trecho SOAP";

/**
 * One SOAP section: `.atalho` + `Tab` expands a snippet, `Ctrl+Espaço` opens the snippets of
 * the section, and the selected text can be saved as a new snippet (spec 03, D11).
 */
const SOAP_FIELD_SHORTCUTS = ["snippetPicker", "snippetExpand"] as const;

export function SoapSnippetField({
  store,
  field,
  label,
  dictationLabel,
  placeholder,
  disabled,
  snippets,
  onSnippetSaved,
  children,
  labelAccessory,
}: SoapSnippetFieldProps) {
  const value = useDraftField(store, field);
  const error = useDraftFieldError(field);
  const [hasFocus, setHasFocus] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingCaretRef = useRef<number | null>(null);
  // Bound by the field's own key handler, not `useShortcuts`; listed in the help dialog here.
  useListedShortcuts(SOAP_FIELD_SHORTCUTS);
  const [pickerRange, setPickerRange] = useState<Range | null>(null);
  const [pickerQuery, setPickerQuery] = useState("");
  const [selectionToSave, setSelectionToSave] = useState<string | null>(null);
  const [saveHint, setSaveHint] = useState<string | null>(null);

  useLayoutEffect(() => {
    const caret = pendingCaretRef.current;
    if (caret !== null && textareaRef.current !== null) {
      pendingCaretRef.current = null;
      textareaRef.current.setSelectionRange(caret, caret);
    }
  }, [value]);

  const handleTranscript = useCallback(
    (chunk: string): void => {
      store.updateField(field, (previous) => appendDictatedText(previous, chunk));
    },
    [store, field],
  );

  function insert(range: Range, text: string): void {
    const textarea = textareaRef.current;
    if (textarea === null) {
      return;
    }
    if (!insertAsOneEdit(textarea, range.start, range.end, text)) {
      const current = store.getSnapshot()[field];
      pendingCaretRef.current = range.start + text.length;
      store.setField(field, current.slice(0, range.start) + text + current.slice(range.end));
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (isComposingKey(event.nativeEvent)) {
      return;
    }
    const shortcut = matchShortcut(event, "SOAP_FIELD", keyboardPlatform());
    const { selectionStart: start, selectionEnd: end } = event.currentTarget;
    if (shortcut === "snippetPicker") {
      event.preventDefault();
      setPickerQuery("");
      setPickerRange({ start, end });
      return;
    }
    if (shortcut === "snippetExpand" && start === end) {
      const found = snippetAtCursor(snippets, event.currentTarget.value.slice(0, start));
      if (found !== null) {
        event.preventDefault();
        insert({ start: start - found.length, end }, found.snippet.text);
      }
    }
  }

  function closePicker(): void {
    setPickerRange(null);
    textareaRef.current?.focus();
  }

  return (
    <div
      onFocus={() => {
        setHasFocus(true);
      }}
      onBlur={(event) => {
        if (!(
          event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
        )) {
          setHasFocus(false);
        }
      }}
    >
      <Field label={label} name={field} error={error}>
        {(control) => (
          <textarea
            {...control}
            ref={textareaRef}
            data-soap-field={field}
            rows={4}
            disabled={disabled}
            value={value}
            aria-keyshortcuts="Control+Space"
            onChange={(event) => {
              store.setField(field, event.target.value);
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
          />
        )}
      </Field>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 empty:hidden">
        {labelAccessory}
        {!disabled && (
          <VoiceDictationButton ariaLabel={dictationLabel} onTranscript={handleTranscript} />
        )}
        {/* One "Salvar seleção" at a time: only the section being edited offers it. */}
        {!disabled && hasFocus && selectionToSave === null && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Salvar seleção como trecho de ${SECTION_OF_FIELD[field]}`}
            title="Salvar o texto selecionado como trecho (Ctrl+Espaço insere)"
            onMouseDown={(event) => {
              // Keeps the field's selection: the button must not take the focus first.
              event.preventDefault();
            }}
            onClick={() => {
              const textarea = textareaRef.current;
              const selected =
                textarea === null
                  ? ""
                  : textarea.value.slice(textarea.selectionStart, textarea.selectionEnd).trim();
              setSaveHint(
                selected.length === 0
                  ? "Selecione no campo o texto que deseja salvar como trecho."
                  : null,
              );
              setSelectionToSave(selected.length === 0 ? null : selected);
            }}
          >
            Salvar seleção
          </Button>
        )}
      </div>

      {pickerRange !== null && (
        <div
          className="mt-1"
          onBlur={(event) => {
            if (!(
              event.relatedTarget instanceof Node &&
              event.currentTarget.contains(event.relatedTarget)
            )) {
              setPickerRange(null);
            }
          }}
        >
          <AutocompleteInput<SoapSnippet>
            value={pickerQuery}
            onChange={setPickerQuery}
            items={snippetsForField(snippets, field)}
            getSearchText={(snippet) => `${snippet.trigger ?? ""} ${snippet.text}`}
            onSelect={(snippet) => {
              const range = pickerRange;
              setPickerRange(null);
              insert(range, snippet.text);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                closePicker();
              }
            }}
            autoFocus
            autoHighlight
            ariaLabel={PICKER_LABEL}
            placeholder="Buscar trecho SOAP por nome ou texto..."
            emptyMessage="Nenhum trecho para esta seção. Crie um na página Modelos ou salve uma seleção."
            renderOption={(snippet) => (
              <span className="block text-xs">
                <span className="font-semibold">{snippet.name}</span>
                {snippet.trigger !== null && (
                  <code className="ml-1.5 text-primary-700">.{snippet.trigger}</code>
                )}
                <span className="block truncate text-neutral-900/70">{snippet.text}</span>
              </span>
            )}
          />
        </div>
      )}

      {saveHint !== null && (
        <p role="status" className="mt-1 text-xs text-neutral-600">
          {saveHint}
        </p>
      )}
      {selectionToSave !== null && (
        <SaveSnippetForm
          section={SECTION_OF_FIELD[field]}
          text={selectionToSave}
          onCancel={() => setSelectionToSave(null)}
          onSaved={(message) => {
            setSelectionToSave(null);
            setSaveHint(message);
            onSnippetSaved();
          }}
        />
      )}
      {children !== undefined && children !== false && <div className="mt-2">{children}</div>}
    </div>
  );
}
