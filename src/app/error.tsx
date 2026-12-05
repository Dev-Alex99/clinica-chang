"use client";

interface ErrorPageProps {
  readonly reset: () => void;
}

export default function ErrorPage({ reset }: ErrorPageProps) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[var(--surface-page)] px-4 text-center">
      <h1 className="text-xl font-bold text-[#263547]">Algo deu errado</h1>
      <p className="max-w-md text-sm text-[#263547]/80">
        Não foi possível exibir esta tela. Tente novamente; se o problema continuar, avise a
        administração.
      </p>
      <button
        type="button"
        onClick={reset}
        className="min-h-10 rounded-lg bg-[#263547] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1B2735]"
      >
        Tentar novamente
      </button>
    </main>
  );
}
