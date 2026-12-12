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
