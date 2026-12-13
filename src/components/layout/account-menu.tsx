"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  ArrowLeftRightIcon,
  ChevronDownIcon,
  CompassIcon,
  KeyboardIcon,
  KeyIcon,
  LockIcon,
  LogOutIcon,
  ShieldCheckIcon,
} from "@/components/ui/icons";
import type { AuthActor } from "@/lib/auth/roles";
import { councilLabel, initialsOf, roleSummary } from "./account-identity";

export interface AccountMenuProps {
  readonly actor: AuthActor;
  readonly accountName: string;
  readonly clinicName: string;
  readonly isLoggingOut: boolean;
  readonly onChangePassword: () => void;
  readonly onMfaSettings: () => void;
  readonly onShortcuts: () => void;
  readonly onReviewTour: () => void;
  readonly onLock: () => void;
  readonly onLogout: () => void;
}

const ITEM =
  "flex min-h-10 w-full items-center gap-2.5 rounded-md px-3 text-left text-sm text-neutral-800 " +
  "hover:bg-neutral-100 focus-visible:outline-2 focus-visible:-outline-offset-2 " +
  "focus-visible:outline-accent-600 disabled:cursor-not-allowed disabled:opacity-60 " +
  "pointer-coarse:min-h-11";

/** Popover open state from a `toggle` event, without assuming `ToggleEvent` exists. */
function isOpening(event: Event): boolean {
  return "newState" in event && event.newState === "open";
}

function MenuButton({
  icon,
  label,
  onSelect,
  disabled = false,
  shortcut,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
  /** The key that does the same anywhere, shown at the row's end. */
  readonly shortcut?: string;
}) {
  return (
    <li>
      <button
        type="button"
        disabled={disabled}
        aria-keyshortcuts={shortcut}
        onClick={onSelect}
        className={ITEM}
      >
        <span className="inline-flex w-4 shrink-0 justify-center text-neutral-600">{icon}</span>
        {label}
        {shortcut !== undefined && (
          <kbd
            aria-hidden="true"
            className="ml-auto rounded-md border border-neutral-200 bg-neutral-50 px-1.5 font-mono text-xs text-neutral-600"
          >
            {shortcut}
          </kbd>
        )}
      </button>
    </li>
  );
}

/**
 * The account menu of the app bar (spec 05, D3): who is signed in (name, council, roles in words,
 * active clinic) and the account's actions. A `popover="auto"` panel under the avatar button:
 * Escape and a click outside close it, Tab walks its items.
 */
export function AccountMenu({
  actor,
  accountName,
  clinicName,
  isLoggingOut,
  onChangePassword,
  onMfaSettings,
  onShortcuts,
  onReviewTour,
  onLock,
  onLogout,
}: AccountMenuProps) {
  const panelId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const council = councilLabel(actor);
  const roles = roleSummary(actor);

  useEffect(() => {
    const panel = panelRef.current;
    if (panel === null) {
      return;
    }
    const onToggle = (event: Event): void => {
      setIsOpen(isOpening(event));
    };
    panel.addEventListener("toggle", onToggle);
    return () => {
      panel.removeEventListener("toggle", onToggle);
    };
  }, []);

  /** Closes the panel, then runs the item's action (which may open a dialog). */
  const choose = (action: () => void) => (): void => {
    panelRef.current?.hidePopover();
    action();
  };

  return (
    <>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={panelId}
        popoverTarget={panelId}
        className="inline-flex h-10 items-center gap-1 rounded-md pr-1.5 pl-1 text-neutral-700 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 aria-expanded:bg-neutral-100 pointer-coarse:h-11"
      >
        <span
          aria-hidden="true"
          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary-50 text-xs font-semibold text-primary-800"
        >
          {initialsOf(accountName)}
        </span>
        <span className="sr-only">Conta de {accountName}</span>
        <span className="hidden sm:inline-flex">
          <ChevronDownIcon size="sm" />
        </span>
      </button>
      <div
        ref={panelRef}
        id={panelId}
        popover="auto"
        role="region"
        aria-label="Conta"
        className="app-account-menu w-72 rounded-lg border border-neutral-200 bg-white p-1 text-neutral-900 shadow-lg"
      >
        <div className="border-b border-neutral-200 px-3 pt-2 pb-3">
          <p className="text-sm font-semibold text-neutral-900">{accountName}</p>
          {council !== null && <p className="text-xs tabular-nums text-neutral-600">{council}</p>}
          {roles.length > 0 && <p className="text-xs text-neutral-600">{roles}</p>}
          <p className="mt-2 text-xs text-neutral-600">Clínica ativa</p>
          <p className="text-sm font-medium text-neutral-900">{clinicName}</p>
        </div>
        <ul className="flex flex-col gap-0.5 py-1">
          <li>
            {/* A full page load: the next clinic starts with no state from this one. */}
            <a href="/selecionar-clinica" className={ITEM}>
              <span className="inline-flex w-4 shrink-0 justify-center text-neutral-600">
                <ArrowLeftRightIcon />
              </span>
              Trocar clínica ou usar convite
            </a>
          </li>
          <MenuButton
            icon={<KeyIcon />}
            label="Alterar senha"
            onSelect={choose(onChangePassword)}
          />
          <MenuButton
            icon={<ShieldCheckIcon />}
            label="Verificação em duas etapas"
            onSelect={choose(onMfaSettings)}
          />
          <MenuButton
            icon={<KeyboardIcon />}
            label="Atalhos do teclado"
            shortcut="?"
            onSelect={choose(onShortcuts)}
          />
          <MenuButton icon={<CompassIcon />} label="Rever o tour" onSelect={choose(onReviewTour)} />
          <MenuButton icon={<LockIcon />} label="Bloquear tela" onSelect={choose(onLock)} />
        </ul>
        <ul className="border-t border-neutral-200 pt-1">
          <MenuButton
            icon={<LogOutIcon />}
            label={isLoggingOut ? "Saindo..." : "Sair"}
            disabled={isLoggingOut}
            onSelect={choose(onLogout)}
          />
        </ul>
      </div>
    </>
  );
}
