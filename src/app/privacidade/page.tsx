import type { Metadata } from "next";
import Link from "next/link";
import { PublicPageShell } from "@/components/public/public-page-shell";
import { listPublicClinics } from "@/db/tenant-scope";
import { getPlatformName } from "@/lib/env";
import { privacyNoticePath } from "@/lib/privacy/privacy-notice-path";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return { title: `Avisos de Privacidade — ${getPlatformName()}` };
}

/**
 * Index of the clinics' privacy notices, linked from the login page, which has no clinic yet.
 * Each clinic is the controller of its patients' data and publishes its own notice.
 */
export default async function PrivacyNoticesIndexPage() {
  const platformName = getPlatformName();
  const clinics = await listPublicClinics();
  return (
    <PublicPageShell clinicName={null} platformName={platformName}>
      <section className="flex flex-col gap-4 rounded-lg border border-neutral-200 bg-white px-5 py-6 sm:p-8">
        <h1 className="text-2xl font-semibold text-neutral-900">Avisos de Privacidade</h1>
        <p className="text-base text-neutral-700">
          Cada clínica que usa o {platformName} é responsável pelos dados dos seus pacientes e
          publica o seu próprio aviso de privacidade. Escolha a clínica:
        </p>
        {clinics.length === 0 ? (
          <p className="text-sm text-neutral-600">Nenhuma clínica publicou seu aviso ainda.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-neutral-100">
            {clinics.map((clinic) => (
              <li key={clinic.slug} className="py-2">
                <Link
                  href={privacyNoticePath(clinic.slug)}
                  className="font-medium text-primary-700 underline underline-offset-2 hover:text-primary-800"
                >
                  {clinic.displayName}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </PublicPageShell>
  );
}
