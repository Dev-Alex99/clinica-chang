import type { Metadata } from "next";
import { RoomsSection } from "@/components/admin/rooms-section";
import { AdminSectionFrame, adminSectionMetadata, requireAdminTenant } from "../admin-section-page";

export function generateMetadata(): Metadata {
  return adminSectionMetadata("rooms");
}

export default async function AdminRoomsPage() {
  const tenant = await requireAdminTenant();
  return (
    <AdminSectionFrame tenant={tenant} section="rooms">
      <RoomsSection />
    </AdminSectionFrame>
  );
}
