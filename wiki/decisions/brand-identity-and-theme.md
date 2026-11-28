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

## Related Pages

- [Wiki Index](../index.md)
- [Project Identity and Scope](./project-identity-and-scope.md)
- [Phase 2 & 3 — Clinical Records, Psychology CRP, Branded PDFs, Admin Audit & Theme](../milestones/phase-2-and-3-complete.md)
