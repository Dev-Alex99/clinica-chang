import type { Metadata } from "next";
import { PrivacyRequestsPanel } from "@/components/admin/privacy-requests-panel";
import { AdminSectionFrame, adminSectionMetadata, requireAdminTenant } from "../admin-section-page";

export function generateMetadata(): Metadata {
  return adminSectionMetadata("privacy");
}

export default async function AdminPrivacyPage() {
  const tenant = await requireAdminTenant();
  return (
    <AdminSectionFrame tenant={tenant} section="privacy">
      <PrivacyRequestsPanel />
    </AdminSectionFrame>
  );
}
