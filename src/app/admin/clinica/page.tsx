import type { Metadata } from "next";
import { ClinicSettingsPanel } from "@/components/admin/clinic-settings-panel";
import { AdminSectionFrame, adminSectionMetadata, requireAdminTenant } from "../admin-section-page";

export function generateMetadata(): Metadata {
  return adminSectionMetadata("clinic");
}

export default async function AdminClinicPage() {
  const tenant = await requireAdminTenant();
  return (
    <AdminSectionFrame tenant={tenant} section="clinic">
      <ClinicSettingsPanel />
    </AdminSectionFrame>
  );
}
