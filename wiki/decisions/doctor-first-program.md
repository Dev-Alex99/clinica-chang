# Doctor-First Program (post-launch roadmap)

## Timeline

### 2026-12-10 — Platform audit and program kickoff (`clinica-chang@90e226a`)
- On 2026-12-10, a full read-only audit of `clinica-chang@90e226a` (branch `chore/launch-hardening`) found 16 defects, 9 of them hand-verified, plus the doctor-workflow friction points. Source: research note `~/.claude/projects/-home-alejandro-Documents-Development-Personal-clinica-chang/research/2026-12-10-platform-audit.md` (outside the repo, not copied here).
- On 2026-12-10, the audit estimated a typical GP consult at 20–25 clicks plus typing, and found that doctors only see today's checked-in queue (`/atendimento`).
- On 2026-12-10, Alejandro asked to execute the whole plan ("proceder con todo el plan"). The program reorders [docs/10](../../docs/10-analisis-medx-y-hoja-de-ruta-competitiva.md), which put WhatsApp and online booking first: doctor ergonomics now comes before patient-facing automation.

### 2026-12-10 — Decisions taken by Alejandro
- **Tracker:** specs and tickets live as local markdown under `.scratch/<feature>/issues/`. Nothing is published to GitHub Issues.
- **Base branch:** work starts from `chore/launch-hardening`, which is not merged into `main`. The program branch is `program/doctor-first`. Each spec gets an integration branch `integ/<nn>-<slug>` cut from the program tip and merged back when the spec is done.
- **Multi-clinic SaaS:** yes. Tenancy (`clinic_id` plus RLS on every table) is built as a prefactor *before* the new clinical tables, so those tables are born tenant-scoped.
- **Clinical AI:** use the Anthropic Claude API under a DPA, with explicit patient consent and a per-clinic and per-professional off switch. Psychology data is always excluded.

### 2026-12-10 — Program order
| # | Spec | Why it sits here |
|---|---|---|
| 00 | Environment / pit of success: per-worktree test DBs, component-test harness, typed audit actions, E2E smoke | Parallel implementers need isolated test databases. UI work needs component tests. |
| 01 | Launch defects (audit section A) | Clinical-safety and legal fixes come before real patients. |
| 02 | Multi-tenant foundation (expand–contract) | New tables must be born with `clinic_id`. |
| 03 | Doctor-first workspace: home and inbox, patient summary, copy-forward, Rx 2.0 with Portaria 344, SOAP snippets, triage, one-click close | Biggest daily time saving. |
| 04 | Structured clinical data: observations and trends, data-driven specialty forms, allergology and USG upgrades, full CID-10 | Foundation for trends, Pediatria and Gineco. |
| 05 | Trust and outreach: ICP-Brasil, QR and `/verificar`, job runner, WhatsApp automation, patient portal, PWA | Needs provider accounts from Alejandro. |
| 06 | Clinical AI: transcription to SOAP draft, pre-visit summary, lab PDF extraction | Depends on 04 (observations) and the DPA. |
| ∞ | Ops: error tracking, off-site backup restore drill, MFA | Runs alongside the specs; MFA rides with 02 or 03. |

### 2026-12-10 — Spec breakdowns approved and follow-up decisions
- On 2026-12-10, Alejandro approved the spec 01 breakdown (launch defects, 14 tickets) and the spec 02 breakdown (multi-tenant, 12 tickets) without changes. Both live in `.scratch/01-launch-defects/` and `.scratch/02-multi-tenant/`.
- On 2026-12-10, Alejandro chose conservative Portaria 344 rules, to be validated later with Dra. Adalfa:
  - Issuance is blocked for any drug whose classification is uncertain (tramadol, codeine+paracetamol, zolpidem).
  - A Receita de Controle Especial carries only C1/C5 items.
  - Quantities are printed in words.
  - The 60-day treatment cap blocks issuance.
  - Each of these rules is marked "pendiente de validación clínica".
- On 2026-12-10, Alejandro placed MFA (mandatory TOTP for ADMIN and PSYCHOLOGIST) in spec 01, as ticket 15, so it lands before real patients.
- On 2026-12-10, Alejandro decided that in multi-clinic mode the platform gets a new name in place of "Clínica Chang". The name was not yet given.
- On 2026-12-10, spec 02 settled these tenancy choices:
  - The clinic is resolved by membership, not by subdomain, which departs from docs/10.
  - There is one `professionals` row per clinic.
  - A RESTRICTIVE `clinic_id` policy is added on every table and composes with the psychology owner policy.
  - `TenantScope` becomes the only exported database handle.
  - CPF, CNS and CRM become unique per clinic, with no shared patient identity.
  - Rollout is expand–contract, with a metadata-only constant default for clinic #1.

### 2026-12-10 — Spec 01 implemented; spec 03 drafted and decided
- On 2026-12-10, all 21 tickets of spec 01 were merged into `integ/01-launch-defects`, as of `clinica-chang@c87fa53`, with 617 tests passing. They were 14 planned tickets plus MFA (15) and 6 follow-ups found while merging (16–21). The code review was pending at that point.
- On 2026-12-10, ticket 01/04 encoded the following conservative Portaria 344 classifications, pending Dra. Adalfa's validation (see `docs/02` §3.1.1):
  - Tramadol and codeine are blocked as A2 (Notificação A), and zolpidem as B1.
  - The 60-day cap also applies to pregabalina and gabapentina.
  - "Uso contínuo" is rejected on a Receita de Controle Especial.
  - Topical isotretinoína is blocked.
- On 2026-12-10, spec 03 (doctor-first workspace) was drafted with 18 tickets in `.scratch/03-doctor-first/`. Alejandro decided:
  - Triage is done by reception or the doctor, with no nursing role.
  - Copy-forward from a colleague's visit is allowed, marked as copied until reviewed.
  - Short treatments enter "Medicações em uso" with an end date.
  - "Assinar, finalizar e chamar próximo" calls the next patient immediately.
