# AGENTS.md — CuraDesk

This repository implements **CuraDesk**, a multi-clinic clinical management and Electronic Health Record (*Prontuário Eletrônico*) platform built in Bahia, Brazil. Clínica Chang is one clinic (tenant) on it, never the platform's name: text that names the platform uses `getPlatformName()` (`PLATFORM_NAME`, default "CuraDesk").

## Mandatory Reading Before Making Changes

1. [CODING_STANDARDS.md](./CODING_STANDARDS.md) — Engineering standards, TypeScript strictness, language conventions, security invariants, and the "No Workarounds" rule.
2. [docs/](./docs/) — Functional specs, Brazilian regulatory requirements (CFM, CFP/CRP, LGPD, e-SUS APS), data model (`06-modelo-de-datos.md`), architecture & API (`07-arquitectura-y-api.md`), and phased roadmap (`08-plan-de-desarrollo-y-roadmap.md`).
3. `wiki/index.md` (when present in the workspace) — Project knowledge base and living notes.

## Non-Negotiable Rules

- **Three-language convention**:
  - Code, DB schema, APIs, tests, and Conventional Commits: **English (`en`)**
  - User Interface, validation messages, and clinical PDFs: **Brazilian Portuguese (`pt-BR`)**
  - Project documentation and ADRs: **Spanish (`es`)**
- **Strict TypeScript**: No `any`, no `@ts-ignore`, no unsafe casts, Zod validation at all boundaries, branded domain types (`Cpf`, `Cns`, IDs).
- **Security & Regulatory Invariants**:
  1. Strict isolation of `psychology_records` (CRP-only, dedicated table/repo/endpoints, RLS).
  2. Immutability of `SIGNED` clinical and psychology records (DB trigger + service guard; append-only addendums only).
  3. Atomic `audit_logs` on clinical reads and writes (append-only).
  4. Zero PII/PHI in application logs (`no-console: "error"`).

## Verification Gate ("Pit of Success")

Before reporting any task complete, run and confirm exit code `0`:

```bash
pnpm verify   # typecheck → format:check → lint → test → build
```

`pnpm verify` prints only a short summary (each phase's exit code, duration and the test counts, plus the first error lines of a failing phase) and stops at the first failing phase with its exit code. The full output of each phase is in `.verify/<phase>.log` of the worktree that ran it (git-ignored), so don't redirect it to a shared scratch path; report test counts from your own `.verify/test.log`. With `CI` set, the whole log of the failing phase is printed.

`pnpm test` needs no setup in any git worktree: the Vitest global setup gives each linked worktree its own disposable database (`clinica_chang_<worktree>_<hash>_test`, created and migrated automatically) on the server configured in the main checkout's `.env`. The migrations run as the schema owner role `clinica_chang_owner` (BYPASSRLS, not a superuser; the setup creates it and switches to it with `SET ROLE`), so the database and every object it holds belong to that role. If a `*_test` database's applied migrations stop being a prefix of `drizzle/meta/_journal.json` (for example after renumbering a migration during a merge), or a superuser rather than `clinica_chang_owner` built it, the setup drops, recreates and migrates it, and prints a line saying why. An explicit `DATABASE_URL_TEST` (environment or the worktree's own `.env`, as in CI) is used as-is. Non-local databases or names not ending in `_test`/`_dev` are always refused. Integration tests read the URL with `inject("testDatabaseUrl")`. One `pnpm test` holds about 25 PostgreSQL connections, so parallel worktrees need the `max_connections=300` that `docker-compose.yml` sets (recreate the container with `docker compose up -d postgres`); the test setup prints a line when the server allows fewer. That database refuses DDL, because its files run in parallel and a schema change deadlocks them: a test that changes the schema goes in a `*.ddl.test.ts` file, which runs alone on its own `*_ddl_test` database (CODING_STANDARDS §5.5).

`pnpm test:e2e` runs the Playwright smoke (reception check-in → doctor call → SOAP → prescription PDF) and has its own CI job. It recreates and seeds a separate `*_e2e_test` database next to the worktree's test database and serves the app on a port derived from the worktree path (override with `E2E_PORT`), so worktrees can run it concurrently. Install the browser once with `pnpm exec playwright install chromium`.

## Branches

Two long-lived branches: `develop` (work) and `production` (deployed). Feature branches start from `develop` and merge back into `develop`; deploying is merging `develop` into `production` (a fast-forward or a merge commit). Nothing is committed on `production` directly. CI runs on pushes and pull requests to both. `develop` is the integration branch wherever a command below asks for one.

Run `pnpm setup:git` once per clone (linked worktrees share its git config). It registers the merge driver that `.gitattributes` assigns to `eslint-rules/ratchets.json`, so merging branches that lowered different lint caps keeps the lower cap for each file instead of conflicting. After such a merge, run `pnpm lint:ratchets` (see CODING_STANDARDS §2.4). It also installs the hooks in `.githooks/` (`core.hooksPath`), which refuse a direct commit on `production`, a merge into it of anything not in `develop`, and a push to it that is not a fast-forward made of `develop` commits or merges of `develop`.

When the integration branch already has a migration with your number, run `pnpm db:rebase-migrations develop` on your branch: it is the standard way to renumber your migrations after the integration's journal (CODING_STANDARDS §6, rule 3).
