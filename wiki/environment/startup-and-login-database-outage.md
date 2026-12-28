# Server Startup and Login During a Database Outage

## Timeline

### 2026-12-16 — Audit findings 22 & 23 (`docs/fiabilidad/auditoria-2026-12-16.md`)
- Starting the server while PostgreSQL was down rejected `assertRestrictedDatabaseRole()` inside `src/instrumentation.ts` (`ECONNREFUSED`). Next.js answered every subsequent request with its bare English `500 Internal Server Error` and never recovered automatically.
- `POST /api/auth/login` caught database connection errors in its generic `catch` block (`src/app/api/auth/login/route.ts`) and answered `500` `"Erro interno ao autenticar."` instead of the `503` pt-BR outage message used by `apiHandler`.

### 2026-12-28 — Root cause in Next.js 15.5.29 and fix (reliability ticket 08, branched from `develop@7fef621`)
- **Why Next.js wedged permanently:** In production (`next start` and standalone `node server.js`), `NextNodeServer` fires `this.prepare().catch(...)` in its constructor without exiting the process. Both `registerInstrumentationPromise` (`next/dist/server/lib/router-utils/instrumentation-globals.external.js`) and `BaseServer.preparedPromise` (`next/dist/server/base-server.js`) cache a rejected promise forever and never clear it on rejection. Even after PostgreSQL came back up, every request awaited the same rejected promise and answered bare `500` until the Node process was manually restarted.
- **Startup gate & fail-closed recovery (`src/db/runtime-role-gate.ts`, `src/instrumentation-node.ts`, `src/db/app-pool.ts`, `src/db/index.ts`):**
  - If PostgreSQL is reachable at startup with an unrestricted role (superuser or `BYPASSRLS`), or fails with a non-outage configuration error (such as invalid credentials or a missing database), `register()` still rejects immediately.
  - If PostgreSQL is unreachable at startup (`isDatabaseUnavailable`), `verifyRuntimeRoleAtStartup` sets the process-wide gate (`globalThis.__curadeskRuntimeRoleGateState`, shared across Next's separate `instrumentation.js` and route chunks) to `"pending"`, logs a warning, starts a `.unref()` background retry loop with capped exponential backoff (`1 s → 2 s → 4 s → 8 s → 15 s → 30 s`), and resolves so Next.js finishes preparing.
  - Every checkout from `getDbPool()` passes through `getRuntimeRolePoolGate()`. While `"pending"`, the first connection runs a deduplicated `readRuntimeRole(client)` before any application query executes:
    - A restricted role (`clinica_chang_app`, `rlsEnforced: true`) flips the gate to `"verified"`, cancels the retry timer, and serves traffic immediately with zero restart.
    - An unrestricted role flips the gate to `"rejected"`, cancels the retry timer, and refuses every subsequent pool connection (`UnrestrictedDatabaseRoleError`) so no clinic query can ever execute; `/api/health` stays `503` with `database.rlsEnforced: false`.
  - Note on Docker container boot (`docker/entrypoint.sh`): when `SKIP_DB_MIGRATE` is not `"true"`, `docker/migrate.mjs` runs before `node /app/server.js` under `set -e`, so a cold container start with PostgreSQL down still exits quickly for Coolify/Docker to restart. Once `server.js` is running (or with `SKIP_DB_MIGRATE=true`, or local `next start`), it survives startup outages and recovers without restarting.
- **Login outage response (`src/app/api/auth/login/route.ts`, `src/lib/http/database-outage.ts`):**
  - `POST /api/auth/login` checks `isDatabaseUnavailable(error)` and answers HTTP `503` with `Retry-After: 5`, `Cache-Control: no-store`, `code: "SERVICE_UNAVAILABLE"`, and the shared pt-BR `SERVICE_UNAVAILABLE_MESSAGE` (`"O sistema está temporariamente indisponível. Aguarde alguns segundos e tente novamente."`), logged via `logger.warn` without PII.
- **Empirical verification (2026-12-28 against `.next/standalone/server.js` with a live TCP proxy to PostgreSQL):**
  - Booted standalone server with the DB port closed (`ECONNREFUSED`): `GET /login` → `200`; `GET /api/health` → `503` (`status: "unavailable"`, `rlsEnforced: false`); `POST /api/auth/login` → `503` with `Retry-After: 5` and `SERVICE_UNAVAILABLE_MESSAGE`.
  - Opened the TCP proxy to PostgreSQL (`clinica_chang_app`) **without restarting** `server.js`: `GET /api/health` → `200` (`status: "ok"`, `rlsEnforced: true`); `POST /api/auth/login` → `401` (`"Credenciais inválidas."`).
  - Repeated with `clinica_chang_owner` (`BYPASSRLS`) behind the closed-then-opened proxy: after PostgreSQL became reachable, `GET /api/health` stayed `503` (`rlsEnforced: false`), logged `"bypasses Row-Level Security"`, and `POST /api/auth/login` refused access (`500`).

## Related Pages
- [Intermittent 500s and the E2E Clinic Day](./intermittent-500s-and-clinic-day.md)
- [Brazil Healthcare Invariants](../compliance/brazil-healthcare-invariants.md)
- [Wiki Index](../index.md)
