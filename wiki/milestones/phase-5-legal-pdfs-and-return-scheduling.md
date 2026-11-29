# Phase 5 — Bahia Legal PDF Upgrades & 1-Click Return Scheduling

## Timeline

### 2026-11-28 — Bahia/Brazil Legal PDF Compliance & Direct 1-Click Return Scheduling (`clinica-chang@a9da03c`)
On 2026-11-28, as of `clinica-chang@a9da03c`, Clínica Chang upgraded all generated clinical PDFs to full Bahia/Brazil regulatory compliance and added direct 1-click return/follow-up scheduling from clinical workspaces and reception referrals on `main` (17 files changed, 2,986 insertions, 448 deletions).

#### Bahia / Brazil Legal PDF Upgrades (`src/lib/documents/pdf-renderer.ts`, `src/lib/documents/document-service.ts`, `src/lib/env.ts`, `src/components/atendimento/clinical/documents-panel.tsx`)
- On 2026-11-28, as of `clinica-chang@a9da03c`, clinical PDF rendering and document issuance were upgraded to enforce federal and Bahia state healthcare regulations:
  - **Medical Certificates & Reports (`CFM 2.381/2024`):** Standardized medical certificates (`ATESTADO_MEDICO`), attendance declarations, and clinical reports with mandatory issuer identification (`CRM-BA`, RQE when applicable, CPF/address), patient identification, explicit CID-10 disclosure consent block (only printed with express patient authorization per CFM ethics rules), start/duration dates, and clinic CNES/CNPJ metadata from `src/lib/env.ts`.
  - **Antimicrobial Prescriptions (`ANVISA RDC 471/2021`):** Added compliant 2-via (`1ª Via — Retenção na Farmácia` and `2ª Via — Orientação ao Paciente`) antimicrobial prescription generation with mandatory patient age, sex, 10-day validity notice, buyer identification fields, and pharmacy dispensing/retention block.
  - **Psychology Documents (`CFP 06/2019 / CRP-03`):** Upgraded psychological declarations, certificates, and reports (`DECLARACAO_PSICOLOGICA`, `ATESTADO_PSICOLOGICO`, `RELATORIO_PSICOLOGICO`) to conform to Resolução CFP nº 06/2019 and CRP-03 (Bahia) structure (identification, demand description, procedure, analysis, conclusion, finality/validity, and confidentiality notice).
  - **Diagnostic & Ultrasound Reports (`CFM 2.235/2019`):** Aligned imaging and diagnostic exam reports (`LAUDO_ULTRASSOM` / clinical reports) with CFM 2.235/2019 requirements covering clinical indication, technique, structured findings, diagnostic impression, and responsible physician signature block.

#### Direct 1-Click Return Scheduling (`src/components/shared/quick-schedule-modal.tsx`, `src/lib/auth/rbac.ts`, `src/lib/appointments/appointment-service.ts`, `src/lib/appointments/appointment-schemas.ts`)
- On 2026-11-28, as of `clinica-chang@a9da03c`, clinicians and receptionists can schedule return visits or referral follow-ups directly in 1 click without leaving their active workflow:
  - **Shared `QuickScheduleModal` (`src/components/shared/quick-schedule-modal.tsx`):** Reusable visual slot-picker modal pre-filled with patient, clinician, and specialty context, integrated into:
    - Clinical encounter workspace (`src/components/atendimento/clinical-encounter-workspace.tsx`, `src/app/atendimento/[encounterId]/page.tsx`)
    - Psychology encounter workspace (`src/components/atendimento/psychology-encounter-workspace.tsx`, `src/app/atendimento/[encounterId]/psicologia/page.tsx`)
    - Reception queue & internal referrals board (`src/components/recepcao/queue-board.tsx`)
  - **Clinician RBAC (`src/lib/auth/rbac.ts`):** Granted clinicians (`DOCTOR`, `PSYCHOLOGIST`) the `appointments:create` permission so they can book return appointments directly during consultations while preserving fail-closed audit trails.
  - **Atomic `referralId` Resolution (`src/lib/appointments/appointment-service.ts`, `src/lib/appointments/appointment-schemas.ts`):** Added optional `referralId` support to appointment creation so booking from an internal referral atomically links the new appointment and transitions the referral to `SCHEDULED` within a single database transaction.

#### Verification Gate Recorded on 2026-11-28 (`clinica-chang@a9da03c`)
- **Typecheck (`pnpm typecheck` / `tsc --noEmit`):** Passed with 0 errors on 2026-11-28 at `clinica-chang@a9da03c`.
- **Lint (`pnpm lint` / `eslint .`):** Passed with 0 errors and 0 warnings on 2026-11-28 at `clinica-chang@a9da03c`.
- **Tests (`pnpm test` / `vitest run`):** Passed with **22 test files** and **135 tests passed (135/135)** in 1.27s on 2026-11-28 at `clinica-chang@a9da03c` (expanding `document-service.test.ts`, `appointment-service.test.ts`, and `rbac.test.ts` to cover legal PDF payloads, clinician `appointments:create`, and atomic `referralId` resolution).
- **Production Build (`pnpm build` / `next build`):** Passed cleanly on 2026-11-28 at `clinica-chang@a9da03c` (62 app routes built).

## Related Pages

- [Wiki Index](../index.md)
- [Brazil Healthcare Invariants](../compliance/brazil-healthcare-invariants.md)
- [Phase 5 — TV Device Pairing & Fullscreen Ambient Display (`/painel`)](./phase-5-tv-pairing-display.md)
- [Phase 5 — Visual Agenda, Schedule Configurator & Pau Brasil Clinic Metadata](./phase-5-visual-agenda-and-pau-brasil.md)
- [Production-Readiness Polish — Brazilian PDF Compliance, Day-1 Use Cases & Operate Layout](./production-readiness-polish.md)
