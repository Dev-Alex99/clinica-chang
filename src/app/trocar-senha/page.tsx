import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ForcedPasswordChange } from "@/components/layout/forced-password-change";
import { getSessionActor, SESSION_COOKIE_NAME } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Definir nova senha — Clínica Chang",
};

export default async function ChangeRequiredPasswordPage() {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? "";
  const actor = await getSessionActor(token, { includePendingPasswordChange: true });
  if (actor === null) {
    redirect("/login");
  }

  return <ForcedPasswordChange />;
}
