import type { Metadata } from "next";
import { OnboardingForm } from "@/components/public/onboarding-form";
import {
  findPublicPageClinicName,
  publicPageClinicName,
} from "@/lib/clinic/public-page-clinic-name";
import { getPlatformName } from "@/lib/env";
import { validateOnboardingToken } from "@/lib/onboarding/onboarding-service";

export const dynamic = "force-dynamic";

interface PublicOnboardingPageProps {
  readonly params: Promise<{ readonly token: string }>;
}

export async function generateMetadata({ params }: PublicOnboardingPageProps): Promise<Metadata> {
  const { token } = await params;
  const clinicName = await publicPageClinicName(() => validateOnboardingToken(token));
  return {
    title: `Pré-cadastro — ${clinicName}`,
    description: `Preencha seu pré-cadastro de paciente com segurança antes da sua consulta na ${clinicName}.`,
  };
}

export default async function PublicOnboardingPage({ params }: PublicOnboardingPageProps) {
  const { token } = await params;
  const clinicName = await findPublicPageClinicName(() => validateOnboardingToken(token));

  return <OnboardingForm token={token} clinicName={clinicName} platformName={getPlatformName()} />;
}
