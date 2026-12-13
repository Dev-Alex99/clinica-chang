"use client";

import { useEffect, useState } from "react";
import type { BiologicalSex } from "@/db/schema/enums";
import { AutocompleteInput } from "@/components/shared/autocomplete-input";
import type { AutocompleteSelection } from "@/components/shared/autocomplete-input";
import { apiFetch } from "@/lib/client/api-fetch";
import { addCode, CODE_SYSTEM_LABELS, codeChips, removeCode } from "./clinical-codes";
import type { ClinicalCodes, CodeChip, CodeSystem } from "./clinical-codes";
import type { PromoteCode } from "./promote-code";
import type { ClinicalCodeOption } from "./types";

/** Where `Alt+D` puts the focus. */
export const CODE_SEARCH_INPUT_ID = "soap-code-search";
const SEARCH_LABEL = "Buscar CID-10 ou CIAP-2";
const SEARCH_DELAY_MS = 220;
const RESULTS_PER_SYSTEM = 8;

type SexRestriction = "FEMALE" | "MALE";

const SEX_LABELS: Readonly<Record<SexRestriction, string>> = {
  FEMALE: "feminino",
  MALE: "masculino",
};

interface CodeOption {
  readonly id: string;
  readonly name: string;
  readonly system: CodeSystem;
  readonly code: string;
  readonly descriptionPt: string;
  readonly sexRestriction: SexRestriction | null;
}

interface CodeAutocompleteProps {
  readonly codes: ClinicalCodes;
  readonly disabled: boolean;
  readonly onChange: (next: ClinicalCodes) => void;
  /** "Adicionar aos problemas ativos" on each chip (and `Alt+Shift+P` on the focused chip). */
  readonly onPromote?: PromoteCode | undefined;
  /** For the warning on a CID-10 that applies only to the other sex (spec 04, D9). */
  readonly patientSex?: BiologicalSex | undefined;
}

function sexRestrictionOf(option: object): SexRestriction | null {
  if (!("sexRestriction" in option)) {
    return null;
  }
  return option.sexRestriction === "FEMALE" || option.sexRestriction === "MALE"
    ? option.sexRestriction
    : null;
}

/** The non-blocking warning for a code restricted to the sex the patient is not registered with. */
function sexMismatchWarning(
  code: string,
  restriction: SexRestriction,
  patientSex: BiologicalSex | undefined,
): string | null {
  if ((patientSex !== "FEMALE" && patientSex !== "MALE") || patientSex === restriction) {
    return null;
  }
  return `O CID-10 ${code} se aplica apenas ao sexo ${SEX_LABELS[restriction]}, e o sexo registrado do paciente é ${SEX_LABELS[patientSex]}. Confira o código.`;
}

function isClinicalCodeOption(item: unknown): item is ClinicalCodeOption {
  return (
    typeof item === "object" &&
    item !== null &&
    "code" in item &&
    typeof item.code === "string" &&
    "descriptionPt" in item &&
    typeof item.descriptionPt === "string"
  );
}

async function searchSystem(
  system: CodeSystem,
  query: string,
  signal: AbortSignal,
): Promise<readonly CodeOption[]> {
  const url = `/api/v1/catalog/codes?system=${system}&q=${encodeURIComponent(query)}&limit=${RESULTS_PER_SYSTEM}`;
  const response = await apiFetch(url, { method: "GET", credentials: "same-origin", signal });
  if (!response.ok) {
    return [];
  }
  const json: unknown = await response.json();
  if (typeof json !== "object" || json === null || !("data" in json) || !Array.isArray(json.data)) {
    return [];
  }
  return json.data.filter(isClinicalCodeOption).map((option) => ({
    id: `${system}:${option.code}`,
    name: `${CODE_SYSTEM_LABELS[system]} ${option.code} — ${option.descriptionPt}`,
    system,
    code: option.code,
    descriptionPt: option.descriptionPt,
    sexRestriction: sexRestrictionOf(option),
  }));
}

/**
 * One keyboard-first search over CID-10 and CIAP-2 (spec 03, D11). `Enter` adds the code
 * (principal if there is none), `Shift+Enter` makes it the principal, `Backspace` in the empty
 * search removes the last chip and `Esc` closes the list.
 */
