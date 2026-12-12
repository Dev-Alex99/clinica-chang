import type { Metadata } from "next";
import { OverviewSection } from "@/components/admin/overview-section";
import { AdminSectionFrame, adminSectionMetadata, requireAdminTenant } from "./admin-section-page";

export function generateMetadata(): Metadata {
  return adminSectionMetadata("overview");
}

export default async function AdminOverviewPage() {
  const tenant = await requireAdminTenant();
  return (
    <AdminSectionFrame tenant={tenant} section="overview">
      <OverviewSection />
    </AdminSectionFrame>
  );
}
