# Brand Identity and Theme

## Timeline

### 2026-11-28 — Clínica Chang Visual Identity & Theme Implementation (`clinica-chang@74ad33c`)
On 2026-11-28, as of `clinica-chang@74ad33c`, the visual identity and application theme were aligned to the user's uploaded **Clínica Chang** logo asset (`public/images/clinica-chang-logo.png`).

#### Palette Derived from the Clínica Chang Logo (`clinica-chang@74ad33c`)
On 2026-11-28, as of `clinica-chang@74ad33c`, the following design tokens were standardized in `src/app/globals.css` and applied across the application UI and generated PDFs:
- **Deep Slate Navy (`#263547`):** Primary brand ink, navigation headers, dark surfaces, and high-contrast headings.
- **Coastal Aqua (`#9ED8DF`):** Signature brand accent derived from the logo mark, used for highlights, badges, and subtle decorative dividers.
- **Soft Aqua (`#E6F6F8`):** Light tinted surface fill for active navigation pills, callout banners, and header panels.
- **Accessible Teal (`#1E7A84`):** High-contrast interactive accent for primary actions, links, and focus rings meeting WCAG AA contrast on light surfaces.

#### Typography & Brand Components (`clinica-chang@74ad33c`)
- **Typography:** On 2026-11-28, as of `clinica-chang@74ad33c`, **`Plus Jakarta Sans`** was configured in `src/app/layout.tsx` via `next/font/google` as the primary UI typeface.
- **Logo Component & Asset:** On 2026-11-28, as of `clinica-chang@74ad33c`, the official clinic logo was stored at `public/images/clinica-chang-logo.png` and wrapped in the reusable `<ClinicaChangLogo />` component (`src/components/brand/clinica-chang-logo.tsx`).
- **Branded Surfaces:** On 2026-11-28, as of `clinica-chang@74ad33c`, the Clínica Chang palette and `<ClinicaChangLogo />` were applied consistently across `/login`, `AppShell` (`src/components/layout/app-shell.tsx`), `/recepcao`, `/atendimento`, `/admin`, and the server-rendered clinical PDF templates (`src/lib/documents/pdf-renderer.ts`).

### 2026-12-11 — CuraDesk platform identity "B · Acolhida" (ticket brand/01)
On 2026-12-11 Alejandro chose direction **B · Acolhida** for the platform. The navy/aqua palette above stops being the platform theme: it was Clínica Chang's identity, and Clínica Chang is one tenant. The entry above is history.

- **Mark:** an entrance arch (jade) with its lit doorway (lavender): the first gesture of a clinic is to receive. Components in `src/components/brand/curadesk-logo.tsx`: `CuraDeskMark` and the horizontal `CuraDeskLogo`, each in `light`, `dark` and `mono` tones. The "curadesk" wordmark is Sora 600 converted to outlines (no font dependency). `src/app/icon.svg` is the mark; `src/app/apple-icon.png` and `public/icons/icon-{192,512}.png` are the mark on the jade-50 tile; `src/app/manifest.ts` serves the PWA manifest with the platform name.
- **Tokens:** `src/lib/brand/tokens.ts` holds the palette, and `src/app/globals.css` declares it in `@theme`: `primary-50…950` (jade, 600 = action, 700 = links/text), `neutral-50…950` (green-tinted greys), `accent` (lavender `#bfb2f9`: keyboard focus, selection, the inside of the mark), and `danger`/`warning`/`success`/`info` as 50…950 scales plus the roles `-bg`, `-border`, `-solid`, `-text`, `-on-dark`, `-dark-bg`. Tailwind's own hues (slate, red, amber, emerald, sky, indigo…) are no longer used in the UI. Success green (`#338004`) is a different hue from the jade. `brand-tokens.test.ts` checks that globals.css matches the tokens, snapshots them, checks WCAG AA for the main pairs and refuses any navy/aqua colour in `src/app` and `src/components`.
- **Critical values:** red is reserved for danger. A critical value is always solid red + octagon icon + the word "Crítico" (`CriticalBadge`, `src/components/shared/status-badge.tsx`), in the inbox, the patient summary, the lab value table and the critical prescription alerts.
- **Typography:** IBM Plex Sans for the interface and Sora for headings (`h1`–`h3`, `font-display`), both self-hosted through `next/font/local` from `@fontsource-variable/*`. Plus Jakarta Sans is gone.
- **Platform vs clinic:** login, `/configurar-mfa`, `/selecionar-clinica`, the inactivity lock and the app header carry CuraDesk; the active clinic's name appears as context beside it. The login asks for **E-mail** (`type="email"`, generic placeholder `seu.email@clinica.com.br`); the server still accepts the username shortcut. **Clinical PDFs are unchanged**: they carry each clinic's identity.
- **Public patient pages (spec 05/15, decision D-B, 2026-12-12):** `/cadastro`, `/documento` and `/termo` are headed by the issuing clinic's name in Sora (no mark) with "Enviado por meio do CuraDesk" in the footer (`PublicPageShell`, `src/components/public/public-page-shell.tsx`). A link that finds no clinic shows `CuraDeskLogo` and no footer. Invalid, expired, used, signed, blocked and unavailable links share one status component (`PublicLinkStatus`). `ClinicaChangLogo` (the stethoscope) was deleted.

