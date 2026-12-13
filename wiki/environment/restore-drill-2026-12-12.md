# Production Restore Drill (2026-12-12)

On 2026-12-12 (ticket 10/02) the newest production backup was copied off the VPS read-only and restored into a disposable local database. Procedure and full results: [`docs/13-runbook-restauracion-respaldos.md`](../../docs/13-runbook-restauracion-respaldos.md) (Spanish).

## Backup setup found

- The `backup` service (`docker/backup.sh`) writes `db-<UTC>.dump` (`pg_dump -Fc`) plus `attachments`/`documents` tarballs to the `clinica-chang-backups` volume on the same VPS, at container start and every 24 h after, so every Coolify deploy also produces a set. Retention 30 days.
- Local copies are not encrypted (mode `600`, root). Off-site replication is off (`BACKUP_REMOTE` and `BACKUP_PASSPHRASE` empty). A failure only logs `[backup] FAILED`; no alert.

## Result

- The 2026-12-13T02:05Z dump (523 KiB) did **not** restore with plain `pg_restore`: pg_dump runs with `search_path = ''`, and the generated column `cid10_codes.search_text` calls `cid10_search_text` (migration `0050`), whose body called `clinical_search_fold` unqualified. Every production backup up to this date has that defect.
- Restored by rewriting that call to `public.clinical_search_fold` in the SQL script (`pg_restore -f - | sed | psql --single-transaction`): 0.8 s. Migrations 68 = journal, 42/55 tables with forced RLS (same no-RLS set as live), 83 policies, everything owned by `clinica_chang_owner`, row counts identical to live table by table (14 757 rows), `/api/health` reports `rlsEnforced: true`.
- Admin login: the bootstrap password no longer works (changed by the admin). With a throwaway password set only in the copy the login reaches the MFA step, and the stored TOTP secret decrypts with the saved `MFA_ENCRYPTION_KEY`.
- Fix: migration `0068_qualify_cid10_search_fold` qualifies the call; `src/db/__tests__/dump-restorable.integration.test.ts` evaluates the function under `search_path = ''` and fails if any SQL function calls another `public` function unqualified. A dump taken after `0068` restored with plain `pg_restore`.
- Timings: server-side `pg_dump` 1.8 s (with SSH), copy 0.5–0.7 s per file, restore 0.8 s.

## Gaps for Alejandro

1. No off-site copy until the R2/S3 bucket exists.
2. Local backups unencrypted; `BACKUP_PASSPHRASE` not set.
3. No alert when a backup fails.
4. `PSYCHOLOGY_ENCRYPTION_KEY` is not in `~/.config/curadesk/`; without it restored psychology notes cannot be read.
5. Backups taken before `0068` reaches production need the rewrite until they age out (30 days).
