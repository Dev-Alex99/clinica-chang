# Spec 01 Deploy Checklist (launch defects)

Steps the production deploy must include once `integ/01-launch-defects` reaches `main`. Each item cites the ticket that introduced it.

## Timeline

### 2026-12-10 — Items collected while merging spec 01
- On 2026-12-10, ticket 01/10 (merged at `c652b0a`) removed the implicit 08–12/14–17:30 schedule, which used to apply every day including weekends. A professional with no configured schedule can no longer be booked. Before deploying, every real professional needs their schedule set in "Configurar Horários". `docs/09` and `docs/11` were updated by the ticket.
- On 2026-12-10, ticket 01/15 (MFA TOTP) added the required environment variable `MFA_ENCRYPTION_KEY`; the app will not start without it (Coolify `:?`). ADMIN and PSYCHOLOGIST users, including the bootstrap admin, must enroll in TOTP on their first login. Store the key offline next to `PSYCHOLOGY_ENCRYPTION_KEY`.
- On 2026-12-10, ticket 01/02 (merged into integ by 2026-12-10) made issued PDFs immutable and stored. Documents issued before it need a backfill run in the production container. Ticket 01/17 makes that command runnable in the standalone image and documents it in `docs/09`.
- On 2026-12-10, ticket 01/09 added migration `0012_repair_checked_in_appointments`. It repairs appointments stuck in `CHECKED_IN` and writes an audit row per repaired appointment.
- On 2026-12-10, Portaria 344 rules in ticket 01/04 were conservative and pending clinical validation by Dra. Adalfa (see [Doctor-First Program](./doctor-first-program.md)).

## Related Pages
- [Doctor-First Program](./doctor-first-program.md)
- [Wiki Index](../index.md)
