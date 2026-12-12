import { redirect } from "next/navigation";
import { homePathFor } from "@/lib/auth/home-path";
import { requireTenantPageContext } from "@/lib/auth/tenant-context";

export default async function HomePage() {
  const { actor } = await requireTenantPageContext();
  redirect(homePathFor(actor.roles));
}
