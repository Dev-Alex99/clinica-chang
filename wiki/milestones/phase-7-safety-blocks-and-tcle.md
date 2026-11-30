# Phase 7 — Prescription Safety Alerts, Schedule Blocks/Holidays & Touch-Signed TCLE PDFs

## Timeline

### 2026-11-30 — MedX Quick Wins Delivery (`clinica-chang@6e74515`)
On 2026-11-30, as of `clinica-chang@6e74515`, Clínica Chang delivered three high-impact clinical safety and operational Quick Wins derived from the competitive MedX benchmark analysis (28 files changed, 14,463 insertions, 204 deletions): a deterministic prescription allergy and drug-interaction safety engine, schedule blocks/holidays integrated directly into slot generation, and touch-signed Informed Consent Terms (TCLE) with embedded PNG signature PDFs.

#### Competitive Benchmark & Roadmap (`docs/10-analisis-medx-y-hoja-de-ruta-competitiva.md`, `README.md`)
- On 2026-11-30, as of `clinica-chang@6e74515`, a formal competitive analysis against MedX (`docs/10-analisis-medx-y-hoja-de-ruta-competitiva.md`) was added to the repository, prioritizing high-value clinical safety and operational improvements for Clínica Chang and documenting the phased roadmap. `README.md` was updated accordingly.

#### Database Migration `0006` (`drizzle/0006_schedule_blocks_and_tcle.sql`, `drizzle/meta/0006_snapshot.json`, `src/db/schema/enums.ts`, `src/db/schema/workflow.ts`)
- On 2026-11-30, as of `clinica-chang@6e74515`, migration `0006_schedule_blocks_and_tcle.sql` was added and packaged into the production Docker image:
  - **`schedule_block_type` enum & `schedule_blocks` table:** Stores clinic-wide (`professional_id IS NULL`) or professional-specific blocks (`HOLIDAY`, `VACATION`, `UNAVAILABLE`, `MAINTENANCE`) with date ranges (`chk_schedule_blocks_date_range`), optional time windows (`start_time`, `end_time`), reason, and creator attribution.
  - **`consent_term_status` enum & `consent_terms` table:** Stores TCLE documents (`PENDING`, `SIGNED`, `EXPIRED`) linked to patient, encounter, and professional, with SHA-256 `token_hash`, `signature_data_url`, `signer_name`, `signer_cpf`, `signer_ip`, SHA-256 `content_hash`, `expires_at`, and `signed_at`.

#### 1. Prescription Allergy & Drug-Interaction Safety Engine (`src/lib/clinical/prescription-safety.ts`, `src/components/atendimento/clinical/documents-panel.tsx`)
- On 2026-11-30, as of `clinica-chang@6e74515`, real-time clinical decision support was added to the prescription composer:
  - Cross-checks prescribed items against the patient's recorded allergies (including pharmacological cross-reactivity classes such as penicillins/beta-lactams, NSAIDs, sulfonamides, etc.) and active/co-prescribed medications for clinically significant drug-drug interactions and duplicate therapy.
  - Surfaces deterministic, severity-graded safety banners inside `documents-panel.tsx` before prescription issuance so clinicians can review or adjust orders safely.

#### 2. Schedule Blocks & Holidays Integration (`src/lib/schedules/schedule-blocks-service.ts`, `src/lib/schedules/schedule-service.ts`, `/api/v1/schedule-blocks`, `/api/v1/schedule-blocks/[id]`, `src/components/recepcao/schedule-config-modal.tsx`, `src/components/recepcao/agenda-panel.tsx`, `src/components/shared/quick-schedule-modal.tsx`)
- On 2026-11-30, as of `clinica-chang@6e74515`, schedule blocking and holiday management were integrated end-to-end:
  - CRUD API endpoints (`/api/v1/schedule-blocks` and `/api/v1/schedule-blocks/[id]`) allow managing clinic-wide holidays and per-professional unavailability/vacation/maintenance periods.
  - `schedule-service.ts` evaluates active `schedule_blocks` during slot computation (`/api/v1/appointments/slots`), marking affected slots as blocked with the block reason across both `/recepcao` (`agenda-panel.tsx`, `schedule-config-modal.tsx`) and 1-click return scheduling (`quick-schedule-modal.tsx`).

#### 3. Touch-Signed Informed Consent Terms (TCLE) & Embedded PNG PDF (`src/lib/consents/consent-service.ts`, `src/lib/consents/tcle-templates.ts`, `src/lib/consents/consent-pdf.ts`, `/api/v1/consents`, `/api/v1/consents/[id]/pdf`, `/api/public/termo/[token]`, `/api/public/termo/[token]/sign`, `src/app/termo/[token]/page.tsx`, `src/components/public/consent-sign-client.tsx`)
- On 2026-11-30, as of `clinica-chang@6e74515`, a full TCLE lifecycle with mobile/tablet touch signature capture was added:
  - Clinicians generate TCLE links from curated templates (`tcle-templates.ts`) via `/api/v1/consents` inside the encounter documents panel (`documents-panel.tsx`).
  - Patients open `/termo/[token]` (backed by `/api/public/termo/[token]` and `/api/public/termo/[token]/sign`), review the consent text, and sign directly on an HTML5 touch/pointer signature canvas (`consent-sign-client.tsx`), recording signer name, CPF, IP address, timestamp, and SHA-256 content hash.
  - `/api/v1/consents/[id]/pdf` renders a branded PDF via `consent-pdf.ts` with the patient's captured PNG signature embedded directly in the signature block.

#### Verification Gate Recorded on 2026-11-30 (`clinica-chang@6e74515`)
- **Typecheck (`pnpm typecheck` / `tsc --noEmit`):** Passed with 0 errors on 2026-11-30 at `clinica-chang@6e74515`.
- **Lint (`pnpm lint` / `eslint .`):** Passed with 0 errors and 0 warnings on 2026-11-30 at `clinica-chang@6e74515`.
- **Tests (`pnpm test` / `vitest run`):** Passed with **32 test files** and **239 tests passed (239/239)** in 1.70s on 2026-11-30 at `clinica-chang@6e74515` (adding 28 new tests: `prescription-safety.test.ts` — 19 tests, `schedule-blocks-service.test.ts` — 4 tests, and `consent-service.test.ts` — 5 tests).
- **Production Build (`pnpm build` / `next build`):** Passed cleanly on 2026-11-30 at `clinica-chang@6e74515` (Next.js 15.5.29).
- **Production Docker Build (`docker build -t clinica-chang:prod-test .`):** Passed cleanly with exit code `0` in 33.0s on 2026-11-30 at `clinica-chang@6e74515`, verifying migration `0006_schedule_blocks_and_tcle.sql` and all new routes package cleanly into the standalone production image.

## Related Pages

- [Wiki Index](../index.md)
- [Brazil Healthcare Invariants](../compliance/brazil-healthcare-invariants.md)
- [Phase 6 — Complete Clinic Suite](./phase-6-complete-clinic-suite.md)
- [MedX Competitive Analysis & Roadmap](../../docs/10-analisis-medx-y-hoja-de-ruta-competitiva.md)
