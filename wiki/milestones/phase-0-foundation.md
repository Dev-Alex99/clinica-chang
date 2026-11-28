# Phase 0 — Foundation & Pit of Success

## Timeline

### 2026-11-28 — Phase 0 Completion (`clinica-chang@9e4eea9`)
On 2026-11-28, as of `clinica-chang@9e4eea9`, Phase 0 (**Foundation & Pit of Success**) was completed on the `main` branch with 67 tracked files.

#### Environment Recorded on 2026-11-28
- On 2026-11-28, as of `clinica-chang@9e4eea9`, the development and verification environment ran Node `v22.23.2`, `pnpm 11.17.0`, Docker `29.10.1`, and Docker Compose `5.8.1`.
- On 2026-11-28, as of `clinica-chang@9e4eea9`, PostgreSQL 16 was provisioned via `docker-compose.yml` with dedicated `clinica_chang_dev` and `clinica_chang_test` databases.

#### Components Delivered as of `clinica-chang@9e4eea9`
- **Database Schema, Triggers, and Indexes:** On 2026-11-28, as of `clinica-chang@9e4eea9`, the PostgreSQL schema delivered 22 tables, 6 live immutability and LGPD database triggers, and 4 `pg_trgm` trigram indexes.
- **Seed Data:** On 2026-11-28, as of `clinica-chang@9e4eea9`, an idempotent Bahia clinic seed was delivered.
- **RBAC Policy Engine:** On 2026-11-28, as of `clinica-chang@9e4eea9`, a strict role-based access control policy engine was delivered, including CFP/CRP psychology record isolation.
- **Authentication & Password Hashing:** On 2026-11-28, as of `clinica-chang@9e4eea9`, `scrypt` password hashing and `HttpOnly` cookie-based session authentication (`/api/auth/login`, `/api/auth/logout`, `/api/auth/me`) were delivered.
- **Auditing & Logging:** On 2026-11-28, as of `clinica-chang@9e4eea9`, fail-closed `recordAuditEvent` auditing and a PII-safe structured logger were delivered.
- **Brazilian Domain Validators:** On 2026-11-28, as of `clinica-chang@9e4eea9`, Brazilian CPF and CNS validators were delivered.
- **Verification Gate:** On 2026-11-28, as of `clinica-chang@9e4eea9`, 43 unit and integration tests passed, with `typecheck`, `lint`, `test`, and `build` all green.

## Related Pages

- [Wiki Index](../index.md)
- [Tech Stack and Architecture](../decisions/tech-stack-and-architecture.md)
- [Brazil Healthcare Invariants](../compliance/brazil-healthcare-invariants.md)
