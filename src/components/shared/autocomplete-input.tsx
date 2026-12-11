"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FocusEvent, KeyboardEvent, ReactNode } from "react";
import { normalizeSearchText } from "@/lib/catalogs/br-clinical-catalogs";

export interface AutocompleteItem {
  readonly id: string;
  readonly name: string;
}

/** How the item was picked: `shiftKey` is true for Shift+Enter or Shift+click. */
export interface AutocompleteSelection {
  readonly shiftKey: boolean;
}

export interface AutocompleteInputProps<T extends AutocompleteItem> {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly items: readonly T[];
  readonly onSelect: (item: T, selection: AutocompleteSelection) => void;
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly id?: string;
  readonly name?: string;
  readonly className?: string;
  readonly ariaLabel?: string;
  readonly required?: boolean;
  readonly autoFocus?: boolean;
  readonly maxResults?: number;
  readonly emptyMessage?: string;
  readonly getSearchText?: (item: T) => string;
  readonly renderOption?: (item: T, isActive: boolean) => ReactNode;
  /** The items already match the query (searched on the server): show them as they come. */
  readonly serverFiltered?: boolean;
  /** Highlights the first item as soon as the list opens, so Enter picks it right away. */
  readonly autoHighlight?: boolean;
  /** A search is running: the list says so instead of the empty message. */
  readonly loading?: boolean;
  /** Runs before the list's own keys; call `preventDefault()` to keep the list from acting. */
  readonly onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
}

const DEFAULT_MAX_RESULTS = 10;
const DEFAULT_EMPTY_MESSAGE =
  "Nenhuma sugestão no catálogo — você pode manter o texto digitado.";

function filterAutocompleteItems<T extends AutocompleteItem>(
  items: readonly T[],
  query: string,
  maxResults: number,
  getSearchText?: (item: T) => string,
): readonly T[] {
  const safeLimit = Math.max(1, Math.floor(maxResults));
  const normalizedQuery = normalizeSearchText(query);

  if (normalizedQuery.length === 0) {
    return items.slice(0, safeLimit);
  }

  const startsWithMatches: T[] = [];
  const wordStartsWithMatches: T[] = [];
  const includesMatches: T[] = [];

  for (const item of items) {
    const primaryNormalized = normalizeSearchText(item.name);
    const extraNormalized =
      getSearchText !== undefined ? normalizeSearchText(getSearchText(item)) : "";

    if (
      primaryNormalized.startsWith(normalizedQuery) ||
      (extraNormalized.length > 0 && extraNormalized.startsWith(normalizedQuery))
    ) {
      startsWithMatches.push(item);
      continue;
    }

    const words = primaryNormalized.split(/[\s/+()-]+/);
    if (words.some((word) => word.startsWith(normalizedQuery))) {
      wordStartsWithMatches.push(item);
      continue;
    }

    if (
      primaryNormalized.includes(normalizedQuery) ||
      (extraNormalized.length > 0 && extraNormalized.includes(normalizedQuery))
    ) {
      includesMatches.push(item);
    }
  }

  return [...startsWithMatches, ...wordStartsWithMatches, ...includesMatches].slice(
    0,
    safeLimit,
  );
}

