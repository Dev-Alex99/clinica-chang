# Spec 02 Deploy Checklist (multi-tenant)

Steps the production deploy must include once `integ/02-multi-tenant` reaches `main`. These come on top of the [Spec 01 Deploy Checklist](./spec-01-deploy-checklist.md).

## Timeline

### 2026-12-10 — Items collected while merging spec 02
- On 2026-12-10, as of `clinica-chang@494b300`, contract migrations `0031`/`0032` applied `FORCE ROW LEVEL SECURITY` to every clinic table. The tenant locator functions (SECURITY DEFINER) and `list_user_clinics` only see rows when their owner is a superuser or has BYPASSRLS. The Docker/Coolify deploy, whose owner is the Postgres image superuser, satisfies this. Ticket 02/13 introduces a dedicated non-superuser BYPASSRLS owner role.
- On 2026-12-10, as of `clinica-chang@494b300`, `bootstrap.mjs` requires `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_NAME` and `BOOTSTRAP_ADMIN_CRM` in the deploy environment. The `CLINIC_*` env variables and the `clinic_settings` table were removed; clinic data now lives in `clinics`.
- On 2026-12-10, migration `0030` (ticket 02/03) copied into clinic nº 1 any edits made in `clinic_settings` after the expand. Deploying the whole spec at once avoids that intermediate window.
- On 2026-12-10, `PLATFORM_NAME` (default "Clínica Chang") was set as the name shown on the login and clinic picker. The final name was still pending Alejandro's decision.
- On 2026-12-10, existing PDFs and attachments kept their unprefixed object keys, which are readable only by clinic nº 1. New objects go under `clinics/<clinicId>/`.
- On 2026-12-10, ticket 02/13 found that `main` (and so presumably production) was only at migration `0006`; launch-hardening (`0007`–`0011`) was never merged into `main`. Deploying the program means applying `0007` through `0035`+ in one go. Before that deploy, run `docker/postgres/adopt-owner-role.sql` (ticket 02/13, steps in `docs/09`) so that the dedicated `clinica_chang_owner` role (non-superuser, BYPASSRLS) owns the schema. A full backup and a rehearsal on a production copy are strongly advised.

## Related Pages
- [Spec 01 Deploy Checklist](./spec-01-deploy-checklist.md)
- [Doctor-First Program](./doctor-first-program.md)
- [Wiki Index](../index.md)
