# Brazil Healthcare Invariants

## Timeline

### 2026-11-26 — Non-Negotiable Regulatory and Clinical Invariants
On 2026-11-26, the non-negotiable Brazilian healthcare compliance invariants were established in [02-estandares-y-cumplimiento-br.md](../../docs/02-estandares-y-cumplimiento-br.md), [03-roles-y-permisos.md](../../docs/03-roles-y-permisos.md), and [CODING_STANDARDS.md](../../CODING_STANDARDS.md):

- **e-SUS APS / CadSUS Patient Fields:** On 2026-11-26, patient records were required to capture standardized e-SUS APS / CadSUS identification and demographic fields.
- **CFM 20-Year Retention and Immutability:** On 2026-11-26, clinical records were required to comply with CFM 20-year retention rules and become immutable once `SIGNED`, allowing subsequent corrections only through append-only addendums.
- **CFP / CRP Strict Segregation of Psychology Records:** On 2026-11-26, psychological clinical documentation was mandated to reside in a strictly segregated `psychology_records` domain, isolated from general medical records and restricted by role permissions.
- **LGPD Art. 11 Fail-Closed Auditing and Log Hygiene:** On 2026-11-26, sensitive health data (LGPD Art. 11) operations were required to enforce fail-closed `audit_logs` (aborting operations if audit logging fails) and zero PII/PHI in application logs.

## Reference Documentation

- [02-estandares-y-cumplimiento-br.md](../../docs/02-estandares-y-cumplimiento-br.md) — Brazilian healthcare standards (e-SUS APS/CadSUS, CFM, CFP/CRP, LGPD).
- [03-roles-y-permisos.md](../../docs/03-roles-y-permisos.md) — Role-based access control and `psychology_records` isolation rules.
- [CODING_STANDARDS.md](../../CODING_STANDARDS.md) — Engineering enforcement rules for immutability, fail-closed `audit_logs`, and zero PII/PHI logging.

### 2026-12-10 — Pitfall: SQL function parameters shadowed by columns
- On 2026-12-10, while building the tenant locator functions in spec 02 ticket 04 (`clinica-chang@edf5321`), a SECURITY DEFINER function whose parameter had the same name as a column (`token_hash`) was found to match any row: inside the WHERE clause the column shadowed the parameter. Parameters must have distinct names (e.g. `target_token_hash`). Every locator needs a test showing that a wrong token returns NotFound.

### 2026-12-10 — Multi-tenancy contract: strict, forced RLS and composite foreign keys
- On 2026-12-10, spec 02 ticket 09 (migrations `0031`/`0032`) made the clinic policy strict: without `app.clinic_id` every clinic table shows zero rows, and `clinic_id` defaults only to the scope's clinic. Every table under RLS (clinic, psychology, `audit_logs`, `clinics`) is now `FORCE ROW LEVEL SECURITY`, and every foreign key between clinic tables is composite `(clinic_id, x_id)`.
- Deployment requirement: the schema owner (migration role) must be a superuser or `BYPASSRLS`. The `SECURITY DEFINER` locators and `list_user_clinics` run as that owner and need to read across clinics; a plain owner would now see zero rows. The Docker deploy meets it (the image's `POSTGRES_USER` is a superuser).
- Login and other identity events are platform events (`audit_logs.clinic_id` NULL); entering a clinic stays `CLINIC_SELECTED` in that clinic.

## Related Pages

- [Wiki Index](../index.md)
- [Project Identity and Scope](../decisions/project-identity-and-scope.md)
- [Tech Stack and Architecture](../decisions/tech-stack-and-architecture.md)