- On 2026-12-10, the chief of staff set these defaults for spec 03:
  - Chart access outside an encounter needs a reason that is valid until end of day and is always required.
  - Shared templates are edited by their author and by ADMIN.
  - Triage thresholds are conservative and pending clinical validation.

### 2026-12-10 — Spec 02 completed and reviewed (`clinica-chang@83f39f3`)
- On 2026-12-10, the last three spec 02 tickets were merged into `integ/02-multi-tenant`: 13 (migration owner role and `PlatformTx`), 16 (runtime role guard) and 17 (invitation admin and the operator-only MFA reset for shared accounts).
- A `code-review high` found 4 important and 4 nit findings, all confirmed, and one implementer fixed all of them. As of `clinica-chang@83f39f3`, `pnpm verify` passed (1082 tests) and so did `pnpm test:e2e`.
- Environment changes that came out of the review, as of `clinica-chang@83f39f3`:
  - The audit API is split by handle. `recordAuditEvent` accepts only a `TenantTx`, and `recordPlatformAuditEvent` accepts only a `PlatformTx` and `PLATFORM_AUDIT_ACTIONS`. A clinic event written with a NULL `clinic_id` is now a type error.
  - Lint rule `clinica/no-hardcoded-clinic-name` was added. The platform name comes from `PLATFORM_NAME` (`src/lib/env.ts`), whose placeholder default is "Clínica Chang" until Alejandro picks the name.
  - `joinClinic` is the only way an operator adds an account to a clinic. Linking an existing account always resets its credentials and MFA.
- Recurring pitfall seen in 02/17 and the review: any query run through the owner/platform handle bypasses RLS, so it must filter by clinic explicitly. Candidate lint rule: tenant tables touched through a `PlatformTx` must carry a `clinic_id` predicate.
- Recurring pitfall: `professional_schedules.valid_from` defaults to the UTC `CURRENT_DATE`, while the service uses Bahia's date. This caused nightly test failures, and only the fixture was patched. A possible product defect is logged in `.scratch/backlog/02-multi-tenant-notes.md`.
- Deploy precondition: run `docker/postgres/adopt-owner-role.sql` before migrations 0021–0036 on the existing production database (see docs/09).

### 2026-12-11 — Spec 03 acceptance gate (ticket 18, on `integ/03-doctor-first@36c0d5f`)
- With every other spec 03 ticket merged, the typical consult measured **11** doctor actions. The extra one was ticket 07's "Usar no prontuário" click, which brings the reception triage into O.
- Fix: the product now needs fewer actions; the counter and the scenario were not changed. When the draft has no vital signs, the workspace copies the triage into O on its own, with `vital_signs.triageId`. The values stay editable, and the card says *"Sinais vitais preenchidos com a triagem. Revise e edite se necessário."* "Usar no prontuário" remains only to overwrite values the doctor already typed.
- Result: `e2e/typical-consult.spec.ts` asserts ≤ 10 actions and ≤ 8 clicks, and measured **10 actions, 5 of them clicks**: Chamar, Iniciar Atendimento, Abrir Prontuário Clínico, `Tab` (snippet `.exn`), `Enter` (CID), Documentos tab, `Enter` (favorite), `Ctrl+Enter` (Emitir), "Assinar, finalizar e chamar próximo", `Enter` (Confirmar). Earlier counts were 20–25 in the audit and 14 at ticket 01.
- A keyboard-only scenario runs the same consult with no click after login, in 18 key presses. To make that possible:
  - On the home, calling a patient focuses "Iniciar Atendimento", and starting focuses "Abrir Prontuário Clínico".
  - A bug was fixed: the prescription builder's `Ctrl+Enter` also caught `Ctrl+Shift+Enter`. It issued the prescription again and swallowed the close shortcut.
- axe (`@axe-core/playwright`, a new dev dependency) reports no `serious` or `critical` violation on the six screens. Fixes needed to get there:
  - Two accessible names that did not contain their button's visible text ("Faltou", "Resolver").
  - Three low-contrast secondary texts.
- Lint ratchets: the clinical workspace, the doctor queue and the psychology workspace are no longer in `ratchets.json` (all under 600 lines). The documents panel's cap went from 2359 to 1736.
- **Coordination with spec 04 (D2):** spec 04's first observations ticket must extend `vital_sign_measurements` instead of creating a parallel table. The planned changes are metadata only: `code` becomes an FK to a code catalog, and `value_text`, reference range and `exam_order_id` are added, optionally with a rename to `observations`.

### 2026-12-11 — Spec 03 review nits: rules pending clinical validation
- The following prescription rules are pending clinical validation with Dra. Adalfa, like the Portaria 344 rules above:
  - **Linezolid:** the critical ISRS interaction rule (`ssri-tramadol` in `src/lib/clinical/prescription-safety.ts`) also lists linezolida, a reversible MAOI, so an ISRS with linezolid needs a justified override (serotonin syndrome risk).
  - **"Se necessário" items:** an item prescribed only if needed has no end date, so it is no longer added to "Medicações em uso" (review N11). Before, it stayed "em uso" forever and kept raising duplicate-therapy warnings, and it made a dated treatment of the same drug open-ended.
  - **Substances per RCE:** grouping puts every C1/C5 item of one issuance on a single Receita de Controle Especial. Whether Portaria 344 limits the substances per RCE is still to be confirmed (review N11).
- Deploy requirement from review N9: see the [Spec 03 Deploy Checklist](./spec-03-deploy-checklist.md).