### 2026-12-11 — CuraDesk mark evolution "Abraço CD" & commercial landing (`curadesk-landing@ea29c5e`)
On 2026-12-11, while building the separate commercial landing repository `curadesk-landing` (`curadesk.com.br`), Alejandro kept the **B · Acolhida** palette (`primary` jade, `accent` lavender `#bfb2f9`, green-tinted neutrals) and typography (**Sora** + **IBM Plex Sans**), and selected a more refined symbol: **Abraço CD** (two interlocking curved ribbons forming an abstract `C`/`D` embrace around a central jade dot), paired with the `CuraDesk` wordmark in Sora 600.

- **Assets (`curadesk-landing@ea29c5e`):** `public/brand/curadesk-{mark,mark-dark,mono-mark,lockup,lockup-dark}.svg`, `public/favicon.svg`, `public/apple-touch-icon.png`, and `public/og-image.png`.
- **Follow-up note:** As of `curadesk-landing@ea29c5e`, the **Abraço CD** mark is live in `curadesk-landing`; `clinica-chang` still carries the earlier archway mark until synced.

### 2026-12-12 — "Abraço CD" replaces the arch in the app (ticket brand/03)
On 2026-12-12 Alejandro decided to bring the landing's **Abraço CD** symbol (`curadesk-landing@fe50a21`, `public/brand/`) into the app. The entrance arch of the 2026-12-11 entry is history. Palette and typography do not change.

- **Components:** `CuraDeskMark` and `CuraDeskLogo` (`src/components/brand/curadesk-logo.tsx`) draw the landing's geometry: a jade outer ribbon (the C), a lavender inner ribbon (the D) and a central dot. Light: `primary-600` / `accent` / `primary-500`; dark: `primary-500` / `accent` / `primary-300`; mono: `currentColor`, the inner ribbon at 0.4 opacity.
- **Wordmark:** "CuraDesk" (capital C and D, as on the landing), Sora 600 at 26px, -0.03em tracking, "Cura" in `neutral-950`/`neutral-50` and "Desk" in `primary-600`/`primary-300`. Converted to outlines from `@fontsource-variable/sora` with fontTools (variable font instanced at `wght=600`, GPOS kerning applied), so it renders without the font. Lockup `viewBox` is `0 0 176 48` (the landing's `198` leaves empty space on the right).
- **Icons:** `src/app/icon.svg` is the landing's `favicon.svg`; `curadesk-logo.test.tsx` fails if it drifts from `CuraDeskMark`. `src/app/apple-icon.png` (180) and `public/icons/icon-{192,512}.png` are the mark at 48% of a `primary-50` tile, like the landing's `apple-touch-icon.png`, which keeps it inside the maskable safe zone. At 16 px the favicon still reads as a ring with a dot.
- **Consumers:** login, inactivity lock, app header, public pages and the TV panel (`tv-live-display.tsx`, `tv-pairing-screen.tsx`) use the components, so they changed with them.

## Related Pages

- [Wiki Index](../index.md)
- [Project Identity and Scope](./project-identity-and-scope.md)
- [Phase 2 & 3 — Clinical Records, Psychology CRP, Branded PDFs, Admin Audit & Theme](../milestones/phase-2-and-3-complete.md)
