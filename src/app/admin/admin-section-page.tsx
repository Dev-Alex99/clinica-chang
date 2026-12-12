import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AdminSectionNav } from "@/components/admin/admin-section-nav";
import { ADMIN_SECTION, type AdminSectionKey } from "@/components/admin/admin-sections";
import { AppShell } from "@/components/layout/app-shell";
import { PageHeader } from "@/components/ui/page-header";
import { hasRole } from "@/lib/auth/roles";
import { requireTenantPageContext, type TenantContext } from "@/lib/auth/tenant-context";
import { getPlatformName } from "@/lib/env";

export function adminSectionMetadata(key: AdminSectionKey): Metadata {
  const section = ADMIN_SECTION[key];
  return {
    title: `${section.title} · Administração — ${getPlatformName()}`,
    description: section.description,
  };
}

/** The tenant of an ADMIN; anyone else goes to Recepção, as before the split into sections. */
export async function requireAdminTenant(): Promise<TenantContext> {
  const tenant = await requireTenantPageContext();
  if (!hasRole(tenant.actor, "ADMIN")) {
    redirect("/recepcao");
  }
  return tenant;
}

/** One section of Administração inside the app shell, the section navigation beside it. */
export function AdminSectionFrame({
  tenant,
  section,
  children,
}: {
  readonly tenant: TenantContext;
  readonly section: AdminSectionKey;
  readonly children: ReactNode;
}) {
  const { title, description } = ADMIN_SECTION[section];
  return (
    <AppShell actor={tenant.actor} accountName={tenant.accountName} clinic={tenant.shellClinic}>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-8">
        <aside className="lg:sticky lg:top-[calc(var(--app-header-h)+1rem)] lg:w-60 lg:shrink-0">
          <p className="mb-2 hidden px-3 text-xs font-medium text-neutral-600 lg:block">
            Administração
          </p>
          <AdminSectionNav current={section} />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <PageHeader title={title} description={description} />
          {children}
        </div>
      </div>
    </AppShell>
  );
}
