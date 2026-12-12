"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { LogOutIcon } from "@/components/ui/icons";

export interface SignOutButtonProps {
  /** Runs once the server ended the session, or the request failed: the user leaves either way. */
  readonly onSignedOut: () => void;
}

/** "Sair da conta" on the account screens: ends the session and hands over the navigation. */
export function SignOutButton({ onSignedOut }: SignOutButtonProps) {
  const [isSigningOut, setIsSigningOut] = useState(false);

  return (
    <div className="grid">
      <Button
        variant="ghost"
        icon={<LogOutIcon />}
        loading={isSigningOut}
        onClick={() => {
          setIsSigningOut(true);
          void fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).finally(
            onSignedOut,
          );
        }}
      >
        Sair da conta
      </Button>
    </div>
  );
}