export function CodeAutocomplete({
  codes,
  disabled,
  onChange,
  onPromote,
  patientSex,
}: CodeAutocompleteProps) {
  const [query, setQuery] = useState("");
  const [promotingKey, setPromotingKey] = useState<string | null>(null);
  const [promoteMessage, setPromoteMessage] = useState<string | null>(null);
  const [options, setOptions] = useState<readonly CodeOption[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  // Sex restrictions of the prontuário's CID-10 codes (`null`: none), as the search returned them
  // when picked or, for codes already saved or copied forward, as looked up below (review N28).
  const [restrictions, setRestrictions] = useState<Readonly<Record<string, SexRestriction | null>>>(
    {},
  );
  const chips = codeChips(codes);
  const sexWarnings = chips.flatMap((chip) => {
    const restriction = chip.system === "CID10" ? restrictions[chip.code] : undefined;
    const warning =
      restriction === undefined || restriction === null
        ? null
        : sexMismatchWarning(chip.code, restriction, patientSex);
    return warning === null ? [] : [{ code: chip.code, warning }];
  });
  const sexKnown = patientSex === "FEMALE" || patientSex === "MALE";
  const uncheckedCodes = chips
    .filter((chip) => chip.system === "CID10" && !Object.hasOwn(restrictions, chip.code))
    .map((chip) => chip.code)
    .join(" ");

  useEffect(() => {
    if (disabled || !sexKnown || uncheckedCodes.length === 0) {
      return;
    }
    const controller = new AbortController();
    void Promise.all(
      uncheckedCodes.split(" ").map(async (code) => {
        const found = await searchSystem("CID10", code, controller.signal);
        return [
          code,
          found.find((option) => option.code === code)?.sexRestriction ?? null,
        ] as const;
      }),
    )
      .then((entries) => {
        setRestrictions((current) => ({ ...current, ...Object.fromEntries(entries) }));
      })
      .catch(() => {
        // The warning is a convenience: a failed lookup leaves the codes unchecked.
      });
    return () => {
      controller.abort();
    };
  }, [disabled, sexKnown, uncheckedCodes]);

  useEffect(() => {
    const trimmed = query.trim();
    if (disabled || trimmed.length === 0) {
      setOptions([]);
      setIsSearching(false);
      return;
    }
    const controller = new AbortController();
    // Results of an older query must never be picked with Enter.
    setOptions([]);
    setIsSearching(true);
    const timer = setTimeout(() => {
      void Promise.all([
        searchSystem("CID10", trimmed, controller.signal),
        searchSystem("CIAP2", trimmed, controller.signal),
      ])
        .then(([cid10, ciap2]) => {
          setOptions([...cid10, ...ciap2]);
          setIsSearching(false);
        })
        .catch(() => {
          // An aborted or failed search leaves the previous results; the doctor can type again.
        });
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [disabled, query]);

  function handleSelect(option: CodeOption, selection: AutocompleteSelection): void {
    onChange(addCode(codes, option.system, option.code, selection.shiftKey));
    if (option.system === "CID10") {
      setRestrictions((current) => ({ ...current, [option.code]: option.sexRestriction }));
    }
    setQuery("");
    setOptions([]);
  }

  async function promote(chip: CodeChip): Promise<void> {
    const key = `${chip.system}:${chip.code}`;
    if (onPromote === undefined || promotingKey !== null) {
      return;
    }
    setPromotingKey(key);
    setPromoteMessage(null);
    setPromoteMessage(await onPromote(chip.system, chip.code));
    setPromotingKey(null);
  }

  return (
    <div>
      <label
        id={`${CODE_SEARCH_INPUT_ID}-label`}
        htmlFor={disabled ? undefined : CODE_SEARCH_INPUT_ID}
        className="mb-1 block text-sm font-medium text-neutral-800"
      >
        CID-10 e CIAP-2
      </label>

      {chips.length > 0 ? (
        <ul
          aria-labelledby={`${CODE_SEARCH_INPUT_ID}-label`}
          className="mb-1.5 flex flex-wrap gap-1"
        >
          {chips.map((chip) => (
            <li
              key={`${chip.system}:${chip.code}`}
              aria-label={`${CODE_SYSTEM_LABELS[chip.system]} ${chip.code}${chip.isPrimary ? " (principal)" : ""}`}
              tabIndex={onPromote === undefined ? undefined : 0}
              aria-keyshortcuts={onPromote === undefined ? undefined : "Alt+Shift+P"}
              onKeyDown={(event) => {
                if (
                  event.altKey &&
                  event.shiftKey &&
                  !event.ctrlKey &&
                  !event.metaKey &&
                  event.code === "KeyP"
                ) {
                  event.preventDefault();
                  void promote(chip);
                }
              }}
              className="inline-flex items-center gap-1 rounded-full border border-primary-300 bg-primary-50 px-2 py-0.5 text-xs font-semibold text-neutral-900"
            >
              <span className="text-xs uppercase text-primary-700">
                {CODE_SYSTEM_LABELS[chip.system]}
              </span>
              <span className="font-mono text-xs">{chip.code}</span>
              {chip.isPrimary && (
                <span className="rounded-md bg-primary-600 px-1 text-xs font-bold uppercase text-white">
                  Principal
                </span>
              )}
              {onPromote !== undefined && (
                <button
                  type="button"
                  aria-label={`Adicionar ${chip.code} aos problemas ativos`}
                  title="Adicionar aos problemas ativos (Alt+Shift+P)"
                  disabled={promotingKey !== null}
                  onClick={() => {
                    void promote(chip);
                  }}
                  className="rounded-full px-1 text-xs font-bold text-primary-700 transition-colors hover:bg-primary-200/40 hover:text-neutral-900 disabled:opacity-50"
                >
                  {promotingKey === `${chip.system}:${chip.code}` ? "…" : "+ Problema"}
                </button>
              )}
              {!disabled && (
                <button
                  type="button"
                  aria-label={`Remover código ${chip.code}`}
                  onClick={() => {
                    onChange(removeCode(codes, chip));
                  }}
                  className="rounded-full px-0.5 text-primary-700 transition-colors hover:bg-primary-200/40 hover:text-neutral-900"
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        disabled && <p className="text-xs text-neutral-500">Nenhum código registrado.</p>
      )}
      <p role="status" className="mb-1 text-sm font-medium text-primary-700 empty:hidden">
        {promoteMessage}
      </p>
      {sexWarnings.map(({ code, warning }) => (
        <p
          key={code}
          role="alert"
          className="mb-1 rounded-lg border border-warning-300 bg-warning-50 px-2 py-1 text-xs font-semibold text-warning-800"
        >
          {warning}
        </p>
      ))}

      {!disabled && (
        <>
          <AutocompleteInput<CodeOption>
            id={CODE_SEARCH_INPUT_ID}
            value={query}
            onChange={setQuery}
            items={options}
            onSelect={handleSelect}
            serverFiltered
            loading={isSearching}
            maxResults={RESULTS_PER_SYSTEM * 2}
            ariaLabel={SEARCH_LABEL}
            className="rounded-md! border-neutral-300! placeholder:text-neutral-500!"
            placeholder="Buscar CID-10 ou CIAP-2 (ex.: J30, asma, R97)..."
            emptyMessage={`Nenhum código encontrado para “${query.trim()}”.`}
            onKeyDown={(event) => {
              const last = chips.at(-1);
              if (event.key === "Backspace" && query.length === 0 && last !== undefined) {
                event.preventDefault();
                onChange(removeCode(codes, last));
              }
            }}
            renderOption={(option) => (
              <span className="flex items-start gap-2 text-xs">
                <span className="shrink-0 rounded-md bg-primary-600 px-1.5 py-0.5 font-mono text-xs font-semibold text-white">
                  {CODE_SYSTEM_LABELS[option.system]} {option.code}
                </span>
                <span className="text-neutral-900">— {option.descriptionPt}</span>
              </span>
            )}
          />
          <p className="mt-1 text-xs text-neutral-600">
            Enter adiciona (principal se não houver) · Shift+Enter define como principal · Backspace
            remove o último
          </p>
        </>
      )}
    </div>
  );
}
