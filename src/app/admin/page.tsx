import type { Metadata } from "next";
import { BackupNotice } from "@/components/admin/backup-notice";
import { OverviewSection } from "@/components/admin/overview-section";
import { readBackupFreshness } from "@/lib/backup/backup-status-file";
import { AdminSectionFrame, adminSectionMetadata, requireAdminTenant } from "./admin-section-page";

export function generateMetadata(): Metadata {
  return adminSectionMetadata("overview");
}

export default async function AdminOverviewPage() {
  const tenant = await requireAdminTenant();
  const backup = await readBackupFreshness();
  return (
    <AdminSectionFrame tenant={tenant} section="overview">
      <BackupNotice freshness={backup} />
      <OverviewSection />
    </AdminSectionFrame>
  );
}
