import type { Metadata } from "next";
import { TvPanelClient } from "@/components/painel/tv-panel-client";
import { findTenantPageContext } from "@/lib/auth/tenant-context";
import { getClinicBranding } from "@/lib/clinic/clinic-branding";
import { getPlatformName } from "@/lib/env";
import { getCurrentTvDevice } from "@/lib/painel/tv-device-service";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    title: `Painel de Chamadas — ${getPlatformName()}`,
    description: "Painel de chamadas em tempo real da sala de espera.",
  };
}

export default async function PainelPage() {
  const [tenant, tvDevice] = await Promise.all([
    findTenantPageContext(),
    getCurrentTvDevice(),
  ]);

  const initialPaired = tvDevice?.status === "PAIRED" || tenant !== null;
  const initialLabel = tvDevice?.status === "PAIRED" ? tvDevice.label : null;
  const initialPendingCode =
    !initialPaired && tvDevice?.status === "PENDING"
      ? tvDevice.pairingCodeFormatted
      : null;
  const initialExpiresAt =
    !initialPaired && tvDevice?.status === "PENDING"
      ? tvDevice.pairingExpiresAt.toISOString()
      : null;
  // The calls shown are those of the staff session's clinic, else of the TV's (as the calls API).
  const brandName =
    tenant?.shellClinic.displayName ??
    (tvDevice?.status === "PAIRED" ? (await tvDevice.scope.run(getClinicBranding)).name : getPlatformName());

  return (
    <TvPanelClient
      initialPaired={initialPaired}
      initialLabel={initialLabel}
      initialPendingCode={initialPendingCode}
      initialExpiresAt={initialExpiresAt}
      brandName={brandName}
    />
  );
}
