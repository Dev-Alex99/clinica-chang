# UI Navigation and Component System (spec 05)

## Timeline

### 2026-12-12 — Spec 05 closed: role navigation, one component kit, responsive gate

On 2026-12-12 the full UI polish of spec 05 (tickets 01–18, closed by 05/17) landed on `develop`. It refined the "B · Acolhida" identity (see [Brand Identity and Theme](./brand-identity-and-theme.md)) without a redesign: palette, type, brand, flows, shortcuts and factual copy stayed; structure, hierarchy, consistency and responsive behaviour changed.

#### Navigation decision
- **One app bar for every role**: brand → active clinic (text only) → the role's navigation → "Buscar paciente" (`Ctrl K`) → account menu. One 64 px row from 1024 px (a long navigation, ADMIN + DOCTOR, folds into the "Atendimento" and "Clínica" menus instead of wrapping), a 56 px bar with a `<dialog>` navigation drawer below 1024 px. The bar publishes its height as `--app-header-h`, and the workspace's sticky headers sit under it (`top-app-header`), so the allergy strip is never covered.
- **Per role**: SECRETARY gets Recepção · Agenda · Pacientes · Caixa; DOCTOR and PSYCHOLOGIST get Início · Pacientes (opens the search) · Modelos; ADMIN adds Administração. Clinicians land on Início even when also ADMIN (decision D-C); reception on Recepção; an ADMIN alone on Administração.
- **URLs instead of tabs for sections**: `/recepcao`, `/recepcao/agenda` (+ `/semana`, `/lista`), `/recepcao/pacientes`; `/admin`, `/admin/equipe`, `/admin/clinica`, `/admin/consultorios`, `/admin/auditoria`. `SubNav` (links with `aria-current`) navigates between them; `Tabs` is only for panels that share one URL.
- **Account menu** holds identity, roles, clinic switch and invitations, password, two-step verification with remembered devices, shortcuts, lock and logout. "Painel TV" moved to the Recepção page header.
- The full map is in `docs/05-pantallas-y-ux.md` §2.1 (Spanish).

#### Component system decision
- Screens are built from `src/components/ui/` (`Button`, `StatusBadge`, `Panel`, `PageHeader`, `SubNav`, `Tabs`, `EmptyState`, `LoadingState`, `InlineAlert`, `Field`, `DialogFrame`, `ActionMenu`, icons). `DESIGN.md` documents tokens, scale, components, the status vocabulary and the copy rules.
- One status vocabulary: `WAITING` reads "Aguardando" everywhere; a cancelled payment reads "Estornado" in the cash desk, the receipt PDF and the CSV export.
- One primary (jade) action per context; destructive row actions live in `ActionMenu` behind a confirmation.
- `Tabs` gained `splitFrom="xl"` (2026-12-12): the tab row hides from 1280 px and every panel shows as a column (Início: queue and agenda, then pendências). The last hand-written `role="tab"` copies (Início, "Minha agenda", the referral popover) moved onto it.
- No text below 12 px: the `tinyText` list in `eslint-rules/ratchets.json` is empty, so the `no-tiny-text` lint rule now refuses any `text-[10px]`/`text-[11px]`.

#### Acceptance gate
- `e2e/ui-responsive.spec.ts` signs in as SECRETARY, DOCTOR, PSYCHOLOGIST (enrolling MFA) and ADMIN + DOCTOR and visits each of their routes at 1440, 1024 and 390 px: no horizontal overflow, no serious/critical axe violation, an app bar ≤ 64 px (≥ 1024) and ≤ 56 px (390), and the allergy strip in view under the app bar after scrolling the workspace to its end. The public login and TV pages are checked at the same widths. It resets the MFA of the two enrolling accounts first (`e2e/support/reset-mfa.ts`), because earlier specs of the run enroll them with keys it never sees.
- Spec 05 success metrics at closing: 0 routes overflowing at 390 px (5 before), app bar 64 px at ≥ 1024 and 56 px at 390 (≈100 px and 200–285 px before), 0 tiny texts (478 before), Administração split into five sections (one ≈4 000 px page before).
- Impeccable rescoring against the 2026-12-11 audit (critique 23/40, audit 10/20): critique **27/40** (consistency 1→2, aesthetic and minimalist 1→2, error prevention and recognition 2→3; help still 2) and audit **14/20** (accessibility 3, performance 3, theming 3, responsive 1→3, implementation integrity 2). What still holds the scores down: the Documentos (prescription) tab was not moved onto the kit (Title Case, fields labelled only by placeholders), reception queue cards carry about seven pills each, reception shows both the bar navigation and a SubNav for the same sections, roughly 95 off-scale `rounded-xl`/`rounded-2xl` remain in the clinical sub-forms, and the audit log still lists one row per chart read. The screenshots are in the 05/17 report.

### 2026-12-12 — QA pass 06: forms, dates, validation messages, dialogs, product tour

On the evening of 2026-12-12, the spec 06 QA tickets 06/01–06/09 and the onboarding tickets 07/01–07/03 landed on `develop` (up to `develop@761c79f`). Production was deployed at `develop@e47ab6f` around 23:07 UTC; the focus policy (`d5b4aab`), the Tailwind scan fix (`abba586`) and the product tour (`9fb246d`, migration `0067`) came after that deploy.

