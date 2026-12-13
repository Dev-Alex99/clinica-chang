# Main-Checkout E2E and the Tailwind Scan (2026-12-12 retro)

## Timeline

### 2026-12-12 — Incident: the full E2E failed only in the main checkout (`develop@abba586`)
- On 2026-12-12, the full `pnpm test:e2e` failed in the main checkout while every agent's E2E run in its own worktree was green. Client navigations (MFA enrollment → home, the clinic picker) never finished. Because the worktree runs were green, the failure was taken for load-induced flakiness for hours.
- Cause: `src/app/globals.css` began with `@import "tailwindcss"`, and Tailwind v4 then scanned the whole checkout for class names and reported every directory it scanned (`.claude/`, `docs/`, `wiki/`, `drizzle/`…) to webpack as a dependency. In the main checkout, `.claude/worktrees/` holds the linked worktrees where parallel agents write builds, logs and sources. Each of their writes rebuilt the stylesheet, several times a second, and Fast Refresh kept refetching the page. A worktree's own checkout has no `.claude/worktrees/` inside it, which is why only the main checkout failed.
- Fix, as of `develop@abba586`: `@import "tailwindcss" source("../");` scans `src/` only. `src/app/globals-css-sources.test.ts` runs the stylesheet through PostCSS and fails if it depends on anything outside `src/` other than Tailwind's own stylesheet.
- Checked the same day: `tsc` (dot-directories are skipped by its wildcards), ESLint (`.claude/**` ignored), Prettier (`.prettierignore`) and Vitest (`src/` include globs) do not read `.claude/worktrees/`.

### 2026-12-12 — Incident: the 06/02 merge conflicted on `ratchets.json`
- On 2026-12-12, merging the 06/02 branch (`f6faeb4`, merge `develop@5741e9b`) reported a conflict in `eslint-rules/ratchets.json`, although `node scripts/merge-ratchets.mjs ours theirs` run by hand afterwards succeeded.
- Cause, reproduced in a scratch clone at `d49d14a`: git runs the driver from the working tree as it is before the merge, that is, ours. `develop`'s copy of `eslint-rules/ratchets-file.mjs` had a strict Zod schema that did not know the `nativeValidation` section added by the Form kit (`58862c4`, on the incoming side). The driver printed `Unrecognized key(s) in object: 'nativeValidation'` and exited 1, so git declared a conflict. By hand, the working tree already held the merged schema, which knew the section. The driver's exit code, `%O` and stdout were not the cause.
- Fix: the driver merges every section by the same rule and validates only the shape (sections of file paths mapped to integers ≥ 1), not the section names; `parseRatchets` in the merged ESLint config stays the strict check. `eslint-rules/merge-ratchets.test.ts` merges a section the driver does not know (failing before the fix). CODING_STANDARDS §2.4 says so. A new ratchet no longer needs a driver change.

### 2026-12-12 — Incident: password in the URL after a pre-hydration submit (ticket 06/10)
- On 2026-12-12, the E2E `login-session-flow.spec.ts:40` in the main checkout, under load, ended on `/login?email=…&password=…`: a login form submitted before React hydrated fell back to the browser's default GET submit and put the credentials in the URL, the history, the proxy logs and the `Referer`. It was found only because the machine was slow at that moment.
- Ticket 06/10 (in progress that night) makes the Form kit always render `method="post"`, adds a lint rule requiring `method="post"` on any form with a password field, migrates the auth and admin credential forms, and adds an E2E that submits the login right after `goto`. It also checks whether the production proxy logs already hold `password=`.

### 2026-12-12 — Environment changes from the retro
- Applied: the merge driver fix above; a line in the implementer brief (`research/implementer-brief.md`, outside the repo) that file-watching and scanning tools are scoped to the paths the app owns, and that a form holding a secret gets a pre-hydration test; two items in `research/ticket-splitting-checklist.md`: run the full E2E in the main checkout before a deploy, and merge first any ticket that changes what a merge itself runs.
- Recommended, not applied: a CI or `pnpm verify` E2E run from a checkout that contains a dummy `.claude/worktrees/` being written to, so watcher leaks fail in CI rather than only on the operator's machine.

## Related Pages
- [Agent Worktrees and Test Isolation](./agent-worktrees.md)
- [UI Navigation and Component System](../decisions/ui-navigation-and-component-system.md)
- [Doctor-First Program](../decisions/doctor-first-program.md)
- [Wiki Index](../index.md)
