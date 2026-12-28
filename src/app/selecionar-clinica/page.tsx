import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ClinicPicker } from "@/components/auth/clinic-picker";
import { resolveSessionContext, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { getPlatformName } from "@/lib/env";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return { title: `Selecionar clínica — ${getPlatformName()}` };
}

/** Where a user with several clinics picks one, after login or from the header (spec 02, D3). */
export default async function SelectClinicPage() {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? "";
  const session = await resolveSessionContext(token, { includePendingMfaEnrollment: true });
  if (session.kind === "UNAUTHENTICATED") {
    redirect("/login");
  }
  if (session.kind === "TERMS_ACCEPTANCE_REQUIRED") {
    redirect("/aceitar-termos");
  }

  return (
    <ClinicPicker
      platformName={getPlatformName()}
      clinics={session.clinics.map((clinic) => ({
        clinicId: clinic.clinicId,
        displayName: clinic.displayName,
      }))}
      activeClinicId={session.kind === "NO_CLINIC" ? null : session.clinic.clinicId}
    />
  );
}
