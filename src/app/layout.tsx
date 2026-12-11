import type { Metadata } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { FeatureFlagsProvider } from "@/components/layout/feature-flags";
import { getPlatformName } from "@/lib/env";
import "./globals.css";

// Self-hosted: production builds must not depend on reaching Google Fonts.
const plusJakartaSans = localFont({
  src: "../../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2",
  weight: "200 800",
  variable: "--font-plus-jakarta-sans",
  display: "swap",
});

export function generateMetadata(): Metadata {
  return {
    title: `${getPlatformName()} — Gestão Clínica`,
    description:
      "Plataforma de recepção, agenda, encaminhamento em tempo real e prontuário eletrônico.",
    robots: { index: false, follow: false },
  };
}

interface RootLayoutProps {
  readonly children: ReactNode;
}

export default function RootLayout({ children }: RootLayoutProps) {
  return (
    <html lang="pt-BR" className={plusJakartaSans.variable}>
      <body className="min-h-screen bg-[var(--surface-page)] font-sans text-[var(--brand-navy)] antialiased">
        <FeatureFlagsProvider
          flags={{ voiceDictation: process.env.VOICE_DICTATION_ENABLED === "true" }}
        >
          {children}
        </FeatureFlagsProvider>
      </body>
    </html>
  );
}
