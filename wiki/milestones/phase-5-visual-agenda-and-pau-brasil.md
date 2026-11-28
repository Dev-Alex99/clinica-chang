# Phase 5 — Visual Agenda, Schedule Configurator & Pau Brasil Clinic Metadata

## Timeline

### 2026-11-28 — Visual Slot-Grid & Weekly Agenda, Schedule Configurator, and Pau Brasil Clinic Metadata (`clinica-chang@2d63e0f`)
On 2026-11-28, as of `clinica-chang@2d63e0f`, Clínica Chang shipped an upgrade to the reception scheduling workspace and standardized official clinic metadata for Pau Brasil/BA on `main` (11 files changed, 5,097 insertions, 432 deletions).

#### Official Pau Brasil Clinic Metadata (`src/lib/env.ts`, `src/lib/documents/pdf-renderer.ts`, `src/app/login/page.tsx`, `docker-compose.coolify.yml`)
- On 2026-11-28, as of `clinica-chang@2d63e0f`, default environment configuration, clinical PDF headers/footers, login branding, and Coolify deployment manifests were standardized with the clinic's official Pau Brasil/BA registration details:
  - **CNPJ:** `51.534.778/0001-11` (`CLINIC_CNPJ`)
  - **Endereço:** `Rua Roque Reinaldo, nº 11 - Bairro Ruy Falcão - Pau Brasil - BA - CEP 45890-000` (`CLINIC_ADDRESS`)
  - **Cidade/UF:** `Pau Brasil/BA` (`CLINIC_CITY`)

#### Schedule Management & Slot-Availability APIs (`src/lib/schedules/schedule-service.ts`, `/api/v1/schedules`, `/api/v1/schedules/[id]`, `/api/v1/appointments/slots`)
- On 2026-11-28, as of `clinica-chang@2d63e0f`, a dedicated schedule service and REST API surface were introduced to drive visual slot grids and weekly capacity views:
  - **`/api/v1/schedules` & `/api/v1/schedules/[id]`:** CRUD management of professional weekly schedule blocks (`weekday`, start/end times, slot duration, specialty/room assignment, active status) with RBAC enforcement and fail-closed audit logging.
  - **`/api/v1/appointments/slots`:** Real-time slot availability endpoint supporting `mode=day` (slot-by-slot daily grid per professional) and `mode=week` (weekly occupancy and free-slot summary across professionals).

#### Next-Level Visual Agenda (`src/components/recepcao/agenda-panel.tsx`, `src/components/recepcao/schedule-config-modal.tsx`)
- On 2026-11-28, as of `clinica-chang@2d63e0f`, the reception agenda workspace was upgraded with three interactive views and streamlined booking workflows:
  - **`Grade do Dia`:** Visual time-slot grid showing booked appointments, status badges, and one-click empty slot booking per professional.
  - **`Semana`:** Weekly schedule matrix summarizing slot utilization and enabling rapid navigation to any day.
  - **`Lista`:** Operational list view with quick actions (check-in, confirmation, cancellation, WhatsApp deep-links).
  - **`Configurar Horários` (`schedule-config-modal.tsx`):** Modal configurator allowing receptionists and admins to manage each professional's weekly recurring hours and slot durations directly from the agenda.
  - **Inline Quick Patient Creation:** Receptionists can register a new patient inline during appointment booking without leaving the agenda modal.

#### Verification Gate Recorded on 2026-11-28 (`clinica-chang@2d63e0f`)
- **Typecheck (`pnpm typecheck` / `tsc --noEmit`):** Passed with 0 errors on 2026-11-28 at `clinica-chang@2d63e0f`.
- **Lint (`pnpm lint` / `eslint .`):** Passed with 0 errors and 0 warnings on 2026-11-28 at `clinica-chang@2d63e0f`.
- **Tests (`pnpm test` / `vitest run`):** Passed with **21 test files** and **131 tests passed (131/131)** in 1.24s on 2026-11-28 at `clinica-chang@2d63e0f` (adding `src/lib/schedules/schedule-service.test.ts` with 8 tests).
- **Production Build (`pnpm build` / `next build`):** Passed cleanly on 2026-11-28 at `clinica-chang@2d63e0f` (29/29 static pages generated, 58 app routes built).

## Related Pages

- [Wiki Index](../index.md)
- [Phase 5 — Clinic Productivity Suite](./phase-5-clinic-productivity.md)
- [Phase 1 — Reception, Agenda, and Real-Time SSE Routing MVP](./phase-1-reception-and-routing.md)
- [Brand Identity and Theme](../decisions/brand-identity-and-theme.md)
