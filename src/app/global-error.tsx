"use client";

import "./globals.css";

interface GlobalErrorProps {
  readonly reset: () => void;
}

export default function GlobalError({ reset }: GlobalErrorProps) {
  return (
    <html lang="pt-BR">
      <body className="flex min-h-screen flex-col items-center justify-center gap-3 px-4 text-center">
        <title>Erro — Clínica Chang</title>
        <h1 className="text-xl font-bold">Algo deu errado</h1>
        <p className="max-w-md text-sm">Não foi possível carregar o sistema.</p>
        <button
          type="button"
          onClick={reset}
          className="min-h-10 rounded-lg bg-[#263547] px-4 py-2 text-sm font-semibold text-white"
        >
          Tentar novamente
        </button>
      </body>
    </html>
  );
}
