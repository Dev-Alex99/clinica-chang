import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MyTemplatesClient } from "@/components/atendimento/templates/my-templates-client";
import { AppShell } from "@/components/layout/app-shell";
import { requireTenantPageContext } from "@/lib/auth/tenant-context";
import { getPlatformName } from "@/lib/env";
import { resolveTemplateAccess } from "@/lib/templates/template-access";

export function generateMetadata(): Metadata {
  return {
    title: `Meus modelos — ${getPlatformName()}`,
    description:
      "Modelos clínicos pessoais e da clínica: receitas, exames, atestados, trechos SOAP e sessões.",
  };
}

export default async function MeusModelosPage() {
  const tenant = await requireTenantPageContext();
  const { actor } = tenant;
  const access = resolveTemplateAccess(actor);

  if (access === null) {
    redirect("/recepcao");
  }

  return (
    <AppShell actor={actor} accountName={tenant.accountName} clinic={tenant.shellClinic}>
      <MyTemplatesClient domain={access.domain} />
    </AppShell>
  );
}
