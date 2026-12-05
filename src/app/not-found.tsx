import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[var(--surface-page)] px-4 text-center">
      <h1 className="text-xl font-bold text-[#263547]">Página não encontrada</h1>
      <p className="text-sm text-[#263547]/80">
        O endereço acessado não existe ou não está mais disponível.
      </p>
      <Link
        href="/"
        className="inline-flex min-h-10 items-center rounded-lg bg-[#263547] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1B2735]"
      >
        Voltar ao início
      </Link>
    </main>
  );
}
