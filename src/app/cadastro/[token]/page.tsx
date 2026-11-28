import type { Metadata } from "next";
import { OnboardingForm } from "@/components/public/onboarding-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pré-cadastro — Clínica Chang",
  description:
    "Preencha seu pré-cadastro de paciente com segurança antes da sua consulta na Clínica Chang.",
};

interface PublicOnboardingPageProps {
  readonly params: Promise<{ readonly token: string }>;
}

export default async function PublicOnboardingPage({ params }: PublicOnboardingPageProps) {
  const { token } = await params;

  return <OnboardingForm token={token} />;
}
