# Phase 5 — TV Device Pairing & Fullscreen Ambient Display (`/painel`)

## Timeline

### 2026-11-28 — TV Code Pairing System & Fullscreen Ambient Waiting Room Display (`clinica-chang@955e3cf`)
On 2026-11-28, as of `clinica-chang@955e3cf`, Clínica Chang shipped a zero-login TV device pairing system and a fullscreen ambient waiting-room display on `/painel` on `main` (19 files changed, 7,387 insertions, 257 deletions).

#### Database Migration `0003_tv_display_devices.sql` (`src/db/schema/enums.ts`, `src/db/schema/workflow.ts`, `drizzle/0003_tv_display_devices.sql`)
- On 2026-11-28, as of `clinica-chang@955e3cf`, Drizzle migration `0003_tv_display_devices.sql` added:
  - Enum `tv_device_status`: `'PENDING'`, `'PAIRED'`, `'REVOKED'`.
  - Table `tv_display_devices` with UUIDv7 `id`, unique `pairing_code` (`varchar(12)`), unique SHA-256 `device_token_hash` (`char(64)`), `label` (default `'TV Sala de Espera'`), `status`, `pairing_expires_at`, `paired_by_user_id` (FK to `users.id`), `paired_at`, `last_seen_at`, `revoked_at`, and `created_at`.
  - Supporting B-tree indexes `idx_tv_display_devices_status_paired` and `idx_tv_display_devices_pairing_expires`.

#### Scoped `cc_tv_device` Cookie Architecture (`src/lib/painel/tv-device-service.ts`, `/api/public/painel/*`, `/api/v1/tv-devices/*`)
- On 2026-11-28, as of `clinica-chang@955e3cf`, TVs no longer require staff credentials or redirect to `/login`; instead, they authenticate via a scoped `HttpOnly` device cookie (`cc_tv_device`, 365-day `Max-Age`) storing a random 32-byte raw token whose SHA-256 hash is persisted in `tv_display_devices.device_token_hash`:
  - **`POST /api/public/painel/pair`:** Issues a `PENDING` device record with a 6-character unambiguous pairing code (`XXX-XXX`, 15-minute TTL) and sets `cc_tv_device`.
  - **`GET /api/public/painel/status`:** Polls pairing status (`PENDING`, `PAIRED`, `REVOKED`, or expired) and updates `last_seen_at` for active displays.
  - **`GET` / `POST /api/v1/tv-devices` & `DELETE /api/v1/tv-devices/[id]`:** Authenticated (`SECRETARY` / `ADMIN`) endpoints with fail-closed audit logging to list paired displays, pair a TV by entering its 6-character code and optional label, and revoke devices immediately.
  - **Scoped Read-Only Access:** Both `GET /api/v1/painel/calls` and `GET /api/v1/encounters/stream` accept either an authenticated staff session or a valid `PAIRED` `cc_tv_device` cookie (while restricting TV devices exclusively to public call-board data).

#### Fullscreen Ambient `/painel` Display (`src/app/painel/page.tsx`, `src/components/painel/tv-panel-client.tsx`, `src/app/globals.css`)
- On 2026-11-28, as of `clinica-chang@955e3cf`, `/painel` renders directly with HTTP `200` (no redirect to `/login`), switching seamlessly between the pairing code screen (when unpaired/revoked) and the fullscreen ambient waiting-room board (when paired or opened by authenticated staff):
  - **Auto-Hiding Control Dock:** Floating bottom dock automatically hides during idle display so the waiting-room screen stays uncluttered, reappearing on pointer movement.
  - **Audio Chime & `pt-BR` Voice Synthesis:** Plays a gentle Web Audio chime followed by `speechSynthesis` (`pt-BR`) announcing the patient's masked display name and room/consultório on each new call, with audio toggle controls.
  - **Fullscreen Toggle (`Tela Cheia (F)`):** One-click and keyboard shortcut (`F`) fullscreen presentation mode optimized for large TV screens.
  - **Real-Time SSE Updates:** Subscribes to `/api/v1/encounters/stream` with automatic reconnection to reflect patient calls immediately.

#### `Vincular TV` Modal (`src/components/layout/tv-pairing-modal.tsx`, `src/components/layout/app-shell.tsx`)
- On 2026-11-28, as of `clinica-chang@955e3cf`, a `Vincular TV` action was added to the application shell for `SECRETARY` and `ADMIN` roles, opening a dedicated modal to enter the TV's `XXX-XXX` pairing code, assign a custom label, inspect paired/active displays with last-seen timestamps, and revoke displays in one click.

#### Verification Gate Recorded on 2026-11-28 (`clinica-chang@955e3cf`)
- **Typecheck (`pnpm typecheck` / `tsc --noEmit`):** Passed with 0 errors on 2026-11-28 at `clinica-chang@955e3cf`.
- **Lint (`pnpm lint` / `eslint .`):** Passed with 0 errors and 0 warnings on 2026-11-28 at `clinica-chang@955e3cf`.
- **Tests (`pnpm test` / `vitest run`):** Passed with **22 test files** and **134 tests passed (134/134)** in 1.20s on 2026-11-28 at `clinica-chang@955e3cf` (adding `src/lib/painel/tv-device-service.test.ts` with 3 tests covering pairing lifecycle, expiration/revocation, and RBAC).
- **Production Build (`pnpm build` / `next build`):** Passed cleanly on 2026-11-28 at `clinica-chang@955e3cf` (62 app routes built).

## Related Pages

- [Wiki Index](../index.md)
- [Phase 5 — Visual Agenda, Schedule Configurator & Pau Brasil Clinic Metadata](./phase-5-visual-agenda-and-pau-brasil.md)
- [Phase 5 — Clinic Productivity Suite](./phase-5-clinic-productivity.md)
- [Phase 1 — Reception, Agenda, and Real-Time SSE Routing MVP](./phase-1-reception-and-routing.md)
