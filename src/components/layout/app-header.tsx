"use client";

import { AppLink } from "@/components/ui/app-link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { CuraDeskLogo, CuraDeskMark } from "@/components/brand/curadesk-logo";
import { preloadPatientSearch } from "@/components/shared/patient-search-palette";
import { MenuIcon, SearchIcon } from "@/components/ui/icons";
import { homePathFor } from "@/lib/auth/home-path";
import type { AuthActor } from "@/lib/auth/roles";
import { AccountMenu } from "./account-menu";
import { appNavigation } from "./app-navigation";
import { NAVIGATION_DRAWER_ID, NavigationDrawer } from "./navigation-drawer";
import { BarNavigation } from "./navigation-entries";
import { useAppHeaderHeight } from "./use-app-header-height";

export interface AppHeaderProps {
  readonly actor: AuthActor;
  readonly accountName: string;
  readonly clinicName: string;
  readonly isLoggingOut: boolean;
  readonly onSearch: () => void;
  readonly onChangePassword: () => void;
  readonly onMfaSettings: () => void;
  readonly onShortcuts: () => void;
  /** "Rever o tour": the first-run tour again (spec 07, ticket 03). */
  readonly onReviewTour: () => void;
  readonly onLock: () => void;
  readonly onLogout: () => void;
}

const ICON_BUTTON =
  "inline-flex h-10 w-10 items-center justify-center rounded-md text-neutral-700 hover:bg-neutral-100 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 " +
  "pointer-coarse:h-11 pointer-coarse:w-11";

/** More bar entries than fit beside the clinic name and the search label at 1024 px. */
const LONG_NAVIGATION = 5;

/**
 * The app bar (spec 05, D3): brand, active clinic, the role's navigation, "Buscar paciente"
 * (`Ctrl K`) and the account menu, in one row of 64 px from 1024 px. Below that, a 56 px bar with
 * the Menu button (navigation drawer), the brand, search and the account.
 */
export function AppHeader({
  actor,
  accountName,
  clinicName,
  isLoggingOut,
  onSearch,
  onChangePassword,
  onMfaSettings,
  onShortcuts,
  onReviewTour,
  onLock,
  onLogout,
}: AppHeaderProps) {
  const pathname = usePathname();
  const headerRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  useAppHeaderHeight(headerRef);

  const groups = appNavigation(actor.roles);
  const entryCount = groups.reduce((count, group) => count + group.entries.length, 0);
  // At 1024 px a long navigation takes the clinic name's and the search label's room; both
  // come back from 1280 px (the clinic stays in the account menu and the drawer).
  const isLong = entryCount > LONG_NAVIGATION;

  return (
    <header
      ref={headerRef}
      // The hairline is an inset shadow, so the bar stays exactly 56 / 64 px tall.
      className="sticky top-0 z-30 bg-white/95 shadow-[inset_0_-1px_0_var(--color-neutral-200)] backdrop-blur-xs"
    >
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-1 px-2 sm:gap-3 sm:px-6 lg:h-16">
        {groups.length > 0 && (
          <button
            ref={menuButtonRef}
            type="button"
            data-tour="menu"
            aria-label="Menu"
            aria-expanded={isDrawerOpen}
            aria-controls={isDrawerOpen ? NAVIGATION_DRAWER_ID : undefined}
            onClick={() => {
              setIsDrawerOpen(true);
            }}
            className={`${ICON_BUTTON} lg:hidden`}
          >
            <MenuIcon size="lg" />
          </button>
        )}

        <AppLink
          href={homePathFor(actor.roles)}
          className="inline-flex shrink-0 items-center rounded-md p-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
        >
          {/* The platform brand; the active clinic is context, beside it. */}
          <CuraDeskMark className="h-8 w-8 sm:hidden" />
          <CuraDeskLogo className="hidden h-7 w-auto sm:block" />
        </AppLink>

        <p
          title="Clínica ativa"
          className={`hidden max-w-48 min-w-0 truncate border-l border-neutral-200 pl-3 text-sm text-neutral-600 sm:block ${
            isLong ? "lg:hidden xl:block" : ""
          }`}
        >
          {clinicName}
        </p>

        <BarNavigation groups={groups} pathname={pathname} />

        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
          <button
            type="button"
            aria-keyshortcuts="Control+K"
            data-tour="patient-search"
            onPointerEnter={preloadPatientSearch}
            onFocus={preloadPatientSearch}
            onClick={onSearch}
            className={`${ICON_BUTTON} lg:w-auto lg:gap-2 lg:border lg:border-neutral-300 lg:bg-white lg:px-3 lg:text-sm lg:text-neutral-600 ${
              isLong ? "xl:pr-2" : "lg:pr-2"
            }`}
          >
            <SearchIcon />
            {/* The name stays for screen readers where only the icon shows. */}
            <span className={isLong ? "sr-only xl:not-sr-only" : "sr-only lg:not-sr-only"}>
              Buscar paciente
            </span>
            <kbd
              aria-hidden="true"
              className={`rounded-sm border border-neutral-200 bg-neutral-50 px-1.5 font-mono text-xs text-neutral-600 ${
                isLong ? "hidden xl:inline" : "hidden lg:inline"
              }`}
            >
              Ctrl K
            </kbd>
          </button>

          <AccountMenu
            actor={actor}
            accountName={accountName}
            clinicName={clinicName}
            isLoggingOut={isLoggingOut}
            onChangePassword={onChangePassword}
            onMfaSettings={onMfaSettings}
            onShortcuts={onShortcuts}
            onReviewTour={onReviewTour}
            onLock={onLock}
            onLogout={onLogout}
          />
        </div>
      </div>

      {isDrawerOpen && (
        <NavigationDrawer
          groups={groups}
          pathname={pathname}
          clinicName={clinicName}
          onClose={() => {
            setIsDrawerOpen(false);
          }}
          returnFocusRef={menuButtonRef}
        />
      )}
    </header>
  );
}
