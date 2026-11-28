# Phase 5 — Clinic Productivity Suite

## Timeline

### 2026-11-28 — Clinic Productivity Suite (`clinica-chang@f2dee63`)
On 2026-11-28, as of `clinica-chang@f2dee63`, Clínica Chang completed the Phase 5 clinic staff-productivity release on `main` (45 files changed, 16,339 insertions, 126 deletions), adding migration `0002_clinic_productivity_workflow.sql`, self-service patient pre-registration, ViaCEP auto-fill, WhatsApp quick-links, a waiting-room TV call panel, pt-BR clinical voice dictation & calculators, personal clinical templates, CPF-gated document sharing, internal referrals/return suggestions, and daily CSV reporting.

#### Database Migration `0002` (`drizzle/0002_clinic_productivity_workflow.sql`, `src/db/schema/workflow.ts`, `src/db/schema/enums.ts`)
- On 2026-11-28, as of `clinica-chang@f2dee63`, migration `0002_clinic_productivity_workflow.sql` introduced four PostgreSQL enums (`clinical_template_category`, `internal_referral_kind`, `internal_referral_status`, `internal_referral_urgency`) and four tables with indexes and check constraints:
  - `patient_onboarding_links` — hashed single-use pre-registration tokens (`token_hash`, `expected_name`, `expected_phone`, `expires_at`, `used_at`, `patient_id`).
  - `clinical_templates` — per-professional reusable templates (`PRESCRIPTION`, `EXAM_REQUEST`, `MEDICAL_CERTIFICATE`, `ULTRASOUND_REPORT`, `SOAP_SNIPPET`) stored as structured JSONB.
  - `document_share_links` — hashed, expiring, revocable document share tokens with `access_count` and `failed_attempts` tracking.
  - `internal_referrals` — doctor-to-reception internal referrals (`INTERNAL_REFERRAL`) and return-visit suggestions (`RETURN_SUGGESTION`) with `SAME_DAY`/`SCHEDULED` urgency and workflow status transitions (`PENDING`, `ENQUEUED`, `SCHEDULED`, `DISMISSED`).

#### Reception, Public Self-Service & Waiting-Room Productivity (`clinica-chang@f2dee63`)
- **Pre-Registration Onboarding Links (`src/lib/onboarding/onboarding-service.ts`, `/api/v1/onboarding-links`, `/api/public/cadastro/[token]`, `/cadastro/[token]`):** On 2026-11-28, as of `clinica-chang@f2dee63`, receptionists can generate expiring single-use links for patients to self-register demographic, CadSUS/e-SUS, and address fields before arrival, with WhatsApp share shortcuts in `src/components/recepcao/patient-panel.tsx`.
- **ViaCEP Address Lookup (`src/app/api/public/cep/[cep]/route.ts`, `src/components/recepcao/patient-panel.tsx`, `src/components/public/onboarding-form.tsx`):** On 2026-11-28, as of `clinica-chang@f2dee63`, a public CEP lookup proxy was added to auto-fill street, neighborhood, city, and UF in both reception patient forms and the public pre-registration form.
- **WhatsApp Deep-Links (`src/components/recepcao/patient-panel.tsx`, `src/components/recepcao/agenda-panel.tsx`, `src/components/recepcao/queue-board.tsx`):** On 2026-11-28, as of `clinica-chang@f2dee63`, one-click WhatsApp confirmation, pre-registration, and document-delivery links were integrated across reception workflows.
- **Waiting-Room TV Call Panel (`src/lib/painel/painel-service.ts`, `/api/v1/painel/calls`, `/painel`, `src/components/painel/tv-panel-client.tsx`):** On 2026-11-28, as of `clinica-chang@f2dee63`, a full-screen LGPD-safe waiting-room display (`/painel`) with real-time SSE updates, audio chime, and masked patient call announcements was delivered alongside navigation updates in `src/components/layout/app-shell.tsx`.