### 2026-12-11 — Spec 03 completed and reviewed (`clinica-chang@423252e`)
- On 2026-12-11, all 20 spec 03 tickets were merged into `integ/03-doctor-first`. That is the 18 planned tickets plus two added by the chief of staff: 19 (test deadlocks and the seed split) and 20 (chart access by construction).
- As of `clinica-chang@4ead92a`, the typical consult took 10 doctor actions (5 clicks), down from the 20–25 the audit estimated and the 14 measured by ticket 01. The E2E asserts ≤ 10 actions and ≤ 8 clicks.
- A `code-review high` found 10 important, 1 pre_existing and 14 nit findings (`research/2026-12-11-spec03-review.md`, outside the repo). Two fixers resolved them. As of `clinica-chang@423252e`, `pnpm verify` passed (1494 tests) and so did `pnpm test:e2e` (5/5).
- Environment changes introduced during spec 03, as of `clinica-chang@423252e`:
  - The shared test database refuses DDL through an event trigger. DDL tests run in a serial `*.ddl.test.ts` lane on their own database (CODING_STANDARDS §5.5).
  - The `PatientChart` branded type is built only in `chart-access.ts`, and `src/test/chart-access/route-guards.ts` classifies every `api/v1` route. `assertChartAccess` is no longer exported.
  - One documented row-lock order lives in `src/db/row-locks.ts`.
  - Document issuance takes a server-side idempotency key (migration 0046).
- Pending clinical validation by Dra. Adalfa:
  - linezolid added to the SSRI serotonin-syndrome CRITICAL rule (ticket 14);
  - "se necessário" items are excluded from medications in use;
  - whether a Receita de Controle Especial has a substance cap.
- Open follow-up: pass `PatientChart` into the remaining 16 repository call sites (review finding N6).
- Retro of 2026-12-11 (`research/2026-12-11-retro.md`):
  - The implementer brief now requires a concurrency test on every write path, and forbids joining lines to fit a cap.
  - Planned after spec 03: a `no-unlocked-check-then-insert` lint rule, a concurrency test helper and a shared `apiHandler`.
  - Planned at the boundary between specs 03 and 04: Prettier plus a format check.

### 2026-12-11 — Environment ticket env/01 (`clinica-chang@ce905aa`)
- On 2026-12-11, the chief of staff ran an environment ticket between spec 03 and spec 04, taken from the 2026-12-11 retro and review finding N6 of spec 03. As of `clinica-chang@ce905aa`:
  - `clinica/no-unlocked-check-then-insert` flags a read followed by an insert in the same transaction with no lock, `version` check or `ON CONFLICT`. Its known limits are documented in CODING_STANDARDS §4.2.
  - `raceBehindLock` (`src/test/concurrency.ts`) makes race tests deterministic (CODING_STANDARDS §5.1.1).
  - All 81 `api/v1` routes use `apiHandler` (`@/lib/http/api-handler`), enforced by `clinica/api-route-uses-handler`. A 23505 maps by constraint name (`unique-constraint-conflicts.ts`) to its own 409. Serialization, deadlock and lock errors map to 409 `CONCURRENT_UPDATE`.
  - Every chart check keeps its `PatientChart`.
- A `code-review medium` found 1 important, 3 medium, 5 low and 5 nit findings, all fixed except one that needed no change. `pnpm verify` passed (1564 tests) and so did `pnpm test:e2e`.
- Open follow-up: the advisory-lock key in `booking-guards.ts:124` is just the professional id, with no namespace. That predates env/01.

### 2026-12-11 — Platform name CuraDesk and the `develop`/`production` branch model (env/02, `clinica-chang@97040ba`)
- On 2026-12-11, Alejandro decided that the multi-clinic platform is named **CuraDesk**. Clínica Chang is one clinic (tenant) on it, never the platform's name. As of `clinica-chang@97040ba`, `PLATFORM_NAME` defaults to "CuraDesk" and text that names the platform uses `getPlatformName()`. The repo, npm package and tables keep their names.
- On 2026-12-11, Alejandro replaced the program/integration branches with two long-lived branches: work happens on `develop`, and deploying is merging `develop` into `production`, which replaces `main`. Feature branches start from `develop` and merge back into it. As of `clinica-chang@97040ba`, CI runs on pushes and pull requests to both, and the hooks that `pnpm setup:git` installs refuse a direct commit on `production`, a merge into it of anything not in `develop`, and a push to it that is not a fast-forward of `develop` commits or merges of `develop`. This supersedes the `program/doctor-first` and `integ/<nn>-<slug>` branches of the 2026-12-10 decisions.

### 2026-12-11 — Spec 04 decisions (`clinica-chang@97040ba`)
- On 2026-12-11, Alejandro approved all ten recommendations of the spec 04 open decisions (OD1–OD10, structured clinical data) as written, with two refinements. The spec was studied on `develop` at `clinica-chang@df3e4b9` and re-checked at `clinica-chang@97040ba`. Spec and tickets live in `.scratch/04-structured-data/` (local, gitignored).
  - **OD1:** basic Pediatria and Ginecologia/Obstetrícia forms, Pediatria first. Full pré-natal is out.
  - **OD2:** the full DATASUS CID-10 (categories and subcategories); relying on the DATASUS/WHO attribution is acceptable for CuraDesk. CIAP-2 unchanged; its commercial licence is still unconfirmed.
  - **OD3:** an in-house observation code catalogue with readable keys and a LOINC column where one exists.
  - **OD4:** forms are versioned definitions in the repo. There is no form builder in `/admin`.
  - **OD5:** stable history (birth, gyneco-obstetric) is stored as `HISTORY` observations, prefilled in each consult; signing writes only what changed.
  - **OD6:** "Evolução" charts every numeric code with a sparkline, reference band and table, in an in-house SVG component with no chart library. The only overlay is systolic/diastolic BP.
  - **OD7:** WHO growth curves with percentile, Z-score and corrected age. The WHO permission is to be verified or requested before CuraDesk is sold.
  - **OD8 (refined):** prick test 2.0, longitudinal immunotherapy and the anaphylaxis action plan. The doctor gives the injections, so there is no nursing role and the immunotherapy flow is doctor-only. This confirms the 2026-12-10 "no nursing role" decision of spec 03. The 30-minute observation timer follows the doctor outside the patient's workspace (professional home and queue).
  - **OD9 (refined):** the clinic does no ultrasound yet, but the platform must support every exam type. USG exam types are pure data (regions, measurements, declarative formulas, registered calculators, classifications), the engine is generic, and adding a type needs no code beyond its definition. A broad starter catalogue ships: abdominal, renal and urinary tract, pelvic and transvaginal, prostate, scrotal, soft tissue, cervical, thyroid with TI-RADS, breast with BI-RADS, adnexa with O-RADS, obstetric 1st and 2nd/3rd trimester, morphological, and venous, arterial and carotid Doppler. The engine comes before catalogue breadth. Chosen images go into the report PDF.
  - **OD10:** lab values are entered manually now, by the doctor only, from about 40 analytes. The secretary does not type values.