#### Forms decision
- **Form kit** (`develop@58862c4`, 06/02): forms are built with `Form` from `src/components/ui/`. It validates in pt-BR, lists every error at once in a summary and moves the focus to the first invalid field. The lint rule `clinica/form-no-native-validation` refuses the browser's own validation bubbles; its `nativeValidation` ratchet section was empty by `develop@761c79f`, because reception (`b061c8e`, `f6faeb4`), admin and triage (`ba36c94`) and the clinical and psychology forms (`f3a2e73`) all moved onto the kit that evening.
- **DateField/TimeField** (`develop@e47ab6f`, 06/04): dates are masked `dd/mm/aaaa` text fields and times `HH:mm` (24 h) in every browser. Callers get ISO values, and impossible, partial or out-of-range values are reported in pt-BR through the constraint API that the Form kit reads. The lint rule `clinica/no-native-date-input` forbids `type="date|time|datetime-local"`, with no ratchet: all 32 native uses in 18 files were migrated in the same commit.
- **Zod pt-BR error map** (`develop@3413d97`, 06/05): `src/lib/validation/zod-pt-br.ts` is installed by the API error boundary and the browser entry. It words in pt-BR every Zod issue that a schema left unworded, naming the vital sign when the path is one. A test walks every exported shared schema with invalid input and fails on any English Zod default. Clinic settings validate the CNPJ check digits and a 7-digit CNES.

#### Dialog decision
- **No native browser dialogs** (`develop@c0449ab`, 06/01): `alert`/`confirm`/`prompt` were replaced by the kit's `ConfirmDialog` and `useConfirm()`, and lint forbids them. Only the `beforeunload` prompt remains. The E2E fixture fails a test on a native dialog, an uncaught page error or an undeclared console error.
- **Focus return** (`develop@d5b4aab`, 06/07): closing a dialog gives the focus back to its opener. When the opener has left the page, the focus goes to the nearest `data-focus-return` container or to `<main>`, never `<body>`. The global E2E fixture fails a test when a closed dialog leaves the focus on `<body>`; as of `develop@44b86b0` it checks only dialogs closed on the route where they opened.
- **One click-outside rule** (`develop@d5b4aab`): a click outside closes every dialog. When the dialog holds typed data, the discard `ConfirmDialog` asks first. The per-dialog `dismissOnBackdrop` option was removed.

#### Product tour decision
- On 2026-12-12, as of `develop@9fb246d` (07/03), `ProductTour` (`src/components/ui/product-tour.tsx`) offers a first-run tour with a spotlight on the real element of each step. The steps are data per profile (doctor, psychologist, reception, admin), combined for accounts with several profiles. The offer appears on the landing page only, and "Rever o tour" in the account menu replays it.
- Completing or skipping the tour is stored on the server per account **and clinic** in `product_tour_progress` (migration `0067`, RLS), not in `localStorage`, so it does not reappear on another device and is offered again in a clinic the account has not toured yet.
- Gap at closing: no E2E covers the psychologist and admin tours (both accounts enroll MFA); they have component tests only (`.scratch/06-qa/followups.md`).

### 2026-12-12 — 09/03: one navigation level for reception, quieter queue cards

#### Navigation decision
- **The app bar is the reception's only navigation.** The waiting room, the agenda and the patients already are bar entries (Recepção · Agenda · Pacientes), so the `SubNav` "Seções da recepção" that repeated them under the page header was removed. Each page's title names its section as the bar does: "Recepção", "Agenda", "Pacientes". `SubNav` stays for sections the bar does not list (the agenda's Dia / Semana / Lista, Administração).
- **ADMIN + DOCTOR get a "Cadastro" entry** in the Clínica group, pointing at `/recepcao/pacientes`. Their "Pacientes" is "Meus pacientes" (`/pacientes`), so before this change they reached the reception's patients only through the removed `SubNav`. The short label keeps their eight entries on one 64 px row at 1024 and 1280 px.
- The reception tour steps ("Sala de espera", "Agenda", "Cadastro de pacientes") now point at the bar entry by its `href` (`[data-nav-label][href="…"]`), and at the Menu button below 1024 px.

#### Queue card decision
- A queue card (reception) or row ("Próximos na fila") carries **at most two pills**: the encounter status (on the doctor's list, "Novo" for a patient who just arrived) and the legal priority or urgency. A normal priority shows nothing. The wait is text with an icon at the right of the name, in the warning tone from 15 min and with "espera longa" from 30 min, never red. Professional or specialty, room, arrival time, age, visit type, note and triage are secondary text joined by `·`; altered vital signs read as danger-toned text.
- Both screens build it from `QueueCardHeading` and `QueueVisitFacts` in `src/components/shared/`; `QueueWaitTime` gives both one wait wording ("há 1h 5min"). The "Próximo" pill on the first doctor's row was dropped: the list is in calling order, and "Chamar próximo" calls it.
- Impeccable critique of the two queue surfaces (single context, delegated run): **25/40 before, 28/40 after** (consistency 2→3, aesthetic and minimalist 1→3). The current-encounter card on Início still shows the "Normal" pill: it was out of this ticket's scope.
