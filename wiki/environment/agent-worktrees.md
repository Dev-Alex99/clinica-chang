# Agent Worktrees and Test Isolation

## Timeline

### 2026-12-10 — Per-worktree test databases (`clinica-chang@ad9f50a`)
- On 2026-12-10, as of `clinica-chang@ad9f50a` (spec 00, ticket 01), `pnpm test` in a linked git worktree creates and migrates its own disposable database, `clinica_chang_<slug>_<hash>_test`. It reads credentials from the main checkout's `.env`. An explicit `DATABASE_URL_TEST` (CI) is used as-is, and the main checkout keeps `clinica_chang_test`. See `src/test/test-database.ts`.
- On 2026-12-10, as of `clinica-chang@ad9f50a`, integration tests receive their URL through `inject("testDatabaseUrl")`. This replaced 24 copies of the URL resolver.
- On 2026-12-10, as of `clinica-chang@ad9f50a`, `pnpm verify` runs typecheck, lint, test and build, and `AGENTS.md` points to it.

### 2026-12-10 — Recurring pitfalls observed
- On 2026-12-10, a harness-created agent worktree started on `main` rather than on the integration branch. Implementers must `git reset --hard <integ>` first.
- On 2026-12-10, fresh worktrees had no `node_modules`, so implementers need `pnpm install --frozen-lockfile`.
- On 2026-12-10, copying `.env.example` into a worktree set `DATABASE_URL_TEST` explicitly and put tests back on the shared database. Worktrees must not get a `.env`.
- On 2026-12-10, nothing cleaned up the per-worktree databases (`clinica_chang_*_test`) left after a worktree was removed. A cleanup script was proposed.

### 2026-12-10 — Spec 00 guardrails landed (`clinica-chang@5cf1893`)
- On 2026-12-10, as of `clinica-chang@5cf1893`, spec 00 was complete on `integ/00-environment` with 301 tests passing in 41 files. It added:
  - Typed audit registries `AUDIT_ACTIONS` and `AUDIT_RESOURCE_TYPES` (`src/lib/audit/`). Historical audit rows are matched through a legacy alias map, never updated.
  - jsdom component tests for `*.test.tsx`, with no database (CODING_STANDARDS §5.3).
  - A Playwright smoke run via `pnpm test:e2e`. Each run uses its own `*_e2e_test` database and a port hashed from the worktree path, and the app is a production build served by `next start` (since 2026-12-16, see [E2E Dev-Server Compile Stalls](./e2e-dev-server-compile-stalls.md)).
  - Lint ratchets `clinica/max-lines-ratchet` (new files ≤600 lines, 41 legacy files frozen) and `clinica/no-api-json-cast` (13 legacy files). Caps live in `eslint-rules/ratchets.json`.
- On 2026-12-10, the chief of staff set the ratchet policy:
  - Implementers extract new code into new modules instead of growing a legacy file.
  - Implementers run `pnpm lint:ratchets` after shrinking a file.
  - Only the chief of staff may run `--rebaseline`.

### 2026-12-10 — Spec 00 review resolved (`clinica-chang@b623da5`)
- On 2026-12-10, a `high`-level code review of spec 00 found 16 issues; 14 were fixed and 1 was declined (source: `.scratch/00-environment/review.md`). As of `clinica-chang@306c10e`:
  - ESLint ignores `.claude/**`, so agent worktrees no longer break lint in the main checkout.
  - The test-DB disposability guard also checks `?host=` overrides, through `pg-connection-string`.
  - A new rule, `clinica/no-ratchet-disable`, rejects disable comments for the ratchet rules and blanket `eslint-disable`; unused disable directives are errors.
  - Node is pinned to 22.23.2 in `.nvmrc`, with `engineStrict` set in `pnpm-workspace.yaml`.
- On 2026-12-10, as of `clinica-chang@306c10e`, CI fails when any cap in `eslint-rules/ratchets.json` is higher than at the merge-base, unless a commit in the range carries the trailer `Ratchet-Rebaseline: approved`. The chief of staff approved the initial baseline in the empty commit `b623da5`.
- On 2026-12-10, worktree isolation prevented an agent from writing to the main checkout (`.scratch/`) in one case. Other agents could tick ticket files.
- On 2026-12-10, conflicts in `eslint-rules/ratchets.json` were resolved by taking the per-file minimum (helper `research/tools/resolve-ratchets.py`) until ticket 00/07 (merge driver) lands.

### 2026-12-10 — Merge driver and self-healing test DBs
- On 2026-12-10, as of `clinica-chang@978ea3a` (ticket 00/07), `eslint-rules/ratchets.json` merges through a git merge driver, `scripts/merge-ratchets.mjs`, assigned in `.gitattributes`. For each file it keeps the lower cap, and it drops any entry missing on either side, so a rebaseline on one branch does not survive a merge. `pnpm setup:git` registers the driver; the chief of staff ran it in the main checkout on 2026-12-10, and linked worktrees share that config. The manual helper `research/tools/resolve-ratchets.py` was superseded by the driver that day.
- On 2026-12-10, as of `clinica-chang@7034b3e` (ticket 00/08), Vitest global setup drops and recreates a per-worktree `*_test` database whose applied migration history is no longer a prefix of the journal (`src/test/migration-history.ts`). A diverged `*_dev` database is refused instead. This replaced the manual `recreateTestDatabase` step that tickets 01/13, 01/14 and 01/06 had needed after renumbering a migration.
- On 2026-12-10, running about 10 agents at once pushed the load average to about 43 on 14 cores, and one E2E run failed with a DB connection timeout. The chief of staff then limited concurrency to about 5 implementers.

