# Clínica Chang — Historical Project Wiki

On 2026-11-28, this historical project wiki was initialized to record dated project decisions, architectural choices, and regulatory invariants for **Clínica Chang**. Every entry records what was decided or changed on a specific date, with pointers to canonical specifications in [`../docs/`](../docs/) and [`../CODING_STANDARDS.md`](../CODING_STANDARDS.md).

## Decisions

- [Project Identity and Scope](./decisions/project-identity-and-scope.md) — Origin of the clinic management application, MVP boundaries (2026-11-26), and the rename from `Farol Clínica` to `Clínica Chang` (2026-11-28).
- [Tech Stack and Architecture](./decisions/tech-stack-and-architecture.md) — Core technology stack selected on 2026-11-26 and rationale for SSE with PostgreSQL `LISTEN/NOTIFY` over WebSockets/Redis.
- [Brand Identity and Theme](./decisions/brand-identity-and-theme.md) — Clínica Chang logo palette (`#263547`, `#9ED8DF`, `#E6F6F8`, `#1E7A84`), `Plus Jakarta Sans`, and `<ClinicaChangLogo />` standardized on 2026-11-28 (`clinica-chang@74ad33c`).

## Compliance

- [Brazil Healthcare Invariants](./compliance/brazil-healthcare-invariants.md) — Non-negotiable e-SUS APS/CadSUS, CFM, CFP/CRP, and LGPD Art. 11 invariants documented on 2026-11-26.

## Milestones

- [Phase 0 — Foundation & Pit of Success](./milestones/phase-0-foundation.md) — Completion of Phase 0 on `main` (2026-11-28, `clinica-chang@9e4eea9`), including database schema/triggers, RBAC, auth, fail-closed auditing, and 43 passing tests.
- [Phase 1 — Reception, Agenda, and Real-Time SSE Routing MVP](./milestones/phase-1-reception-and-routing.md) — Completion of Phase 1 on `main` (2026-11-28, `clinica-chang@37cac37`), delivering e-SUS/CadSUS patients, clinic catalog & appointments, encounter state machine with optimistic locking & SSE `LISTEN/NOTIFY`, `pt-BR` UI workspaces (`/login`, `/recepcao`, `/atendimento`), and 71 passing tests.
- [Phase 2 & 3 — Clinical Records, Psychology CRP, Branded PDFs, Admin Audit & Theme](./milestones/phase-2-and-3-complete.md) — Completion of Phases 2 & 3 on `main` (2026-11-28, `clinica-chang@74ad33c`), delivering specialty medical records (CFM), encrypted CFP/CRP psychology records, branded clinical PDFs, attachment storage, `/admin` overview & LGPD audit console, Clínica Chang theme, 92 passing tests, and live HTTP smoke verification.
- [Production-Readiness Polish — Brazilian PDF Compliance, Day-1 Use Cases & Operate Layout](./milestones/production-readiness-polish.md) — Production-readiness pass on `main` (2026-11-28, `clinica-chang@9eacb89`), upgrading Brazilian regulatory PDF compliance (CFM/CBR/CFP), closing Day-1 clinical & reception use cases (including patient conditions with RBAC), applying the Impeccable `Operate` density redesign, and passing 97/97 tests plus live PDF/RBAC smoke checks.
- [Phase 5 — Clinic Productivity Suite](./milestones/phase-5-clinic-productivity.md) — Completion of Phase 5 on `main` (2026-11-28, `clinica-chang@f2dee63`), delivering migration `0002`, pre-registration onboarding links, ViaCEP lookup, WhatsApp deep-links, waiting-room TV panel (`/painel`), voice dictation & clinical calculators, personal templates, CPF-gated document sharing, internal referrals, daily CSV reports, and 123/123 passing tests.
- [Phase 5 — Visual Agenda, Schedule Configurator & Pau Brasil Clinic Metadata](./milestones/phase-5-visual-agenda-and-pau-brasil.md) — Visual agenda upgrade and Pau Brasil/BA clinic standardization on `main` (2026-11-28, `clinica-chang@2d63e0f`), adding `Grade do Dia`, `Semana`, `Lista`, `Configurar Horários`, inline quick patient creation, `/api/v1/schedules`, `/api/v1/appointments/slots`, official Pau Brasil/BA CNPJ/address metadata, and 131/131 passing tests.
- [Phase 5 — TV Device Pairing & Fullscreen Ambient Display (`/painel`)](./milestones/phase-5-tv-pairing-display.md) — Zero-login TV code pairing system and fullscreen ambient waiting-room display on `main` (2026-11-28, `clinica-chang@955e3cf`), adding migration `0003_tv_display_devices.sql`, scoped `cc_tv_device` cookie auth, fullscreen `/painel` (auto-hiding dock, chime + `pt-BR` voice, `Tela Cheia (F)`), `Vincular TV` modal, and 134/134 passing tests.
- [Phase 5 — Bahia Legal PDF Upgrades & 1-Click Return Scheduling](./milestones/phase-5-legal-pdfs-and-return-scheduling.md) — Bahia/Brazil legal PDF compliance (`CFM 2.381/2024`, `ANVISA RDC 471/2021` 2-via antimicrobials, `CFP 06/2019 / CRP-03`, `CFM 2.235/2019`) and direct 1-click return scheduling (`QuickScheduleModal`, clinician `appointments:create`, atomic `referralId` resolution) on `main` (2026-11-28, `clinica-chang@a9da03c`), with 135/135 passing tests.
