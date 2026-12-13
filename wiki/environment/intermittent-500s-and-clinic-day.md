# Intermittent 500s and the E2E Clinic Day (ticket 10/01, 2026-12-13)

## Timeline

### 2026-12-13 — Incident: three 500s at once in `ui-responsive.spec.ts`
- On 2026-12-13 at 02:27:59 UTC, the 09/02 implementer's E2E run failed in `ui-responsive.spec.ts:227` (ADMIN+DOCTOR). `GET /api/v1/templates?category=PRESCRIPTION`, `…=PRESCRIPTION_ITEM` and `GET /api/v1/clinical-records?patientId=…` answered 500 within 40 ms of each other. The server logged `errorName: "Error"`, `pgCode: null` for all three. A rerun passed.
- PostgreSQL logged nothing between 02:26 and 02:28 UTC: no `FATAL`, no "too many clients", no termination, no restart (container up 34 h). So the database never saw these requests fail.
- Cause, reproduced on 2026-12-13: `pg-pool` measures its `connectionTimeoutMillis` (5 s) with a timer. When the server's event loop is blocked for longer than that, Node runs the expired timers before the socket I/O that would hand over the connection. Every request that was waiting for a connection at that moment fails with `timeout exceeded when trying to connect` (busy pool) or `Connection terminated due to connection timeout` (new connection). Neither error carries a SQLSTATE, so the API handler answers 500. In `next dev` the stall is a route compile (the atendimento workspace compiling while its own API calls wait); under the load of parallel agents it lasts seconds. In production a large PDF render or a GC pause can do the same.
- Proof: a 6 s busy-wait in a script with the server's pool settings fails a pending `pool.query` both ways, with PostgreSQL idle. The same E2E specs with `DATABASE_POOL_MAX=1` passed, so no request holds one connection while waiting for a second one (no pool self-deadlock). A ui-responsive run with an event-loop lag probe, next to a looping `vitest` suite, measured a 1.2 s stall in `next dev`; the 09/02 run happened while several agents' suites were writing (PostgreSQL logged checkpoints 27 s apart), which is when a stall past 5 s becomes likely. Five E2E runs on this machine (two under that load) did not reproduce the 500 itself; the stall test does, every time.
- Seen on the way: in `next dev` the same probe ran 43 times, once per copy of `src/db/index.ts`. Each compiled route holds its own module copy and so its own pool, so `DATABASE_POOL_MAX=4` bounds each copy, not the process. This was not checked for `next start`.
- Fix: `src/db/app-pool.ts` (`createAppPool`, used by `src/db/index.ts`). A connection request that times out is made once more: nothing was sent, so the retry is safe, and after a stall the connection is handed over at once. A pool that stays exhausted still fails, after two timeouts. `src/db/app-pool.test.ts` stalls the event loop for 600 ms against a 200 ms timeout (new connection, busy pool, Drizzle transaction) and fails without the fix.

### 2026-12-13 — Incident: the chart access dialog after midnight
- The full E2E run from 02:50 to 03:00 UTC (23:50–00:00 in Bahia) failed in `ui-responsive.spec.ts:227`. The seed had written Maria Clara's consultation "today" before midnight, and the chart was opened after it, so the server asked for an access reason ("Motivo do acesso ao prontuário").
- Fix: the E2E web server first runs `e2e/wait-for-whole-clinic-day.ts`. If a run started now could cross midnight in America/Bahia within `E2E_RUN_BUDGET_MS` (30 min; a full run took 7.4 min on 2026-12-13), it waits until just after midnight and only then recreates and seeds the database. `playwright.config.ts` adds that wait to the web server's start-up timeout. `e2e/support/clinic-day.test.ts` checks the decision at 23:59, 23:50 and 21:00 Bahia (00:00 UTC).
- Not done: a fixed clock injected into the server. "Today" is computed in many services, in SQL (`now()`) and in the browser, so a fake clock would have to reach all three.

### 2026-12-13 — Environment change
- `E2E_SERVER_LOG=path pnpm test:e2e` appends the E2E server's stdout and stderr to that file (relative paths resolve against the worktree). Without it, stdout is dropped as before. Use it to read the API handler's 500 lines (route, error class, SQLSTATE) after a failing run.

## Reading a 500 with `pgCode: null`
- `errorName: "Error"` with `pgCode: null` is not a PostgreSQL error. Drizzle's `DrizzleQueryError` is also named `Error`, but the handler reads the SQLSTATE through its `cause`, so a server error would show its code.
- If PostgreSQL logged nothing at that time, look for an event-loop stall or a network failure between the server and PostgreSQL first.

## Related Pages
- [Agent Worktrees and Test Isolation](./agent-worktrees.md)
- [Main-Checkout E2E and the Tailwind Scan](./main-checkout-e2e-tailwind-scan.md)
- [Wiki Index](../index.md)
