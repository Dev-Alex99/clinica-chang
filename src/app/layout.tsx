import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Clínica Chang — Sistema Clínico e Prontuário Eletrônico",
  description:
    "Plataforma de recepção, agenda, encaminhamento em tempo real e prontuário eletrônico da Clínica Chang (Bahia, Brasil).",
};

interface RootLayoutProps {
  readonly children: ReactNode;
}

export default function RootLayout({ children }: RootLayoutProps) {
  return (
    <html lang="pt-BR">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}
