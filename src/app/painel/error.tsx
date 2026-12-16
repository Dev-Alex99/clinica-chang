"use client";

import { RouteErrorScreen } from "@/components/shared/route-error-screen";

interface PainelErrorPageProps {
  readonly reset: () => void;
}

/**
 * The waiting-room TV has no one at its controls: after a failed load (the database restarting,
 * a deploy) it retries by itself instead of waiting for a click (reliability audit 2026-12-16).
 */
export default function PainelErrorPage({ reset }: PainelErrorPageProps) {
  return (
    <RouteErrorScreen
      reset={reset}
      autoRetry
      title="Painel temporariamente indisponível"
      message="As chamadas voltam a aparecer assim que a conexão com o sistema for restabelecida."
    />
  );
}
