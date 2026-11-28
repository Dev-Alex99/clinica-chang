# Production-Readiness Polish — Brazilian PDF Compliance, Day-1 Use Cases & Operate Layout

## Timeline

### 2026-11-28 — Production-Readiness Polish (`clinica-chang@9eacb89`)
On 2026-11-28, as of `clinica-chang@9eacb89`, Clínica Chang completed a production-readiness pass on `main` (27 files changed, 7,041 insertions, 2,175 deletions), upgrading Brazilian clinical PDF compliance, closing remaining Day-1 clinic operational use cases, and applying the Impeccable `Operate` high-density layout redesign across all workspaces.

#### Brazilian Clinical PDF Compliance Upgrades (`clinica-chang@9eacb89`)
- **Clinic Profile & Institutional Header (`src/lib/env.ts`, `src/lib/documents/pdf-renderer.ts`):** On 2026-11-28, as of `clinica-chang@9eacb89`, `getClinicProfile()` was added to `src/lib/env.ts` (`CLINIC_NAME`, `CLINIC_ADDRESS`, `CLINIC_PHONE`, `CLINIC_CNPJ`, `CLINIC_CNES`) and wired into `src/lib/documents/pdf-renderer.ts` so every A4 clinical PDF renders the institutional header, Clínica Chang palette (`#263547` / `#9ED8DF`), patient identification (honoring `socialName`), professional council registration (`CRM`/`CRP` + `UF` + `RQE`), and WinAnsi-safe Portuguese diacritics.
- **Regulatory Document Templates (`src/lib/documents/pdf-renderer.ts`, `src/lib/documents/document-service.ts`):** On 2026-11-28, as of `clinica-chang@9eacb89`, dedicated Brazilian regulatory templates and mandatory disclosures were implemented across all six clinical document types:
  - **Receituário Médico (`PRESCRIPTION`):** Structured medication items (dosage, route, quantity, frequency, duration, instructions).
  - **Atestado Médico (`MEDICAL_CERTIFICATE`):** Optional CID-10 inclusion gated by explicit patient authorization text per **Resolução CFM nº 1.658/2002**, plus days off, start date, and purpose.
  - **Laudo de Ultrassonografia (`ULTRASOUND_REPORT`):** Structured exam title, clinical indication, requesting physician, technique, findings, impression, and the mandatory **CBR** clinical-correlation disclaimer.
  - **Declaração Psicológica (`PSYCHOLOGY_DECLARATION`):** Attendance date/time window and the **Resolução CFP nº 06/2019** notice prohibiting diagnosis, symptoms, or psychological states.
  - **Solicitação de Exames (`EXAM_REQUEST`) & Encaminhamento (`REFERRAL`):** Structured exam lists, target specialty, destination, and clinical justification.
- **LGPD Least-Privilege Reception Access (`src/lib/documents/document-service.ts`, `src/lib/documents/document-service.test.ts`):** On 2026-11-28, as of `clinica-chang@9eacb89`, secretary listing of `GET /api/v1/documents` was hardened to return only `releasedForReception: true` metadata without exposing clinical `body` payloads, while still permitting PDF download via `GET /api/v1/documents/[id]/pdf`.

#### Day-1 Clinic Use-Case Closures (`clinica-chang@9eacb89`)
- **Patient Active Conditions / Problem List (`src/lib/clinical/conditions-service.ts`, `src/app/api/v1/patients/[id]/conditions/route.ts`, `src/components/atendimento/clinical/conditions-strip.tsx`):** On 2026-11-28, as of `clinica-chang@9eacb89`, longitudinal patient conditions with CID-10 / CIAP-2 codes, status transitions (`ACTIVE`, `RESOLVED`, `INACTIVE`), and fail-closed auditing were delivered behind clinical RBAC (strictly `403` for `SECRETARY`), paired with unit/integration coverage in `src/lib/clinical/conditions-service.test.ts` (4 tests).
- **Reception, Agenda & Queue Operations (`src/components/recepcao/patient-panel.tsx`, `src/components/recepcao/agenda-panel.tsx`, `src/components/recepcao/queue-board.tsx`, `src/components/recepcao/types.ts`):** On 2026-11-28, as of `clinica-chang@9eacb89`, reception workflows were completed for patient registration/editing, appointment scheduling and status management, encounter check-in/routing, and released-document printing.
- **Clinical Documents & Admin Operations (`src/components/atendimento/clinical/documents-panel.tsx`, `src/lib/admin/admin-service.ts`, `src/app/api/v1/admin/overview/route.ts`, `src/components/admin/admin-dashboard-client.tsx`):** On 2026-11-28, as of `clinica-chang@9eacb89`, structured document authoring (matching the upgraded PDF schemas) and expanded administrative operational metrics were completed.

