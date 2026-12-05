import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-plus-jakarta-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Clínica Chang — Gestão Clínica",
  description:
    "Plataforma de recepção, agenda, encaminhamento em tempo real e prontuário eletrônico da Clínica Chang (Bahia, Brasil).",
  robots: { index: false, follow: false },
};

interface RootLayoutProps {
  readonly children: ReactNode;
}

export default function RootLayout({ children }: RootLayoutProps) {
  return (
    <html lang="pt-BR" className={plusJakartaSans.variable}>
      <body className="min-h-screen bg-[var(--surface-page)] font-sans text-[var(--brand-navy)] antialiased">
        {children}
      </body>
    </html>
  );
}
