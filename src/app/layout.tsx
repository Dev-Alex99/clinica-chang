import type { Metadata } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { FeatureFlagsProvider } from "@/components/layout/feature-flags";
import { getPlatformName } from "@/lib/env";
import "./globals.css";

// Self-hosted: production builds must not depend on reaching Google Fonts.
// IBM Plex Sans carries the interface; Sora the headings and the CuraDesk brand.
const ibmPlexSans = localFont({
  src: "../../node_modules/@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wght-normal.woff2",
  weight: "100 700",
  variable: "--font-ibm-plex-sans",
  display: "swap",
});

const sora = localFont({
  src: "../../node_modules/@fontsource-variable/sora/files/sora-latin-wght-normal.woff2",
  weight: "100 800",
  variable: "--font-sora",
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
    <html lang="pt-BR" className={`${ibmPlexSans.variable} ${sora.variable}`}>
      <body className="min-h-screen bg-neutral-50 font-sans text-neutral-900 antialiased">
        <FeatureFlagsProvider
          flags={{ voiceDictation: process.env.VOICE_DICTATION_ENABLED === "true" }}
        >
          {children}
        </FeatureFlagsProvider>
      </body>
    </html>
  );
}
