# Phase 2 & 3 — Clinical Records, Psychology CRP, Branded PDFs, Admin Audit & Theme

## Timeline

### 2026-11-28 — Phases 2 & 3 Completion (`clinica-chang@74ad33c`)
On 2026-11-28, as of `clinica-chang@74ad33c`, Phases 2 and 3 were completed on the `main` branch (55 files changed, 16,608 insertions, 266 deletions), delivering specialty medical records (CFM), segregated encrypted psychology records (CFP/CRP), branded clinical PDFs, local attachment storage, admin overview & LGPD audit console, and the Clínica Chang brand theme.

#### Backend Services & API Routes Delivered as of `clinica-chang@74ad33c`
- **Clinical Records, Allergies & Specialty Forms (CFM):** On 2026-11-28, as of `clinica-chang@74ad33c`, `src/lib/clinical/clinical-schemas.ts` and `src/lib/clinical/clinical-service.ts` were delivered with REST routes `src/app/api/v1/clinical-records/route.ts`, `src/app/api/v1/clinical-records/[id]/route.ts`, `src/app/api/v1/clinical-records/[id]/sign/route.ts`, `src/app/api/v1/clinical-records/[id]/addendums/route.ts`, `src/app/api/v1/patients/[id]/allergies/route.ts`, and `src/app/api/v1/catalog/codes/route.ts` (CID-10 / CIAP-2 autocomplete), supporting Clínica Geral, Alergologia/Imunologia, and Ultrassonografia records, immutable signing, append-only addendums, and fail-closed auditing.
- **Psychology Records & CFP/CRP Segregation:** On 2026-11-28, as of `clinica-chang@74ad33c`, `src/lib/psychology/crypto.ts`, `src/lib/psychology/psychology-schemas.ts`, and `src/lib/psychology/psychology-service.ts` were delivered with REST routes `src/app/api/v1/patients/[id]/psychology-records/route.ts`, `src/app/api/v1/psychology-records/[id]/route.ts`, `src/app/api/v1/psychology-records/[id]/sign/route.ts`, and `src/app/api/v1/psychology-records/[id]/addendums/route.ts`, enforcing AES-256-GCM field-level encryption for `anotacoesPrivadas` and strict psychologist-only RBAC isolation.
- **Branded Clinical Documents & PDF Renderer:** On 2026-11-28, as of `clinica-chang@74ad33c`, `src/lib/documents/document-service.ts` and `src/lib/documents/pdf-renderer.ts` were delivered with `src/app/api/v1/documents/route.ts` and `src/app/api/v1/documents/[id]/pdf/route.ts`, generating Clínica Chang–branded PDFs (prescriptions, certificates, exam requests, and reports) with SHA-256 integrity hashes.
- **Attachments Storage:** On 2026-11-28, as of `clinica-chang@74ad33c`, `src/lib/attachments/attachment-service.ts`, `src/app/api/v1/attachments/route.ts`, and `src/app/api/v1/attachments/[id]/route.ts` were delivered for validated clinical attachment upload/download, with local `storage/` excluded in `.gitignore`.
- **Admin Overview & LGPD Audit Logs:** On 2026-11-28, as of `clinica-chang@74ad33c`, `src/lib/admin/admin-service.ts`, `src/app/api/v1/admin/overview/route.ts`, and `src/app/api/v1/admin/audit-logs/route.ts` were delivered behind `ADMIN` RBAC enforcement.

#### `pt-BR` UI Workspaces & Brand Theme Delivered as of `clinica-chang@74ad33c`
- **Clinical Encounter Workspace (`/atendimento/[encounterId]`):** On 2026-11-28, as of `clinica-chang@74ad33c`, `src/app/atendimento/[encounterId]/page.tsx` and modular clinical components (`clinical-encounter-workspace.tsx`, `allergies-banner.tsx`, `code-autocomplete.tsx`, `documents-panel.tsx`, `history-panel.tsx`, `specialty-forms.tsx`, `types.ts`) were delivered.
- **Psychology Encounter Workspace (`/atendimento/[encounterId]/psicologia`):** On 2026-11-28, as of `clinica-chang@74ad33c`, `src/app/atendimento/[encounterId]/psicologia/page.tsx` and `src/components/atendimento/psychology-encounter-workspace.tsx` were delivered for CFP-compliant psychological records and encrypted private notes.
- **Admin Dashboard (`/admin`):** On 2026-11-28, as of `clinica-chang@74ad33c`, `src/app/admin/page.tsx` and `src/components/admin/admin-dashboard-client.tsx` were delivered for operational overview and LGPD audit log inspection.
- **Clínica Chang Brand Theme:** On 2026-11-28, as of `clinica-chang@74ad33c`, `public/images/clinica-chang-logo.png`, `<ClinicaChangLogo />` (`src/components/brand/clinica-chang-logo.tsx`), `Plus Jakarta Sans` (`src/app/layout.tsx`), and the Deep Slate Navy / Coastal Aqua palette (`src/app/globals.css`) were rolled out across all workspaces.

#### Verification Gate Recorded on 2026-11-28 (`clinica-chang@74ad33c`)
- **Typecheck (`pnpm typecheck` / `tsc --noEmit`):** Passed with 0 errors on 2026-11-28 at `clinica-chang@74ad33c`.
- **Lint (`pnpm lint` / `eslint .`):** Passed with 0 errors and 0 warnings on 2026-11-28 at `clinica-chang@74ad33c`.
- **Tests (`pnpm test` / `vitest run`):** Passed with **13 test files** and **92 tests passed (92/92)** in 795ms on 2026-11-28 at `clinica-chang@74ad33c` (adding 21 new tests across `clinical-service.test.ts` [6], `document-service.test.ts` [5], `crypto.test.ts` [8], and `psychology-service.test.ts` [2] on top of the 71 Phase 0–1 tests).
- **Production Build (`pnpm build` / `next build`):** Passed cleanly on 2026-11-28 at `clinica-chang@74ad33c` (compiled in 4.1s, 21/21 static pages generated, 37 app routes built).

#### Live HTTP Smoke Verification Recorded on 2026-11-28 (`clinica-chang@74ad33c`)
On 2026-11-28, against the production build started with `pnpm exec next start -p 3099` at `clinica-chang@74ad33c`, all 8 live HTTP checks passed and port `3099` was confirmed free on teardown:
- `GET /login` → HTTP `200` (response body confirmed to contain `Clínica Chang`).
- `GET /api/health` → HTTP `200` (`{"status":"ok","service":"clinica-chang",...}`).
- `POST /api/auth/login` (`secretaria@clinicachang.local`) → HTTP `200` with `cc_session` cookie set.
- `GET /api/v1/encounters` (secretary cookie) → HTTP `200`.
- `GET /api/v1/admin/overview` (secretary cookie) → HTTP `403` (live HTTP RBAC verified).
- `POST /api/auth/login` (`admin.medico@clinicachang.local`) → HTTP `200` with `cc_session` cookie set.
- `GET /api/v1/admin/overview` (admin cookie) → HTTP `200`.
- `GET /api/v1/admin/audit-logs` (admin cookie) → HTTP `200`.

## Related Pages

- [Wiki Index](../index.md)
- [Brand Identity and Theme](../decisions/brand-identity-and-theme.md)
- [Phase 1 — Reception, Agenda, and Real-Time SSE Routing MVP](./phase-1-reception-and-routing.md)
- [Brazil Healthcare Invariants](../compliance/brazil-healthcare-invariants.md)
