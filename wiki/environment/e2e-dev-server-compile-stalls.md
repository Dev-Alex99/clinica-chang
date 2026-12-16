# E2E Dev-Server Compile Stalls (2026-12-16)

## Timeline

### 2026-12-16 — Incident: `ui-responsive.spec.ts:227` (ADMIN+DOCTOR) times out
- The spec failed in the main checkout and in the reliability audit's run (`docs/fiabilidad/auditoria-2026-12-16.md`): on `/recepcao` at 1440 px, `GET /api/v1/encounters` did not answer within the 20 s assertion timeout, with no error in the browser or the server. An earlier run the same day passed in 8.9 min.
- Cause: the E2E served the app with `next dev`, which compiles each route on its first request and holds every request in flight while it compiles. In a green run on an idle machine, the ADMIN+DOCTOR tour's first `/recepcao` compiled in 6.1 s, then `/api/v1/referrals` in 4.3 s, and the already compiled `GET /api/v1/encounters` waited 7.8 s behind them; the same request took 52 ms right after. Under the load of other worktrees' suites a compile takes 10 to 20 s: with 14 busy threads on the 14 cores, `/login` compiled in 17.4 s and `/api/auth/login` in 19.9 s, and the same spec failed already at the login.
- Not a production bug. The server log of the green and the loaded runs shows no stuck connection: every queue stream (`/api/v1/encounters/stream`) ended when its page was left, no request failed, no pool timeout. Production serves a build that never compiles on demand.
- Fix: `pnpm test:e2e` serves a production build (`next build` then `next start`, `e2e/support/web-server.ts`, tested in `web-server.test.ts`). The build goes to `.next-e2e`. The server gets E2E-only `MFA_ENCRYPTION_KEY` and `PSYCHOLOGY_ENCRYPTION_KEY` values, because production refuses to start without them. The seed uses the same keys and still runs in development mode, where it creates the demo accounts.
- Effect: the ADMIN+DOCTOR test took 1.3 min instead of 1.8 min.
- Second race, found under the same load against the build: the consultation workspace showed "Carregando prontuário do atendimento..." as plain text, without `aria-busy`. `showAt` waits for `main [aria-busy='true']` to be gone, so the allergy-strip check scrolled a page that was still shorter than the viewport; the scroll did nothing, and the SOAP form then arrived (trace frames at +0.0 s and +0.6 s). The placeholder is now the shared `LoadingState` skeleton (`role="status"`, `aria-busy`), tested in `clinical-encounter-workspace.test.tsx`. Screen readers now hear the loading too.
- Third race, from the build's speed: the first full run against it failed `product-tour.spec.ts:112` on axe's `document-title`. Next streams a page's metadata after its content, so right after the login's client-side navigation to `/atendimento` the document had no `<title>` for about 0.2 s, and axe ran in that window (the trace shows the title from the next snapshot on). `expectNoSeriousAccessibilityViolations` now waits for a non-empty title first; a page without one still fails. Making metadata blocking (`htmlLimitedBots`) would remove the window in the product too; not done on a deploy day.
- Effect on the run: the full suite took 3.0 min instead of 8.5 min, and the ADMIN+DOCTOR tour 24 s instead of 1.8 min.
- Run `pnpm verify` and `pnpm test:e2e` one after the other in a worktree, not at once: the E2E build clears `.next-e2e/`, whose `types/` the type check of `pnpm verify` reads (`tsconfig.json`), and a `pnpm verify` running during that build failed with "File '.next-e2e/types/…' not found".
- Lost on the way: `next dev` printed one line per request (`GET /x 200 in N ms`); `next start` does not. `E2E_SERVER_LOG` still captures the API handler's error lines.

## Related Pages
- [Intermittent 500s and the E2E Clinic Day](./intermittent-500s-and-clinic-day.md)
- [Main-Checkout E2E and the Tailwind Scan](./main-checkout-e2e-tailwind-scan.md)
- [Agent Worktrees and Test Isolation](./agent-worktrees.md)
- [Wiki Index](../index.md)
