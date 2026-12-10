import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ForcedMfaEnrollment } from "@/components/auth/forced-mfa-enrollment";
import { getMfaStatus } from "@/lib/auth/mfa/mfa-service";
import { getSessionActor, SESSION_COOKIE_NAME } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Verificação em duas etapas — Clínica Chang",
};

export default async function RequiredMfaEnrollmentPage() {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? "";
  const actor = await getSessionActor(token, { includePendingMfaEnrollment: true });
  if (actor === null) {
    redirect("/login");
  }
  const mfa = await getMfaStatus(actor);
  if (mfa.enabled) {
    redirect("/");
  }

  return <ForcedMfaEnrollment />;
}
