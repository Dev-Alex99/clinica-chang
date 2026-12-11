# Spec 04 Deploy Checklist (structured clinical data)

Steps the production deploy must include once `integ/04-structured-data` reaches `production`. These come on top of the [Spec 03 Deploy Checklist](./spec-03-deploy-checklist.md) and the earlier ones it lists.

## Timeline

### 2026-12-11 — Ticket 01: `vital_sign_measurements` becomes `observations`
- Migration `0049_observations` renames `vital_sign_measurements` to `observations` and changes `code` from the `vital_sign_code` enum to `varchar(40)` with a foreign key to `observation_codes`. **The type change rewrites the table** under an `ACCESS EXCLUSIVE` lock. Measured on 2026-12-11 on a synthetic copy of 200,000 rows (local PostgreSQL 16, the worktree's `*_test` server): the whole migration took about 0.6 s. Production holds far fewer rows (one per vital sign of each signed record and triage), so expect well under a second.
- **Stop the old app container before the new one migrates** (stop-then-start, as spec 03 already requires for `0038`). After the rename, an old container still running would fail on every triage, signature and vital signs card, because it writes to `vital_sign_measurements`.
- **The bootstrap must load `observation_codes` before the application opens.** `observations.code` references the catalog. The migration itself inserts the ten `VITAL` codes, and `docker/bootstrap.mjs` upserts the full catalog from `src/lib/clinical/observation-codes.ts` (`syncObservationCodesFromEnv` in the `clinic-bootstrap.cjs` bundle) before clinic nº 1's bootstrap. Later spec 04 tickets add codes only through that list, so a deploy that skips the bootstrap would refuse their values with a foreign key error. The bootstrap never reactivates a code an operator deactivated.
- Plan of the "latest vital signs" read on that copy, as the app role under RLS (patient with 100 rows): `Nested Loop Anti Join` over `Index Scan using idx_observations_patient_code_measured` (`Index Cond: clinic_id = $0 AND patient_id = …`) and `Index Only Scan using idx_observations_supersedes` for the "not superseded" check. Without `idx_observations_supersedes`, the same query ran a `Hash Right Anti Join` over a sequential scan of all 200,000 rows of the clinic. That is why the migration adds this index.

### 2026-12-11 — Ticket 02: full DATASUS CID-10 catalogue
- Migration `0050_cid10_datasus_search` adds `cid10_codes.sex_restriction`, the generated `search_text` column (`clinical_search_fold`, STORED, so it **rewrites `cid10_codes`**; at migration time it holds only the previous, short catalogue), swaps the trigram index on the raw description for one on `search_text`, and adds `idx_clinical_records_clinic_professional_created` on `clinical_records` (a plain `CREATE INDEX`, which blocks writes to `clinical_records` while it builds). Additive only: an old container keeps working against it.
- **The bootstrap now loads the full catalogue (14,233 codes) as an upsert** through `syncReferenceCatalogsFromEnv` in the `clinic-bootstrap.cjs` bundle, so the image must ship the rebuilt bundle (`pnpm build:cli`) next to `docker/bootstrap.mjs` and `docker/cid-ciap-catalog.json`. It runs before the observation codes and clinic nº 1's bootstrap, in one transaction: inserts new codes, updates description, category and sex restriction, and marks `is_active = false` the codes DATASUS no longer lists. It never deletes, so signed records keep resolving retired codes. The first deploy inserts most of the catalogue; later ones change nothing unless the JSON changed.

## Related Pages
- [Spec 03 Deploy Checklist](./spec-03-deploy-checklist.md)
- [Doctor-First Program](./doctor-first-program.md)
- [Wiki Index](../index.md)
