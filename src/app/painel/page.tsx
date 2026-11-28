import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TvPanelClient } from "@/components/painel/tv-panel-client";
import { getCurrentActor } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Painel de Chamadas — Clínica Chang",
  description: "Painel de chamadas em tempo real da sala de espera da Clínica Chang.",
};

export default async function PainelPage() {
  const actor = await getCurrentActor();
  if (actor === null) {
    redirect("/login");
  }

  return <TvPanelClient />;
}
