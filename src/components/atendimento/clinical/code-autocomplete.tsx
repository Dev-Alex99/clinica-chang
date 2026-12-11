"use client";

import { useEffect, useId, useState } from "react";
import type { ClinicalCodeOption } from "./types";
import { apiFetch } from "@/lib/client/api-fetch";

interface CodeAutocompleteProps {
  readonly system: "CID10" | "CIAP2";
  readonly label: string;
  readonly placeholder: string;
  readonly selectedCodes: readonly string[];
  readonly maxCodes?: number;
  readonly disabled: boolean;
  readonly onAddCode: (code: string) => void;
  readonly onRemoveCode: (code: string) => void;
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

export function CodeAutocomplete({
  system,
  label,
  placeholder,
  selectedCodes,
  maxCodes,
  disabled,
  onAddCode,
  onRemoveCode,
}: CodeAutocompleteProps) {
  const inputId = useId();
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<readonly ClinicalCodeOption[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  const reachedMax = maxCodes !== undefined && selectedCodes.length >= maxCodes;

  useEffect(() => {
    if (disabled || reachedMax) {
      setOptions([]);
      return;
    }

    const trimmed = query.trim();
    if (trimmed.length === 0) {
      setOptions([]);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setIsSearching(true);
      const url = `/api/v1/catalog/codes?system=${system}&q=${encodeURIComponent(trimmed)}&limit=12`;
      void apiFetch(url, {
        method: "GET",
        credentials: "same-origin",
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) {
            return;
          }
          const json: unknown = await res.json();
          if (
            typeof json === "object" &&
            json !== null &&
            "data" in json &&
            Array.isArray(json.data)
          ) {
            const valid = json.data.filter(isClinicalCodeOption);
            setOptions(valid);
            setIsOpen(true);
          }
        })
        .catch(() => {
          // Ignore aborted requests or transient search errors
        })
        .finally(() => {
          setIsSearching(false);
        });
    }, 220);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [disabled, query, reachedMax, system]);

  function handleSelect(code: string): void {
    if (!selectedCodes.includes(code)) {
      onAddCode(code);
    }
    setQuery("");
    setOptions([]);
    setIsOpen(false);
  }

  return (
    <div className="relative">
      <label htmlFor={inputId} className="mb-1 block text-xs font-semibold text-[#263547]">
        {label}
      </label>

      {selectedCodes.length > 0 && (
        <div className="mb-1.5 flex flex-wrap gap-1">
          {selectedCodes.map((code) => (
            <span
              key={code}
              className="inline-flex items-center gap-1 rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-2 py-0.5 text-xs font-semibold text-[#263547]"
            >
              <span className="font-mono text-[11px]">{code}</span>
              {!disabled && (
                <button
                  type="button"
                  aria-label={`Remover código ${code}`}
                  onClick={() => {
                    onRemoveCode(code);
                  }}
                  className="rounded-full px-0.5 text-[#1E7A84] transition-colors hover:bg-[#9ED8DF]/40 hover:text-[#263547]"
                >
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {!disabled && !reachedMax && (
        <div className="relative">
          <input
            id={inputId}
            type="text"
            value={query}
            onFocus={() => {
              if (options.length > 0) {
                setIsOpen(true);
              }
            }}
            onBlur={() => {
              setTimeout(() => {
                setIsOpen(false);
              }, 150);
            }}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            placeholder={placeholder}
            className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] placeholder:text-slate-500 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
          />
          {isSearching && (
            <span className="pointer-events-none absolute right-2.5 top-1.5 text-[11px] text-[#1E7A84]">
              Buscando...
            </span>
          )}

          {isOpen && options.length > 0 && (
            <ul className="absolute z-30 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-[#C3E7EC] bg-white py-1 shadow-lg">
              {options.map((option) => {
                const alreadySelected = selectedCodes.includes(option.code);
                return (
                  <li key={option.code}>
                    <button
                      type="button"
                      disabled={alreadySelected}
                      onMouseDown={(event) => {
                        event.preventDefault();
                        handleSelect(option.code);
                      }}
                      className="flex w-full items-start gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-[#E6F6F8] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className="shrink-0 rounded bg-[#263547] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">
                        {option.code}
                      </span>
                      <span className="text-[#263547]">{option.descriptionPt}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {isOpen && !isSearching && query.trim().length > 0 && options.length === 0 && (
            <div className="absolute z-30 mt-1 w-full rounded-xl border border-[#C3E7EC] bg-white px-3 py-2 text-xs text-slate-500 shadow-lg">
              Nenhum código {system} encontrado para &ldquo;{query.trim()}&rdquo;.
            </div>
          )}
        </div>
      )}

      {disabled && selectedCodes.length === 0 && (
        <p className="text-xs text-slate-500">Nenhum código registrado.</p>
      )}
    </div>
  );
}