export function AutocompleteInput<T extends AutocompleteItem>({
  value,
  onChange,
  items,
  onSelect,
  placeholder = "Digite para buscar ou informar livremente...",
  disabled = false,
  id,
  name,
  className,
  ariaLabel,
  required = false,
  autoFocus = false,
  maxResults = DEFAULT_MAX_RESULTS,
  emptyMessage = DEFAULT_EMPTY_MESSAGE,
  getSearchText,
  renderOption,
  serverFiltered = false,
  loading = false,
  autoHighlight = false,
  onKeyDown,
}: AutocompleteInputProps<T>) {
  const generatedId = useId();
  const inputId = id ?? `autocomplete-input-${generatedId}`;
  const listboxId = `autocomplete-listbox-${generatedId}`;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLLIElement | null>>([]);

  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const filteredItems = useMemo(
    () =>
      serverFiltered
        ? items.slice(0, Math.max(1, Math.floor(maxResults)))
        : filterAutocompleteItems(items, value, maxResults, getSearchText),
    [items, value, maxResults, getSearchText, serverFiltered],
  );

  // Keep activeIndex within bounds when filteredItems changes
  const safeActiveIndex =
    activeIndex >= 0 && activeIndex < filteredItems.length ? activeIndex : -1;

  useEffect(() => {
    if (!isOpen || safeActiveIndex < 0) {
      return;
    }
    const activeNode = optionRefs.current[safeActiveIndex];
    if (activeNode !== null && activeNode !== undefined) {
      activeNode.scrollIntoView({ block: "nearest" });
    }
  }, [isOpen, safeActiveIndex]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    function handlePointerDownOutside(event: MouseEvent): void {
      const target = event.target;
      if (
        containerRef.current !== null &&
        target instanceof Node &&
        !containerRef.current.contains(target)
      ) {
        setIsOpen(false);
        setActiveIndex(-1);
      }
    }

    document.addEventListener("mousedown", handlePointerDownOutside);
    return () => {
      document.removeEventListener("mousedown", handlePointerDownOutside);
    };
  }, [isOpen]);

  const handleSelectItem = useCallback(
    (item: T, selection: AutocompleteSelection) => {
      onChange(item.name);
      onSelect(item, selection);
      setIsOpen(false);
      setActiveIndex(-1);
    },
    [onChange, onSelect],
  );

  const handleInputChange = useCallback(
    (nextValue: string) => {
      onChange(nextValue);
      setIsOpen(true);
      setActiveIndex(nextValue.trim().length > 0 ? 0 : -1);
    },
    [onChange],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (disabled) {
        return;
      }
      onKeyDown?.(event);
      if (event.defaultPrevented) {
        return;
      }

      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (!isOpen) {
          setIsOpen(true);
          setActiveIndex(filteredItems.length > 0 ? 0 : -1);
          return;
        }
        if (filteredItems.length === 0) {
          return;
        }
        setActiveIndex((prev) =>
          prev < 0 || prev >= filteredItems.length - 1 ? 0 : prev + 1,
        );
        return;
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        if (!isOpen) {
          setIsOpen(true);
          setActiveIndex(
            filteredItems.length > 0 ? filteredItems.length - 1 : -1,
          );
          return;
        }
        if (filteredItems.length === 0) {
          return;
        }
        setActiveIndex((prev) =>
          prev <= 0 ? filteredItems.length - 1 : prev - 1,
        );
        return;
      }

      if (event.key === "Enter") {
        if (event.nativeEvent.isComposing || event.keyCode === 229) {
          return;
        }
        if (isOpen && safeActiveIndex >= 0) {
          const selected = filteredItems[safeActiveIndex];
          if (selected !== undefined) {
            event.preventDefault();
            handleSelectItem(selected, { shiftKey: event.shiftKey });
          }
        }
        return;
      }

      if (event.key === "Escape") {
        if (isOpen) {
          event.preventDefault();
          setIsOpen(false);
          setActiveIndex(-1);
        }
        return;
      }

      if (event.key === "Tab") {
        setIsOpen(false);
        setActiveIndex(-1);
      }
    },
    [disabled, filteredItems, handleSelectItem, isOpen, onKeyDown, safeActiveIndex],
  );

  const handleBlur = useCallback((event: FocusEvent<HTMLDivElement>) => {
    const relatedTarget = event.relatedTarget;
    if (
      containerRef.current !== null &&
      relatedTarget instanceof Node &&
      containerRef.current.contains(relatedTarget)
    ) {
      return;
    }
    setIsOpen(false);
    setActiveIndex(-1);
  }, []);

  const handleClear = useCallback(() => {
    onChange("");
    setActiveIndex(-1);
    setIsOpen(true);
    inputRef.current?.focus();
  }, [onChange]);

  const activeOptionId =
    isOpen && safeActiveIndex >= 0
      ? `${listboxId}-option-${safeActiveIndex}`
      : undefined;

  const hasQuery = value.trim().length > 0;
  const showDropdown = isOpen && !disabled && (filteredItems.length > 0 || hasQuery);

  const inputBaseClasses =
    "w-full rounded-lg border border-brand-aqua-border bg-white px-3 py-2 pr-9 text-sm text-brand-navy placeholder:text-brand-navy/50 transition-colors focus:border-brand-teal focus:outline-none focus:ring-2 focus:ring-brand-aqua/60 disabled:cursor-not-allowed disabled:bg-surface-page disabled:text-brand-navy/50";

  return (
    <div
      ref={containerRef}
      className="relative w-full"
      onBlur={handleBlur}
    >
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          id={inputId}
          name={name}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={showDropdown}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          aria-label={ariaLabel}
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          required={required}
          autoFocus={autoFocus}
          onFocus={() => {
            if (!disabled) {
              setIsOpen(true);
              if (autoHighlight) {
                setActiveIndex(0);
              }
            }
          }}
          onChange={(event) => handleInputChange(event.target.value)}
          onKeyDown={handleKeyDown}
          className={
            className !== undefined && className.length > 0
              ? `${inputBaseClasses} ${className}`
              : inputBaseClasses
          }
        />

        {hasQuery && !disabled ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label="Limpar campo"
            onMouseDown={(event) => event.preventDefault()}
            onClick={handleClear}
            className="absolute right-2 flex h-6 w-6 items-center justify-center rounded-md text-brand-navy/55 transition-colors hover:bg-brand-aqua-soft hover:text-brand-navy focus:outline-none"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              className="h-3.5 w-3.5"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
            >
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        ) : (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-2.5 flex items-center text-brand-navy/45"
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              className="h-3.5 w-3.5"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="7" cy="7" r="4.5" />
              <path d="M10.5 10.5L13.5 13.5" />
            </svg>
          </span>
        )}
      </div>

      {showDropdown ? (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel ?? "Sugestões do catálogo clínico"}
          className="absolute z-40 mt-1.5 max-h-64 w-full overflow-y-auto rounded-lg border border-brand-aqua-border bg-white py-1 shadow-[0_12px_32px_rgba(38,53,71,0.12)]"
        >
          {filteredItems.length > 0 ? (
            filteredItems.map((item, index) => {
              const isActive = index === safeActiveIndex;
              return (
                <li
                  key={item.id}
                  id={`${listboxId}-option-${index}`}
                  ref={(node) => {
                    optionRefs.current[index] = node;
                  }}
                  role="option"
                  aria-selected={isActive}
                  onMouseDown={(event) => {
                    // Prevent input blur before click selection fires
                    event.preventDefault();
                  }}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={(event) => handleSelectItem(item, { shiftKey: event.shiftKey })}
                  className={
                    isActive
                      ? "cursor-pointer bg-brand-aqua-soft px-3 py-2 text-sm text-brand-navy transition-colors"
                      : "cursor-pointer px-3 py-2 text-sm text-brand-navy transition-colors hover:bg-brand-aqua-soft/70"
                  }
                >
                  {renderOption !== undefined ? (
                    renderOption(item, isActive)
                  ) : (
                    <span className="block truncate font-medium">
                      {item.name}
                    </span>
                  )}
                </li>
              );
            })
          ) : (
            <li
              role="presentation"
              className="px-3 py-2.5 text-xs text-brand-navy/65"
            >
              {loading ? "Buscando..." : emptyMessage}
            </li>
          )}
        </ul>
      ) : null}
    </div>
  );
}