#### Clinical Workspace & Document Delivery Productivity (`clinica-chang@f2dee63`)
- **Voice Dictation & Clinical Calculators (`src/components/atendimento/clinical/voice-dictation-button.tsx`, `src/components/atendimento/clinical/clinical-calculators.tsx`, `src/components/atendimento/clinical/specialty-forms.tsx`, `src/components/atendimento/clinical-encounter-workspace.tsx`):** On 2026-11-28, as of `clinica-chang@f2dee63`, browser Web Speech API (`pt-BR`) voice dictation and inline clinical calculators (BMI/IMC, gestational age/DPP, pediatric dosing, Cockcroft-Gault) were embedded directly into specialty clinical forms.
- **Personal Clinical Templates (`src/lib/templates/template-service.ts`, `/api/v1/templates`, `/api/v1/templates/[id]`, `src/components/atendimento/clinical/documents-panel.tsx`):** On 2026-11-28, as of `clinica-chang@f2dee63`, clinicians can save, apply, and delete personal templates for SOAP snippets, prescriptions, exam requests, certificates, and ultrasound reports.
- **CPF-Gated Document Share Links (`src/lib/documents/share-service.ts`, `/api/v1/documents/[id]/share`, `/api/public/documento/[token]`, `/api/public/documento/[token]/download`, `/documento/[token]`):** On 2026-11-28, as of `clinica-chang@f2dee63`, clinicians and receptionists can generate time-limited share links for released clinical PDFs; patients authenticate with CPF digits before downloading, with failed-attempt lockout and fail-closed audit logging.
- **Internal Referrals & Return Suggestions (`src/lib/referrals/referral-service.ts`, `/api/v1/referrals`, `/api/v1/referrals/[id]`, `src/components/recepcao/queue-board.tsx`, `src/components/atendimento/clinical-encounter-workspace.tsx`):** On 2026-11-28, as of `clinica-chang@f2dee63`, clinicians can dispatch same-day internal referrals or follow-up return suggestions straight to the reception queue board for one-click enqueuing or scheduling.

#### Administrative Daily CSV Reports (`clinica-chang@f2dee63`)
- **Daily Operational Report & CSV Export (`src/lib/admin/reports-service.ts`, `/api/v1/admin/reports/daily`, `src/components/admin/admin-dashboard-client.tsx`):** On 2026-11-28, as of `clinica-chang@f2dee63`, administrators can view daily encounter/appointment/professional throughput metrics and export UTF-8 BOM CSV files for spreadsheet reconciliation.

#### Verification Gate Recorded on 2026-11-28 (`clinica-chang@f2dee63`)
- **Typecheck (`pnpm typecheck` / `tsc --noEmit`):** Passed with 0 errors on 2026-11-28 at `clinica-chang@f2dee63`.
- **Lint (`pnpm lint` / `eslint .`):** Passed with 0 errors and 0 warnings on 2026-11-28 at `clinica-chang@f2dee63`.
- **Tests (`pnpm test` / `vitest run`):** Passed with **20 test files** and **123 tests passed (123/123)** in 1.16s on 2026-11-28 at `clinica-chang@f2dee63` (adding `onboarding-service.test.ts`, `template-service.test.ts`, `share-service.test.ts`, `referral-service.test.ts`, and `reports-service.test.ts`).
- **Production Build (`pnpm build` / `next build`):** Passed cleanly on 2026-11-28 at `clinica-chang@f2dee63` (compiled in 3.4s, 27/27 static pages generated, 55 app routes built).

## Related Pages

- [Wiki Index](../index.md)
- [Production-Readiness Polish — Brazilian PDF Compliance, Day-1 Use Cases & Operate Layout](./production-readiness-polish.md)
- [Brazil Healthcare Invariants](../compliance/brazil-healthcare-invariants.md)
- [Brand Identity and Theme](../decisions/brand-identity-and-theme.md)