### 2026-12-10 — Incident: main checkout switched to `main` by a non-isolated agent
- On 2026-12-10, a non-isolated subagent (a reviewer or spec writer reading code in the main checkout) ran `checkout: moving from integ/01-launch-defects to main`, according to the reflog. The chief of staff's next fast-forward merge then advanced `main` to `a054233` by mistake. It was reset to its original commit `b9551a9` within minutes, and `integ/01-launch-defects` was moved to `a054233`. No work was lost.
- On 2026-12-10, two mitigations were adopted:
  - Merges now go through `research/tools/merge-into.sh <integ> <src>`. It locates the worktree where the integration branch is checked out, asserts the branch, and refuses `main`.
  - Spec-02 integration lives in its own worktree, `.claude/worktrees/integ-02`.
  - Non-isolated agents (reviewers, spec writers) are told to read through `git show`/`git diff <range>` and never run checkout or switch.

### 2026-12-10 — Correction to the main-branch incident entry (supersedes its attribution)
- On 2026-12-10, the retro (`research/2026-12-10-retro.md`, candidate 5) found that no agent switched the main checkout to `main`. The reflog's `checkout: moving from integ/01-launch-defects to main` happened at 16:38:36Z, during the usage-limit pause, when no agent was running; it was probably a manual action. The earlier entry's attribution to a non-isolated agent is superseded. The direct cause of `main` advancing was the chief of staff's unchecked `git merge --ff-only` at 18:12Z. The mitigation that matters is `merge-into.sh`'s branch assertion.
- On 2026-12-10, after the retro, the chief of staff changed the implementer workflow:
  - Implementers no longer merge the moving integration tip at the end of a large context. Merges were 43% of one session's tokens. Implementers now report `git merge-tree` conflicts; the chief of staff merges serially and hands conflicts to a fresh resolver.
  - Implementers run one simple command per call. 117 guard refusals had cost about 20.7M tokens.
  - Implementers read only the spec sections a ticket names.
  - Gate logs are written per worktree. One agent had reported another agent's test counts from a shared log.

### 2026-12-28 — CPU concurrency cap for interactive host usage (supersedes the 5-implementer cap)
- On 2026-12-28, running 4 parallel implementers while Alejandro was using the desktop pushed the 1-minute load average to ~19.5 on 14 cores when multiple agents hit `pnpm verify` (`vitest` + `tsc` + `next build`) simultaneously, and caused transient 5000 ms timeouts on 4 unrelated tests in one worktree (`T-LAB-6` initial run).
- Policy adopted on 2026-12-28:
  - Cap active parallel implementers to **at most 2** while the host is in interactive use.
  - Prefix heavy agent commands (`pnpm verify`, `pnpm test:e2e`, `vitest`, `next build`) with `nice -n 15 ionice -c 3`.
  - Never run `pnpm verify` and `pnpm test:e2e` concurrently in the same worktree (avoids the `.next-e2e/types` race in [e2e-dev-server-compile-stalls.md](./e2e-dev-server-compile-stalls.md)).

### 2026-12-28 — Orphaned test-DB cleanup and `VITEST_MAX_WORKERS` cap
- On 2026-12-28, added `pnpm db:clean-test-dbs` (`scripts/clean-test-dbs.mjs`) to close the 2026-12-10 gap where removed linked worktrees left behind `clinica_chang_<slug>_<hash>_{test,e2e_test,ddl_test}` databases on the local Postgres server:
  - Enforces the same local-host and disposable-database guards as `src/db/disposable-database.ts` (`localhost`, `127.0.0.1`, `::1`, or Unix socket, checking `?host=` overrides through `pg-connection-string`) and never touches `clinica_chang_test`, `clinica_chang_e2e_test`, `clinica_chang_ddl_test`, `*_dev`, or any database owned by a worktree in `git worktree list --porcelain`.
  - Defaults to dry-run; pass `--apply` to drop orphans (terminating idle connections if needed, and refusing databases with active connections unless `--apply --force` is passed).
- On 2026-12-28, added optional `VITEST_MAX_WORKERS` support in `vitest.config.ts` (parsed by `src/test/vitest-workers.ts`). Setting a positive integer (for example `VITEST_MAX_WORKERS=3 nice -n 15 ionice -c 3 pnpm verify`) caps Vitest worker parallelism cleanly while leaving default behavior unchanged when unset; invalid, zero, or negative values fail fast with a clear error.

## Related Pages
- [Main-Checkout E2E and the Tailwind Scan](./main-checkout-e2e-tailwind-scan.md) — 2026-12-12: worktrees under `.claude/worktrees/` rebuilt the main checkout's dev stylesheet; the ratchets merge driver ran ours' schema.
- [Doctor-First Program](../decisions/doctor-first-program.md)
- [Wiki Index](../index.md)
