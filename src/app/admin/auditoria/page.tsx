import type { Metadata } from "next";
import { AuditSection } from "@/components/admin/audit-section";
import { AdminSectionFrame, adminSectionMetadata, requireAdminTenant } from "../admin-section-page";

export function generateMetadata(): Metadata {
  return adminSectionMetadata("audit");
}

export default async function AdminAuditPage() {
  const tenant = await requireAdminTenant();
  return (
    <AdminSectionFrame tenant={tenant} section="audit">
      <AuditSection />
    </AdminSectionFrame>
  );
}