- On 2026-12-11, the chief of staff split spec 04 into 20 local tickets. The observations migration (D2) is ticket 01. Planned dependency waves:
  1. 01 observations, 02 full CID-10, 03 WHO calculators and 04 obstetric calculators, all in parallel.
  2. 05 (versioned payload and observation projection, a prefactor) and 06 ("Evolução").
  3. 07 form engine with Clínica Geral v2, 08 lab results, 11 prick 2.0, 12 immunotherapy and 14 USG report engine.
  4. 09 Pediatria, 10 Gineco, 13 anaphylaxis plan, the USG catalogue tickets 15–18, and 19 report images.
  5. 20 is the acceptance gate.
- Tickets 03, 04, 08, 09, 10, 11, 12, 13, 14, 15, 16, 17 and 18 carry clinical rules marked "pending clinical validation (Dra. Adalfa)": growth curves and corrected age, obstetric formulas, analyte reference ranges, developmental milestones, screening intervals, the prick threshold, immunotherapy schedules and observation time, the anaphylaxis plan content, and the USG phrases, ranges and classification criteria.

### 2026-12-11 — Spec 04 acceptance gate (ticket 20, on `integ/04-structured-data@7f921d8`)
- With tickets 01–19 and 14b merged, the gate measured the spec 04 success metrics:
  - **Typical consult (spec 03):** `e2e/typical-consult.spec.ts`, unchanged, still measures **10 actions, 5 of them clicks** (ceiling ≤ 10 and ≤ 8). The keyboard-only consult still takes 18 key presses and no click.
  - **Blood count from the inbox:** the new `e2e/structured-data.spec.ts` records a 5-analyte hemograma in **6 actions** (ceiling ≤ 8): "Valores" on the received result, four `Tab`s, `Enter`. In the consult that follows, "Evolução" shows the hemoglobin as "Baixo".
  - **CID-10:** 14,233 DATASUS codes, more than 14,000 active (`cid-ciap-catalog-file.test.ts`), up from 481.
  - **USG exam types:** 21 shipped definitions (19 exam types; abdomen and obstetric keep their v1), up from 3 in code (`exam-catalog.test.ts` asserts ≥ 20).
  - **MEDICAL forms:** 5 (Clínica Geral, Alergologia, Ultrassonografia, Pediatria, Gineco), the last three on data definitions (Clínica Geral v2 too).
- The product changed so the metric could be met, not the counter:
  - Ticket 08 had put the result table only in the "Exames" tab of a consult. The inbox now has "Valores" on each received result: it records the `EXAM_RESULT_REVIEW` access like "Abrir" and opens the same table under the item.
  - The table now opens with the focus on the first value.
- axe (`serious`/`critical`) is clean on the result table, "Evolução" (list, chart and table), the Pediatria and Gineco forms, the prick test 2.0, the immunotherapy course with a dose under observation, the home with "Imunoterapia em observação", and the USG report with TI-RADS. Fixes needed to get there:
  - Low-contrast secondary text in the result table and the USG report (`/60` to `/80`).
  - The TI-RADS radio and checkbox options failed the WCAG 2.2 target size; they are now 24 px rows.
  - The "Alt+C" hint on a disabled "Chamar Próximo" failed contrast; it now shows only when the button works.
- The dev seed (`seed-demo-specialties.ts`) adds Pediatria and Ginecologia e Obstetrícia, and gives Dra. Mariana Alergologia, Pediatria and Gineco, so the E2E can open those forms. Production gets these specialties only through Configurações.
- Lint ratchets: every spec 04 cap is equal or lower than on `develop` before the spec. `specialty-forms.tsx` and `clinical-service.ts` left `ratchets.json`.
- [Spec 04 Deploy Checklist](./spec-04-deploy-checklist.md) now has an entry for every migration from `0049` to `0058`.
- **Rules pending clinical validation (Dra. Adalfa), spec 04.** None blocks the release; each is marked in its module:
  - default reference ranges of the 43 lab analytes (adults only, by sex where they differ) and the new plausible ranges;
  - WHO growth curves, Z-score, percentile and corrected age (IG < 37 weeks, up to 730 days); the Pediatria developmental milestones;
  - Gineco screening intervals;
  - obstetric formulas: Naegele, Robinson (CRL), Hadlock (GA and fetal weight); the ellipsoid factor;
  - the prick threshold (wheal ≥ 3 mm over the negative control), the default panels and the antihistamine suspension warning;
  - the immunotherapy schedules and intervals, the 30-minute observation and the reaction grading;
  - the content of the Plano de Ação de Anafilaxia;
  - per USG exam type: the normal phrases, measurement ranges and classification criteria (TI-RADS points and thresholds, BI-RADS and O-RADS categories and recommendations in pt-BR, carotid stenosis by SRU 2003).
- **Coordination with spec 06 (`AI_EXTRACTION`):** PDF extraction will write to `observations` with `source = AI_EXTRACTION`, pending review until the doctor accepts it; spec 06 decides the shape of that state. The note goes to `.scratch/backlog/`.

