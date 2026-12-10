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

## Related Pages
- [Wiki Index](../index.md)
- [Brazil Healthcare Invariants](../compliance/brazil-healthcare-invariants.md)
- [Tech Stack and Architecture](./tech-stack-and-architecture.md)
- [Phase 7 — Safety, Blocks & TCLE](../milestones/phase-7-safety-blocks-and-tcle.md)
