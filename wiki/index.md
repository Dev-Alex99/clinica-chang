# Clínica Chang — Historical Project Wiki

On 2026-11-28, this historical project wiki was initialized to record dated project decisions, architectural choices, and regulatory invariants for **Clínica Chang**. Every entry records what was decided or changed on a specific date, with pointers to canonical specifications in [`../docs/`](../docs/) and [`../CODING_STANDARDS.md`](../CODING_STANDARDS.md).

## Decisions

- [Project Identity and Scope](./decisions/project-identity-and-scope.md) — Origin of the clinic management application, MVP boundaries (2026-11-26), and the rename from `Farol Clínica` to `Clínica Chang` (2026-11-28).
- [Tech Stack and Architecture](./decisions/tech-stack-and-architecture.md) — Core technology stack selected on 2026-11-26 and rationale for SSE with PostgreSQL `LISTEN/NOTIFY` over WebSockets/Redis.

## Compliance

- [Brazil Healthcare Invariants](./compliance/brazil-healthcare-invariants.md) — Non-negotiable e-SUS APS/CadSUS, CFM, CFP/CRP, and LGPD Art. 11 invariants documented on 2026-11-26.

## Milestones

- [Phase 0 — Foundation & Pit of Success](./milestones/phase-0-foundation.md) — Completion of Phase 0 on `main` (2026-11-28, `clinica-chang@9e4eea9`), including database schema/triggers, RBAC, auth, fail-closed auditing, and 43 passing tests.
- [Phase 1 — Reception, Agenda, and Real-Time SSE Routing MVP](./milestones/phase-1-reception-and-routing.md) — Completion of Phase 1 on `main` (2026-11-28, `clinica-chang@37cac37`), delivering e-SUS/CadSUS patients, clinic catalog & appointments, encounter state machine with optimistic locking & SSE `LISTEN/NOTIFY`, `pt-BR` UI workspaces (`/login`, `/recepcao`, `/atendimento`), and 71 passing tests.
