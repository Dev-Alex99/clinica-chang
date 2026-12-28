import { PublicPageShell } from "@/components/public/public-page-shell";
import { AppLink } from "@/components/ui/app-link";
import { getPlatformName } from "@/lib/env";

/** Shown with HTTP 404 when `/privacidade/[clinicSlug]` matches no active clinic. */
export default function PrivacyNoticeNotFound() {
  const platformName = getPlatformName();
  return (
    <PublicPageShell clinicName={null} platformName={platformName} width="md">
      <div className="flex flex-col items-center justify-center gap-3 px-4 py-12 text-center">
        <h1 className="font-display text-xl font-bold text-neutral-900">
          Aviso de privacidade não encontrado
        </h1>
        <p className="text-sm text-neutral-700">
          O endereço acessado não corresponde a nenhuma clínica ativa ou não está mais disponível.
        </p>
        <AppLink
          href="/privacidade"
          className="inline-flex min-h-10 items-center rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
        >
          Saiba mais sobre privacidade
        </AppLink>
      </div>
    </PublicPageShell>
  );
}