### 2026-12-11 — Spec 04 completed, reviewed and merged into `develop` (`clinica-chang@0c1ab0a`)
- On 2026-12-11, all 21 spec 04 tickets (01–20 plus 14b, USG engine gaps found by the catalogue tickets) were merged into `integ/04-structured-data`, then reviewed. Source: research note `~/.claude/projects/-home-alejandro-Documents-Development-Personal-clinica-chang/research/2026-12-11-spec04-review.md` (outside the repo). The review found no broken security invariant, 13 important findings, 1 pre-existing one and 33 nits.
- All 13 important findings and the pre-existing one (full chart export omitted specialty forms) were fixed with a failing-first test each, in four parallel groups plus one resolver. 31 nits were fixed; N23 (screening 1-then-3-year rule) is only spelled out in the reminder text, and N6 (CID-10 sync reactivating codes) was left by design: the DATASUS file is the source of truth.
- As of `clinica-chang@0c1ab0a`, `pnpm verify` passed with 2598 tests, `pnpm test:e2e` 7/7, and `pnpm db:generate` reported no drift. Migrations on the branch run through `0062`; the [Spec 04 Deploy Checklist](./spec-04-deploy-checklist.md) lists pre-deploy queries for `0061` and `0062`.
- Decisions taken by agents during the fixes, open to Alejandro's review: a history value the doctor deliberately edited wins over a newer stored value at signing (no 409); a removed report image is marked removed, not deleted; CID-10 synonyms live in a `synonyms` column folded into the generated `search_text`, with U07.1 and A92.5 added as cited local codes.
- Process lessons from this spec (parallel tickets colliding on migration numbers, an enumerating CHECK, and semantic merge damage) are in research note `2026-12-11-retro-spec04-merges.md` and become ticket env/03.

### 2026-12-11 — First production deploy of `develop` (`clinica-chang@d4f5009`)
- On 2026-12-11, Alejandro said the production instance held only test data and could be torn down. The chief of staff took a `pg_dump` of the old database (running `b9551a9`) to the operator's machine, switched the Coolify application to the `production` branch, set the new secrets through the Coolify API (never printed), deleted only CuraDesk's data and attachment volumes, and deployed a fresh instance.
- The first attempt failed: Coolify's docker-compose build pack does not populate bind-mount sources, so `./docker/postgres/init.prod.sql` arrived as an empty directory and the owner and app roles were never created. As of `clinica-chang@d4f5009`, the `db` service is built from `docker/postgres/Dockerfile` with the init script inside the image, and `scripts/coolify-compose.test.ts` fails on any relative bind mount in `docker-compose.coolify.yml`.
- The second attempt, as of `clinica-chang@d4f5009`, applied all 65 migrations, the bootstrap loaded 14,235 CID-10 codes, 151 CIAP-2 codes, 151 observation codes and 6 form keys, and created the initial administrator. `/api/health` reported `rlsEnforced: true`, and the login page titled "Entrar — CuraDesk" answered 200 on the clinic's domain. The daily local backup ran; no off-site copy is configured (`BACKUP_REMOTE` unset).
- The same server hosts another of Alejandro's applications; the deploy touched only CuraDesk's containers and volumes.

### 2026-12-11 — CuraDesk domain, brand and admin e-mail (`clinica-chang@35cfa7e`)
- On 2026-12-11, Alejandro decided the platform lives at `https://app.curadesk.com.br`; `curadesk.com.br` is reserved for a future sales landing page. As of `clinica-chang@35cfa7e`, `CANONICAL_HOST=app.curadesk.com.br` makes `curadesk.com.br`, `www.curadesk.com.br` and `clinicachang.cloud` answer 308 to the app (env/06); `/api/health` is exempt.
- On 2026-12-11, Alejandro chose brand direction "B · Acolhida" (jade with lavender, Sora with IBM Plex Sans) from three proposals; as of `clinica-chang@35cfa7e` it is the platform theme and the login asks for an e-mail (brand/01). See [Brand Identity and Theme](./brand-identity-and-theme.md).
- On 2026-12-11, as of `clinica-chang@ed5d9d9`, `clinic-admin update-account --new-email` exists (env/05); it was used to move the production administrator to the e-mail Alejandro asked for.
- Gotcha: a Coolify deploy that is already running when the domain list changes builds with a partial list. Redeploy after changing domains.

### 2026-12-11 — "Lembrar este dispositivo por 30 dias" (auth/01, migration `0065`)
- On 2026-12-11, Alejandro decided that asking for the TOTP code at every login is too heavy. The MFA step of the login now has an unchecked box "Lembrar este dispositivo por 30 dias"; with it and a valid code (TOTP or recovery code), that browser gets the `HttpOnly` cookie `__Host-cc_mfa_device` (`cc_mfa_device` over plain-HTTP development) and the next 30 days of logins ask only for the password. The expiry is absolute: using the device does not extend it.
- `user_remembered_devices` stores only the SHA-256 of the token, the account, a label read from the user agent ("Chrome no Windows"), `created_at`, `last_used_at` and `expires_at`; never the IP. A trigger on `users` deletes an account's devices when its password, e-mail or MFA secret changes or when it is deactivated, so every path (self-service, ADMIN panel, `clinic-admin reset-mfa`, `update-account`) is covered without each one remembering to do it. Reactivating the account does not bring them back. The insert locks the account row and re-checks it, so a password change racing the login leaves no device behind.
- The "Verificação em duas etapas" dialog lists the devices with "Esquecer" per row and "Esquecer todos os dispositivos". Audit (platform events, ids only): `MFA_DEVICE_REMEMBERED`, `MFA_REMEMBERED_DEVICE_USED`, `MFA_REMEMBERED_DEVICE_FORGOTTEN`. Details in [docs/09](../../docs/09-despliegue-coolify-hostinger.md), section 3.
- Gotcha found by the E2E: the client session store kept "session expired" across a logout and a login in the same tab (no page reload), so a 401 from a request that outlived the logout opened "Sua sessão expirou" right after the next login. The login form now starts a new session period on success.

