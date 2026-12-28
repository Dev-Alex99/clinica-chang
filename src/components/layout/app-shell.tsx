"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { FeatureFlagsProvider } from "@/components/layout/feature-flags";
import { DEFAULT_IDLE_TIMEOUT_MS, InactivityLock } from "@/components/layout/inactivity-lock";
import { SessionExpiredDialog } from "@/components/layout/session-expired-dialog";
import { ActiveClinicProvider } from "@/components/layout/active-clinic";
import { ClinicContextChangedDialog } from "@/components/layout/clinic-context-changed-dialog";
import { PatientSearchPalette } from "@/components/shared/patient-search-palette";
import { ShortcutsHelp } from "@/components/shared/shortcuts-help";
import { useConfirm } from "@/components/ui/use-confirm";
import { rememberActiveClinic } from "@/lib/client/clinic-context";
import type { ShellClinic } from "@/lib/client/clinic-context";
import { rememberLocalDraftOwner } from "@/lib/client/local-draft/local-drafts";
import { signOut } from "@/lib/client/sign-out";
import { flushUnsavedWork, hasUnsavedWork } from "@/lib/client/unsaved-changes";
import { hasAnyRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import { councilLabel, roleSummary } from "./account-identity";
import { AppHeader } from "./app-header";
import { useProductTourHost } from "./product-tour-host";

// The account's dialogs load on first use (spec 05, D3): most sessions never open them.
const ChangePasswordDialog = dynamic(
  () => import("./change-password-dialog").then((module) => module.ChangePasswordDialog),
  { ssr: false },
);
const MfaSettingsDialog = dynamic(
  () => import("@/components/auth/mfa-settings-dialog").then((module) => module.MfaSettingsDialog),
  { ssr: false },
);

export interface AppShellProps {
  actor: AuthActor;
  /** The account holder's name, for the account menu. */
  accountName: string;
  /** Active clinic of the session; mutations from this tab are bound to it. */
  clinic: ShellClinic;
  children: ReactNode;
}

type AccountDialog = "password" | "mfa" | null;

export function AppShell({ actor, accountName, clinic, children }: AppShellProps) {
  // Idempotent, so safe during render: it must be set before any child can send a mutation.
  rememberActiveClinic(clinic.clinicId);
  // Local copies of unsaved drafts are readable only by this user in this clinic (fiabilidad/01).
  rememberLocalDraftOwner({ userId: actor.userId, clinicId: clinic.clinicId });
  const router = useRouter();
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isScreenLocked, setIsScreenLocked] = useState(false);
  const [accountDialog, setAccountDialog] = useState<AccountDialog>(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const { confirm, confirmDialog } = useConfirm();
  const productTour = useProductTourHost(actor, clinic.clinicId);
  const featureFlags = useMemo(
    () => ({ voiceDictation: clinic.voiceDictationEnabled }),
    [clinic.voiceDictationEnabled],
  );

  const isClinician = hasAnyRole(actor, ["DOCTOR", "PSYCHOLOGIST"]);
  const council = councilLabel(actor);
  const lockLabel = [council ?? accountName, roleSummary(actor)]
    .filter((part) => part.length > 0)
    .join(" · ");

  async function handleLogout(): Promise<void> {
    if (isLoggingOut) {
      return;
    }

    if (
      hasUnsavedWork() &&
      !(await flushUnsavedWork()) &&
      !(await confirm({
        title: "Sair da conta?",
        message: "Há alterações não salvas que serão perdidas.",
        confirmLabel: "Sair sem salvar",
        cancelLabel: "Continuar na página",
      }))
    ) {
      return;
    }

    setIsLoggingOut(true);
    await signOut();
    router.push("/login");
    router.refresh();
  }

  const closeAccountDialog = (): void => {
    setAccountDialog(null);
  };

  return (
    <ActiveClinicProvider displayName={clinic.displayName}>
      <FeatureFlagsProvider flags={featureFlags}>
        <div className="min-h-screen bg-neutral-50 text-neutral-900">
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-primary-600 focus:px-3.5 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-accent"
          >
            Pular para o conteúdo principal
          </a>
          <AppHeader
            actor={actor}
            accountName={accountName}
            clinicName={clinic.displayName}
            isLoggingOut={isLoggingOut}
            onSearch={() => {
              setIsSearchOpen(true);
            }}
            onChangePassword={() => {
              setAccountDialog("password");
            }}
            onMfaSettings={() => {
              setAccountDialog("mfa");
            }}
            onShortcuts={() => {
              setIsHelpOpen(true);
            }}
            onReviewTour={productTour.review}
            onLock={() => {
              setIsScreenLocked(true);
            }}
            onLogout={() => {
              void handleLogout();
            }}
          />

          <main
            id="main-content"
            tabIndex={-1}
            className="mx-auto max-w-[1600px] px-4 py-4 focus:outline-none sm:px-6"
          >
            {children}
          </main>

          {confirmDialog}
          {accountDialog === "password" && <ChangePasswordDialog onClose={closeAccountDialog} />}
          {accountDialog === "mfa" && <MfaSettingsDialog onClose={closeAccountDialog} />}

          <ClinicContextChangedDialog
            onReload={() => {
              window.location.reload();
            }}
          />

          <SessionExpiredDialog
            userId={actor.userId}
            onLeave={() => {
              void handleLogout();
            }}
          />

          <InactivityLock
            userId={actor.userId}
            actorLabel={lockLabel.length > 0 ? lockLabel : "Equipe Clínica"}
            idleTimeoutMs={DEFAULT_IDLE_TIMEOUT_MS}
            isLocked={isScreenLocked}
            onLockChange={setIsScreenLocked}
          />
          {productTour.node}
          <ShortcutsHelp isOpen={isHelpOpen} onOpenChange={setIsHelpOpen} />
          <PatientSearchPalette
            audience={isClinician ? "CLINICIAN" : "RECEPTION"}
            isOpen={isSearchOpen}
            onOpenChange={setIsSearchOpen}
          />
        </div>
      </FeatureFlagsProvider>
    </ActiveClinicProvider>
  );
}
