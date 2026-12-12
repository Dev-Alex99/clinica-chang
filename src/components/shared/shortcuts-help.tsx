"use client";

import dynamic from "next/dynamic";
import { useShortcuts } from "@/lib/client/shortcuts/use-shortcuts";

const ShortcutsHelpDialog = dynamic(
  () => import("./shortcuts-help-dialog").then((module) => module.ShortcutsHelpDialog),
  { ssr: false },
);

export interface ShortcutsHelpProps {
  readonly isOpen: boolean;
  readonly onOpenChange: (isOpen: boolean) => void;
}

/**
 * The "Atalhos do teclado" dialog: `?`, or whatever the caller binds to `onOpenChange(true)`
 * (the account menu). Its code loads on first use (spec 05, D3).
 */
export function ShortcutsHelp({ isOpen, onOpenChange }: ShortcutsHelpProps) {
  useShortcuts("GLOBAL", { help: () => onOpenChange(true) }, { ownDialog: "help" });

  return isOpen ? (
    <ShortcutsHelpDialog
      onClose={() => {
        onOpenChange(false);
      }}
    />
  ) : null;
}
