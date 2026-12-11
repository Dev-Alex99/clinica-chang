"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { MoreHorizontalIcon } from "./icons";

export interface ActionMenuItem {
  /** A verb in sentence case: "Remarcar", "Marcar falta". */
  readonly label: string;
  readonly onSelect: () => void;
  /** A leading icon from `./icons`. */
  readonly icon?: ReactNode;
  /** Destructive: red text here, and the action itself still asks for confirmation. */
  readonly danger?: boolean;
  readonly disabled?: boolean;
}

export interface ActionMenuProps {
  /** The trigger's accessible name; say whose actions they are ("Mais ações para Maria"). */
  readonly label: string;
  readonly items: readonly ActionMenuItem[];
}

/** Popover open state from a `toggle` event, without assuming `ToggleEvent` exists. */
function isOpening(event: Event): boolean {
  return "newState" in event && event.newState === "open";
}

function supportsAnchorPositioning(): boolean {
  return typeof CSS !== "undefined" && CSS.supports("position-area: block-end");
}

/** Without anchor positioning: under the trigger, right-aligned, flipped up when it would overflow. */
function placeFromScript(trigger: HTMLElement, menu: HTMLElement): void {
  const gap = 4;
  const box = trigger.getBoundingClientRect();
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  const left = Math.min(Math.max(gap, box.right - width), window.innerWidth - width - gap);
  const below = box.bottom + gap;
  const top = below + height > window.innerHeight ? Math.max(gap, box.top - gap - height) : below;
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

/**
 * "Mais ações" for a row or card: secondary and destructive actions in a popover menu anchored
 * to its trigger (`popover="auto"`, anchor positioning with a script fallback). Arrow keys,
 * Home and End move between items; Escape and Tab close it; choosing an item closes it and
 * returns focus to the trigger before the action runs.
 */
export function ActionMenu({ label, items }: ActionMenuProps) {
  const reactId = useId();
  const triggerId = `${reactId}-trigger`;
  const menuId = `${reactId}-menu`;
  const anchorName = `--action-menu-${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const enterOnOpenRef = useRef(false);
  const [open, setOpen] = useState(false);

  function menuItems(): HTMLButtonElement[] {
    const all = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [];
    return Array.from(all).filter((element) => !element.disabled);
  }

  useEffect(() => {
    const menu = menuRef.current;
    const trigger = triggerRef.current;
    if (menu === null || trigger === null) return;
    const onToggle = (event: Event): void => {
      const opening = isOpening(event);
      setOpen(opening);
      if (!opening) return;
      if (!supportsAnchorPositioning()) placeFromScript(trigger, menu);
      if (enterOnOpenRef.current) menuItems()[0]?.focus();
      enterOnOpenRef.current = false;
    };
    menu.addEventListener("toggle", onToggle);
    return () => {
      menu.removeEventListener("toggle", onToggle);
    };
  }, []);

  function close(): void {
    menuRef.current?.hidePopover();
    triggerRef.current?.focus();
  }

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    if (open) {
      menuItems()[0]?.focus();
      return;
    }
    enterOnOpenRef.current = true;
    menuRef.current?.showPopover();
  }

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "Tab") {
      menuRef.current?.hidePopover();
      return;
    }
    const list = menuItems();
    const current = list.findIndex((element) => element === document.activeElement);
    const last = list.length - 1;
    const next: Readonly<Record<string, number>> = {
      ArrowDown: current >= last ? 0 : current + 1,
      ArrowUp: current <= 0 ? last : current - 1,
      Home: 0,
      End: last,
    };
    const index = next[event.key];
    if (index === undefined) return;
    event.preventDefault();
    list[index]?.focus();
  }

  return (
    <>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        popoverTarget={menuId}
        onClick={(event) => {
          // A keyboard activation (Enter or Space) reports no pointer clicks.
          if (!open && event.detail === 0) enterOnOpenRef.current = true;
        }}
        onKeyDown={onTriggerKeyDown}
        style={{ anchorName }}
        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 aria-expanded:bg-neutral-100 aria-expanded:text-neutral-900 pointer-coarse:h-11 pointer-coarse:w-11"
      >
        <MoreHorizontalIcon size="lg" />
      </button>
      <div
        ref={menuRef}
        id={menuId}
        popover="auto"
        role="menu"
        aria-labelledby={triggerId}
        onKeyDown={onMenuKeyDown}
        style={{ positionAnchor: anchorName }}
        className="ui-action-menu min-w-44 rounded-lg border border-neutral-200 bg-white p-1 text-neutral-800 shadow-lg"
      >
        {items.map((entry) => (
          <button
            key={entry.label}
            type="button"
            role="menuitem"
            tabIndex={-1}
            disabled={entry.disabled}
            onPointerMove={(event) => {
              event.currentTarget.focus({ preventScroll: true });
            }}
            onClick={() => {
              close();
              entry.onSelect();
            }}
            className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm outline-none focus:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-11 ${entry.danger === true ? "text-danger-text" : ""}`}
          >
            <span className="inline-flex w-4 shrink-0 justify-center">{entry.icon}</span>
            {entry.label}
          </button>
        ))}
      </div>
    </>
  );
}
