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
  - A Playwright smoke run via `pnpm test:e2e`. Each run uses its own `*_e2e_test` database and a port hashed from the worktree path, and the app runs under `next dev`.
  - Lint ratchets `clinica/max-lines-ratchet` (new files ≤600 lines, 41 legacy files frozen) and `clinica/no-api-json-cast` (13 legacy files). Caps live in `eslint-rules/ratchets.json`.
- On 2026-12-10, the chief of staff set the ratchet policy:
  - Implementers extract new code into new modules instead of growing a legacy file.
  - Implementers run `pnpm lint:ratchets` after shrinking a file.
  - Only the chief of staff may run `--rebaseline`.

## Related Pages
- [Doctor-First Program](../decisions/doctor-first-program.md)
- [Wiki Index](../index.md)
