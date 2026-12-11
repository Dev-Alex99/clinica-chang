"use client";

interface ErrorPageProps {
  readonly reset: () => void;
}

export default function ErrorPage({ reset }: ErrorPageProps) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-neutral-50 px-4 text-center">
      <h1 className="text-xl font-bold text-neutral-900">Algo deu errado</h1>
      <p className="max-w-md text-sm text-neutral-900/80">
        Não foi possível exibir esta tela. Tente novamente; se o problema continuar, avise a
        administração.
      </p>
      <button
        type="button"
        onClick={reset}
        className="min-h-10 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
      >
        Tentar novamente
      </button>
    </main>
  );
}
