import type { Metadata } from "next";
import { TvPanelClient } from "@/components/painel/tv-panel-client";
import { getCurrentActor } from "@/lib/auth/session";
import { getCurrentTvDevice } from "@/lib/painel/tv-device-service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Painel de Chamadas — Clínica Chang",
  description: "Painel de chamadas em tempo real da sala de espera da Clínica Chang.",
};

export default async function PainelPage() {
  const [actor, tvDevice] = await Promise.all([
    getCurrentActor(),
    getCurrentTvDevice(),
  ]);

  const initialPaired = tvDevice?.status === "PAIRED" || actor !== null;
  const initialLabel = tvDevice?.status === "PAIRED" ? tvDevice.label : null;
  const initialPendingCode =
    !initialPaired && tvDevice?.status === "PENDING"
      ? tvDevice.pairingCodeFormatted
      : null;
  const initialExpiresAt =
    !initialPaired && tvDevice?.status === "PENDING"
      ? tvDevice.pairingExpiresAt.toISOString()
      : null;

  return (
    <TvPanelClient
      initialPaired={initialPaired}
      initialLabel={initialLabel}
      initialPendingCode={initialPendingCode}
      initialExpiresAt={initialExpiresAt}
    />
  );
}