### 2026-12-12 — QA tickets 06 and onboarding tickets 07 (`develop@761c79f`)
- On 2026-12-12, the QA spec 06 (tickets 06/01–06/09) and the onboarding spec 07 (07/01–07/03) were implemented by parallel agents in worktrees and merged into `develop` through `develop@761c79f`. Form, date, dialog and tour decisions are recorded in [UI Navigation and Component System](./ui-navigation-and-component-system.md).
- **"Meus pacientes"** (`develop@05c3ded`, 07/01): Alejandro decided on 2026-12-12 that the clinician's "Pacientes" entry, which had opened the same search as "Buscar paciente", becomes the page `/pacientes`. It lists the patients that professional attended, latest first, with age, last visit and the **professional's own last diagnosis** (CID-10, else CIAP-2), plus a **severe-allergy flag** for doctors. It has a 7/30/90-day period, a name search (accent-insensitive as of `6a18e06`) and paging. `GET /api/v1/my-patients` reads a doctor's own clinical records, and a psychologist's own sessions only through the isolated psychology repository, never medical data. Each listing is audited as `PATIENTS_LISTED` with counts only. `Ctrl+K` search stays in the header.
- **CPF prefix search** (`develop@189feb3`, 06/06, migration `0066`): Alejandro decided on 2026-12-12 that a partial CPF of 6 or more digits searches by prefix; with fewer digits the empty state says "Digite pelo menos 6 dígitos do CPF". Name search ignores accents and case (`unaccent`, trigram indexes on the folded names).
- **Login** (`develop@b27bb8e`, 06/09): a pending second factor is a 200 `{ step: "MFA" }` step (401 only for wrong credentials), and a page without a session redirects to `/login?next=<path>`, accepting only same-origin internal paths.
- **Templates explained** (`develop@22d4df8`, 07/02); **product tour** per account and clinic (`develop@9fb246d`, 07/03, migration `0067`).
- On 2026-12-12 around 23:07 UTC, production was deployed at `develop@e47ab6f` (migrations through `0066`). The dialog focus policy (`d5b4aab`), the Tailwind scan fix (`abba586`) and the product tour (`9fb246d`, `0067`, "Deploy: none") were merged after that deploy.
- On 2026-12-13 around 00:23 UTC, production was deployed at `develop@b4b4111` (migrations through `0067`): dialog focus policy, product tour (and its focus fix `6a686b4`), Tailwind scan fix, ratchets driver fix, qa 06/10 (forms always POST; login fields disabled until hydration; production logs had 0 `password=` hits, Traefik access logs are off) and 06/11. `b049016` (06/10) had been committed from a stale base on top of `e058f0f` and silently reverted `70d0776`, `c8c6591` and `85fbfc1`; `b4b4111` restored them (e058f0f + the intended diffs). Guards added the same night: implementer-brief rule 7c (update only with `git merge`) and the coordinator script `research/tools/check-branch-reverts.sh`, which flags files a branch puts back to an older integ version.
- Later on 2026-12-13 (UTC) production was deployed three more times: `develop@1155a16` (~01:48, qa 08/01–08/04, 06/12), `develop@9fddc24` (~02:05, qa 08/05) and `develop@a982b0b` (~03:09, polish 09/01–09/03 and migration `0068`). The restore drill of 2026-12-12 (`wiki/environment/restore-drill-2026-12-12.md`) found that no backup taken before `0068` restored with a plain `pg_restore`. The same night a full E2E run that straddled midnight in America/Bahia failed on same-day chart access; ticket `.scratch/10-pilot-readiness/issues/01-intermittent-500s.md` covers that and the intermittent 500s.
- Still on 2026-12-13 (UTC) production was deployed at `develop@2407429` (~04:10, qa 10/01: app pool retries a timed-out connection request once; e2e waits out midnight in America/Bahia), `develop@871f19f` (~04:36, 10/03: backup sidecar writes `status.json` to the volume `clinica_chang_backup_status`, mounted read-only in the app; `/api/health` reports `backup.status`, and Administração warns when the last good copy is older than 26 h, failed, or there is no off-site copy) and `develop@c2105cf` (~05:08, 09/04: the audit console groups consecutive repeats with no event hidden, adds filters and pt-BR labels; `audit_logs` is unchanged). Waiting on Alejandro as of then: store `PSYCHOLOGY_ENCRYPTION_KEY` off the VPS, an R2/S3 bucket plus `BACKUP_PASSPHRASE`, an external monitor polling `/api/health`, and whether the psychologist's list and session header show the civil name (CFP).
- Found during the evening of 2026-12-12 and closed in `develop@b4b4111` (2026-12-13): ticket 06/10, a login form submitted before hydration made a native GET with the password in the URL (see the [Tailwind scan incident](../environment/main-checkout-e2e-tailwind-scan.md) page, which also records the retro). Follow-ups in `.scratch/06-qa/followups.md`.

### 2026-12-16 to 2026-12-17 — Clinical/reliability audits, LGPD 1–4, first rehearsal, and lost-click fix
- On 2026-12-16 Alejandro reported that Dra. Adalfa answered part of the clinical checklist. The answers did not reach this repo, and the published checklist page has no comments. He delegated the choice. Decision: keep the conservative values the system already applies, and launch three audits. Two audits check the clinical rules against published sources: sections 1, 2 and 9 plus Annex D, and sections 3 to 7 plus Annexes B and C. They correct only clearly unsafe rules, always toward the more conservative behaviour, and report in `docs/validacion-clinica/`. The third is a failure-mode audit, reporting in `docs/fiabilidad/`. The doctor's real answers override these audits when they arrive.
- On 2026-12-16 the answers Dra. Adalfa gave to the clinical checklist were found to be lost. The published page (artifact `4bedbe2b…`) was static, with no capabilities or database declared. Whatever she ticked stayed only in her browser and never reached anyone. Alejandro said to drop the matter and go on. Lesson: a page meant to collect someone's answers must persist them (an artifact database or a comment flow), and must be tested with an answer before it is sent.
- On 2026-12-16 at ~21:45 Bahia, production was deployed at `develop@9e9aa71`. It carries the two clinical-rule audits: prescription, interactions and vital signs, then lab, paediatrics, OB, allergy and USG, plus inclusive critical limits with K ≥ 6.0 and the Caderneta 6th-edition milestones in `pediatrics_v2`. It also carries the reliability fixes: the TV reconnects and retries, payments are idempotent through migration `0069`, and a DB outage returns 503. The e2e now runs against a production build. Checked before the deploy: verify 3986/3986 and e2e 28/28. After it: the app container was healthy with tag `9e9aa71`, `/api/health` returned `rlsEnforced:true` and backup ok, and 70 migrations were applied. This deploy also proved that the rotated Coolify API token can deploy.
- On 2026-12-16, around 22:40 Bahia, Alejandro approved the next block, "dale con todo", and left the new doctor checklist out for now. Three agents were launched in parallel:
  - LGPD tickets 1–4 from `docs/legal/00-nota-para-alejandro.md`: an acknowledgement plus optional consents stored append-only in the pre-cadastro and at reception, a public privacy notice for each clinic, and the encarregado in clinic settings.
  - Reliability tickets 01–02: an encrypted local copy of the encounter draft, deleted on sign and on sign-out, which Alejandro chose over keeping nothing on the device; and signing with the expected version.
  - Reliability tickets 05, 03, 04 and 09.

  Planned after these deploy: a general rehearsal in production. Because signed records and audit logs cannot be deleted, it will use a dedicated test clinic rather than delete test data from the real one.
