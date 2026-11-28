# Tech Stack and Architecture

## Timeline

### 2026-11-26 — Core Stack Selection
On 2026-11-26, the architectural stack was selected and documented in [06-modelo-de-datos.md](../../docs/06-modelo-de-datos.md) and [07-arquitectura-y-api.md](../../docs/07-arquitectura-y-api.md):

- **Application & UI:** Next.js App Router, TypeScript (strict mode), Tailwind CSS + shadcn/ui.
- **Database & ORM:** PostgreSQL 16+ with UUIDv7 identifiers and Drizzle ORM.
- **Validation:** Zod.
- **Real-Time Updates:** Server-Sent Events (SSE) backed by PostgreSQL `LISTEN/NOTIFY`.
- **Object Storage:** AWS S3 in the `sa-east-1` (São Paulo) region.
- **PDF Generation:** `@react-pdf/renderer`.

### 2026-11-26 — Real-Time Transport Rationale (SSE + PostgreSQL `LISTEN/NOTIFY` vs. WebSockets/Redis)
- On 2026-11-26, SSE paired with PostgreSQL `LISTEN/NOTIFY` was chosen over WebSockets and Redis for real-time clinic updates.
- On 2026-11-26, this decision was motivated by the target concurrency of **1–10 simultaneous clinic users**: unidirectional server-to-client event streams over standard HTTP satisfy waiting-room and schedule synchronization needs without introducing an extra Redis broker or stateful WebSocket infrastructure.

## Reference Documentation

- [06-modelo-de-datos.md](../../docs/06-modelo-de-datos.md) — Data model, UUIDv7 conventions, and PostgreSQL schema specifications.
- [07-arquitectura-y-api.md](../../docs/07-arquitectura-y-api.md) — System architecture, API design, SSE event flow, and infrastructure layout.
- [CODING_STANDARDS.md](../../CODING_STANDARDS.md) — TypeScript strictness, Zod validation, and implementation standards.

## Related Pages

- [Wiki Index](../index.md)
- [Project Identity and Scope](./project-identity-and-scope.md)
- [Brazil Healthcare Invariants](../compliance/brazil-healthcare-invariants.md)
