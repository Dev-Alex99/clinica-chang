import type { Metadata } from "next";
import { TeamSection } from "@/components/admin/team-section";
import { AdminSectionFrame, adminSectionMetadata, requireAdminTenant } from "../admin-section-page";

export function generateMetadata(): Metadata {
  return adminSectionMetadata("team");
}

export default async function AdminTeamPage() {
  const tenant = await requireAdminTenant();
  return (
    <AdminSectionFrame tenant={tenant} section="team">
      <TeamSection />
    </AdminSectionFrame>
  );
}