- On 2026-12-16 at ~23:34 Bahia, production was deployed at `develop@fb0957b`. It carries:
  - LGPD tickets 1–4: the append-only `patient_privacy_records` table (migration `0070`), the pre-cadastro acknowledgement plus optional consents, a "Privacidade" action per patient at reception, the public notice at `/privacidade/[clinicSlug]`, and the encarregado fields;
  - reliability tickets 01/02 (an encrypted IndexedDB copy of the SOAP draft, never for psychology; signing requires `expectedUpdatedAt`, 409 if stale) and 03/04/05/09 (`timedFetch` timeouts with a lint ban on bare `fetch`, RECORD_EXISTS 409, PDF rendered outside the transaction, queue lock on every check-in).

  Checked before the deploy: verify 4072/4072 and e2e 30/30. After it: the app was healthy, 71 migrations applied, rlsEnforced and backup ok.

  Follow-ups recorded the same day: `/privacidade` (linked from the login) lists every active clinic, which exposes CuraDesk's customer list, so it is to be replaced. The agent filled the draft notice's blanks with its own wording: no CuraDesk CNPJ, R2 described as storage abroad, fiscal retention "pelo prazo exigido pela legislação". The lawyer must review them.
- On 2026-12-17 at ~00:40 Bahia, production was deployed at `develop@3090027`. It carries the rehearsal kit (`docs/14-ensayo-general.md`) and migration `0071`, which drops the public clinic list from `/privacidade`; robots now disallow everything. Checked before the deploy: verify 4105/4105. The full e2e went 29/30 and then 30/30: `reception-to-prescription` is intermittent after midnight, and an agent is root-causing it. After the deploy: 72 migrations applied, health ok.
- **First general rehearsal in production**, 2026-12-17 00:41 Bahia, in the isolated "Clínica Ensaio CuraDesk" (`clinica-ensaio-curadesk`). All 19 steps passed in 22.9 s:
  - pre-cadastro with the privacy acknowledgement, then check-in;
  - the TV shows the call;
  - SOAP, vitals, a prescription plus an RCE, a lab request, 3 valid PDFs, then the signature;
  - a psychology session, signed;
  - a payment retried with the same key, which recorded 1 payment;
  - 85 audit events;
  - backup and RLS ok before and after.

  Report at `~/curadesk-ensaio/2026-12-17.md` on Alejandro's machine; credentials in `~/.config/curadesk/ensaio.env`. Teardown left the clinic SUSPENDED and its 4 accounts deactivated; its records stay, being immutable. Follow-up: `/privacidade/<unknown or suspended slug>` answers 200 with "não encontrada" (a soft 404) instead of a 404 status. `PLATFORM_PRIVACY_EMAIL` defaults to privacidade@curadesk.com.br, a mailbox that must be created.
- On 2026-12-17 at ~02:30 Bahia, production was deployed at `develop@dc0eafb`. The fix: link clicks were lost after login, a React bug in the build bundled with Next 15.5.29 and made about 50 times more likely by Link prefetch. Every link now goes through `AppLink` with prefetch off, and lint bans importing `next/link` anywhere else. Lost clicks fell from 59 of 420 to about 2 of 640. The rest is upstream in React: upgrade Next once a release fixes it. Write-up: wiki/environment/lost-link-clicks-after-prefetch.md. Checked before the deploy: verify ok and e2e 30/30.

### 2026-12-28 — Pre-pilot technical backlog closed (`develop@70e5f43`)
- On 2026-12-28, the remaining reliability tickets (`06`, `07`, `08`, `10`), clinical validation ticket `T-LAB-6`, and the `/privacidade/[clinicSlug]` soft-404 follow-up were implemented by 4 parallel worktree agents and integrated onto `develop@70e5f43` (not yet deployed to `production`):
  - **Fiabilidad 07 (`4b47b0d`):** `PsychologyCryptoError` maps to `503 PSYCHOLOGY_KEY_UNAVAILABLE` (logged with `keyId`, zero content), psychology draft autosave halts retries on that code, and `/api/health` checks current-key round-trip (`psychologyEncryption.ok`).
  - **Fiabilidad 06 & 10 (`d30f55e`, `a0a517f`):** attachments write atomically via `LocalFilesystemObjectStore.putImmutable` with immediate `.partial` cleanup, `ENOSPC`/PG `53100` maps to `507 INSUFFICIENT_STORAGE` in pt-BR, the orphan reconciler covers attachments, `/api/health` reports `storage` free space, and `docker/backup.sh` runs daily report-only orphan reconciliation (`RECONCILE_ORPHANS_APPLY=false` by default; documented in `docs/09`).
  - **Clinical Validation `T-LAB-6` (`99c4bf8`):** reviewing an exam order with active critical values requires explicit `acknowledgeCriticalValues: true` under the order row lock (`422 CRITICAL_VALUES_NOT_ACKNOWLEDGED`), audited with critical analyte codes only (zero PHI), confirmed in inbox and extracted `exam-order-review-form.tsx` (removing `exams-panel.tsx` from `ratchets.json` and lowering `prontuario-export.ts` to 1702 lines), and printed in the integral chart export.
  - **Fiabilidad 08 & `/privacidade` 404 (`a6f5b6a`, `5dbd766`):** deferred fail-closed runtime-role gate (`src/db/runtime-role-gate.ts`) recovers startup DB outages without restarting Next.js (verified empirically against `.next/standalone/server.js`, documented in [startup-and-login-database-outage.md](../environment/startup-and-login-database-outage.md)); `/api/auth/login` returns `503` via shared `isDatabaseUnavailable`; root `src/app/loading.tsx` was removed so `/privacidade/<unknown-or-suspended-slug>` answers real HTTP `404`.