#### Impeccable `Operate` Density Redesign (`clinica-chang@9eacb89`)
- **Workspace Ergonomics (`src/components/layout/app-shell.tsx`, `src/app/login/page.tsx`, `src/components/recepcao/*`, `src/components/atendimento/*`, `src/components/admin/admin-dashboard-client.tsx`):** On 2026-11-28, as of `clinica-chang@9eacb89`, all clinical, psychology, reception, and admin workspaces were refined to the Impeccable `Operate` density profile—tightening chrome, prioritizing scanability for queues, allergies, conditions, history, and forms, and preserving crisp `pt-BR` medical copy without technical jargon.

#### Verification Gate Recorded on 2026-11-28 (`clinica-chang@9eacb89`)
- **Typecheck (`pnpm typecheck` / `tsc --noEmit`):** Passed with 0 errors on 2026-11-28 at `clinica-chang@9eacb89`.
- **Lint (`pnpm lint` / `eslint .`):** Passed with 0 errors and 0 warnings on 2026-11-28 at `clinica-chang@9eacb89`.
- **Tests (`pnpm test` / `vitest run`):** Passed with **14 test files** and **97 tests passed (97/97)** in 830ms on 2026-11-28 at `clinica-chang@9eacb89` (including 4 new tests in `conditions-service.test.ts` and expanded PDF/document tests in `document-service.test.ts`).
- **Production Build (`pnpm build` / `next build`):** Passed cleanly on 2026-11-28 at `clinica-chang@9eacb89` (compiled in 2.9s, 21/21 static pages generated, 38 app routes built).

#### Live HTTP PDF & RBAC Smoke Verification Recorded on 2026-11-28 (`clinica-chang@9eacb89`)
On 2026-11-28, against the production build started with `pnpm exec next start -p 3099` at `clinica-chang@9eacb89`, all live HTTP checks passed and port `3099` was confirmed free on teardown:
- `POST /api/auth/login` (`secretaria@clinicachang.local`) → HTTP `200`.
- `GET /api/v1/documents` (secretary cookie) → HTTP `200`, returned seeded released prescription `CC-DEMO-2026-RX01` (`id: 42000000-0000-4000-8000-000000000001`), confirmed **no `body` field exposed**.
- `GET /api/v1/documents/42000000-0000-4000-8000-000000000001/pdf` (secretary cookie) → HTTP `200`, `Content-Type: application/pdf`, magic header `%PDF-` (3,208 bytes).
- `GET /api/v1/patients/10000000-0000-4000-8000-000000000008/conditions` (secretary cookie) → HTTP `403` (RBAC verified).
- `POST /api/auth/login` (`admin.medico@clinicachang.local`) → HTTP `200`.
- `GET /api/v1/patients/10000000-0000-4000-8000-000000000008/conditions` (admin/doctor cookie) → HTTP `200`.
- `GET /api/v1/admin/overview` (admin cookie) → HTTP `200`.

## Related Pages

- [Wiki Index](../index.md)
- [Phase 2 & 3 — Clinical Records, Psychology CRP, Branded PDFs, Admin Audit & Theme](./phase-2-and-3-complete.md)
- [Brazil Healthcare Invariants](../compliance/brazil-healthcare-invariants.md)
- [Brand Identity and Theme](../decisions/brand-identity-and-theme.md)
