import { redirect } from "next/navigation";
import { hasAnyRole } from "@/lib/auth/roles";
import { getCurrentActor } from "@/lib/auth/session";

export default async function HomePage() {
  const actor = await getCurrentActor();

  if (actor === null) {
    redirect("/login");
  }

  if (hasAnyRole(actor, ["SECRETARY", "ADMIN"])) {
    redirect("/recepcao");
  }

  if (hasAnyRole(actor, ["DOCTOR", "PSYCHOLOGIST"])) {
    redirect("/atendimento");
  }

  redirect("/login");
}