- Checked on integrated `develop@70e5f43`: `pnpm verify` passed (**444/444 files, 4,160/4,160 tests**) and `pnpm test:e2e` passed (**30/30**).
- Also on 2026-12-28, the Strategic Researcher scoped Wave 2 (LGPD tickets `5`, `6`, `7`, `10`, `14` from `docs/legal/00-nota-para-alejandro.md`), which Alejandro approved to proceed ("sube y prosigue").

### 2026-12-28 — Wave 2 LGPD suite, compliance drafts, and Pit-of-Success hygiene (`develop@b0a56e7`)
- On 2026-12-28, LGPD tickets `5`, `6`, `7`, `10`, and `14`, draft compliance docs `11`–`13`, and local test-environment hygiene were implemented in calm 2-agent batches (`nice -n 15 ionice -c 3`) and integrated onto `develop@b0a56e7` (migrations `0072`–`0075`, zero Drizzle drift; not yet deployed to `production`):
  - **LGPD Ticket 10 (`f57f59b`, migration `0072`):** moved `TV_SHOW_FULL_NAMES` and `VOICE_DICTATION_ENABLED` from global env vars to per-clinic booleans (`tv_show_full_names_enabled`, `voice_dictation_enabled`, default `false`) with pt-BR LGPD risk warnings in Configurações, audited flag diffs, `painel-service` per-clinic lookup, and `FeatureFlagsProvider` moved to `AppShell`.
  - **LGPD Ticket 14 (`71148b5`, `2a7a877`):** added `DOCTOR` to `MFA_REQUIRED_ROLES` (`ADMIN`, `PSYCHOLOGIST`, `DOCTOR`; only `SECRETARY` remains optional), updated 7 E2E specs + `reset-mfa.ts` (clearing `mfa:second-factor` rate-limit rows for repeated E2E enrollments) and legal/technical docs.
  - **LGPD Ticket 5 (`c95616a`, migration `0073`):** clinic-scoped `data_subject_requests` (RLS + no-DELETE/no-TRUNCATE triggers), `ADMIN`-only `/admin/privacidade` inbox with 15-day Art. 19 II deadline alerts & mandatory identity verification on close, non-clinical Art. 19 II Complete Declaration PDF (`GET /api/v1/patients/[id]/privacy-declaration`), and structured JSON portability export (`GET /api/v1/patients/[id]/export?format=json`, `schemaVersion: "1.0"`, active-CRM `DOCTOR`-only, zero psychology leak; lowered `prontuario-export.ts` ratchet `1702 -> 1358`).
  - **LGPD Ticket 6 (`57a17c2`, rebased to migration `0074` in `183285e`):** global append-only `user_terms_acceptances` (`CURRENT_PLATFORM_TERMS_VERSION = "0.1-2026-12-28"`), `TERMS_ACCEPTANCE_REQUIRED` gate ordered `trocar-senha → aceitar-termos → selecionar-clinica → configurar-mfa`, `/aceitar-termos` UI + `POST /api/auth/terms-acceptance` auditing `USER_TERMS_ACCEPTED`, and pre-seeded demo/rehearsal accounts.
  - **LGPD Ticket 7 (`18efe92`, migration `0075`):** DPA Clause 10 operator CLI `clinic-admin export` (`REPEATABLE READ` snapshot of all 43 clinic tables, non-credential member metadata, validated document/attachment copies, ciphertext-only psychology default with opt-in CRP-only `--decrypt-psychology-for`, deterministic SHA-256 `manifest.json`, `CLINIC_EXPORTED` audit) and `clinic-admin delete` (owner-only `purge_suspended_clinic(uuid)` verified by `clinic-purge.ddl.test.ts`, refusing active clinics and preserving `clinica_chang_app` immutability triggers, multi-clinic users, and other clinics; verifiable SHA-256 deletion certificate + `CLINIC_DELETED` audit).
  - **LGPD Tickets 11–13 (`f881445`):** `pt-BR` technical-legal drafts ready for OAB review in `docs/legal/` (`plano-de-resposta-a-incidentes.md`, `registro-de-operacoes-art37.md`, `ripd-curadesk.md`, `politica-de-retencao-e-descarte.md`). Only infrastructure LGPD tickets `8` (local backup encryption / Brazil bucket decision) and `9` (VPS disk encryption) remain open.
  - **Pit-of-Success hygiene (`cde4388`):** added `pnpm db:clean-test-dbs` (dry-run by default; `--apply` dropped 526 accumulated orphan worktree test DBs on local Postgres) and `VITEST_MAX_WORKERS` support in `vitest.config.ts`.
- Checked on integrated `develop@b0a56e7`: `VITEST_MAX_WORKERS=3 nice -n 15 ionice -c 3 pnpm verify` passed (**456/456 files, 4,280/4,280 tests**, including `pnpm build:cli`), `drizzle-kit check` reported zero drift, and `pnpm test:e2e` passed (**30/30**).

## Related Pages
- [Spec 03 Deploy Checklist](./spec-03-deploy-checklist.md)
- [Wiki Index](../index.md)
- [Brazil Healthcare Invariants](../compliance/brazil-healthcare-invariants.md)
- [Tech Stack and Architecture](./tech-stack-and-architecture.md)
- [Phase 7 — Safety, Blocks & TCLE](../milestones/phase-7-safety-blocks-and-tcle.md)
