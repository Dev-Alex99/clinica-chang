import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-neutral-50 px-4 text-center">
      <h1 className="text-xl font-bold text-neutral-900">Página não encontrada</h1>
      <p className="text-sm text-neutral-900/80">
        O endereço acessado não existe ou não está mais disponível.
      </p>
      <Link
        href="/"
        className="inline-flex min-h-10 items-center rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
      >
        Voltar ao início
      </Link>
    </main>
  );
}
