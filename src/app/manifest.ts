import type { MetadataRoute } from "next";
import { getPlatformName } from "@/lib/env";
import { BRAND_PALETTE } from "@/lib/brand/tokens";

// PLATFORM_NAME is read at request time, not baked in at build time.
export const dynamic = "force-dynamic";

/** Web app manifest: the platform (CuraDesk) identity, never a clinic's. */
export default function manifest(): MetadataRoute.Manifest {
  const name = getPlatformName();
  return {
    name: `${name} — Gestão Clínica`,
    short_name: name,
    description:
      "Plataforma de recepção, agenda, encaminhamento em tempo real e prontuário eletrônico.",
    lang: "pt-BR",
    start_url: "/",
    display: "standalone",
    background_color: BRAND_PALETTE.neutral[50],
    theme_color: BRAND_PALETTE.primary[600],
    icons: [
      { src: "/icon.svg", type: "image/svg+xml", sizes: "any", purpose: "any" },
      { src: "/icons/icon-192.png", type: "image/png", sizes: "192x192", purpose: "any" },
      { src: "/icons/icon-512.png", type: "image/png", sizes: "512x512", purpose: "any" },
      { src: "/icons/icon-512.png", type: "image/png", sizes: "512x512", purpose: "maskable" },
    ],
  };
}
