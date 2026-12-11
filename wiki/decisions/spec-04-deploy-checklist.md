# Spec 04 Deploy Checklist (structured clinical data)

Steps the production deploy must include once `integ/04-structured-data` reaches `production`. These come on top of the [Spec 03 Deploy Checklist](./spec-03-deploy-checklist.md) and the earlier ones it lists.

## Timeline

### 2026-12-11 — Ticket 01: `vital_sign_measurements` becomes `observations`
- Migration `0049_observations` renames `vital_sign_measurements` to `observations` and changes `code` from the `vital_sign_code` enum to `varchar(40)` with a foreign key to `observation_codes`. **The type change rewrites the table** under an `ACCESS EXCLUSIVE` lock. Measured on 2026-12-11 on a synthetic copy of 200,000 rows (local PostgreSQL 16, the worktree's `*_test` server): the whole migration took about 0.6 s. Production holds far fewer rows (one per vital sign of each signed record and triage), so expect well under a second.
- **Stop the old app container before the new one migrates** (stop-then-start, as spec 03 already requires for `0038`). After the rename, an old container still running would fail on every triage, signature and vital signs card, because it writes to `vital_sign_measurements`.
- **The bootstrap must load `observation_codes` before the application opens.** `observations.code` references the catalog. The migration itself inserts the ten `VITAL` codes, and `docker/bootstrap.mjs` upserts the full catalog from `src/lib/clinical/observation-codes.ts` (`syncObservationCodesFromEnv` in the `clinic-bootstrap.cjs` bundle) before clinic nº 1's bootstrap. Later spec 04 tickets add codes only through that list, so a deploy that skips the bootstrap would refuse their values with a foreign key error. The bootstrap never reactivates a code an operator deactivated.
- Plan of the "latest vital signs" read on that copy, as the app role under RLS (patient with 100 rows): `Nested Loop Anti Join` over `Index Scan using idx_observations_patient_code_measured` (`Index Cond: clinic_id = $0 AND patient_id = …`) and `Index Only Scan using idx_observations_supersedes` for the "not superseded" check. Without `idx_observations_supersedes`, the same query ran a `Hash Right Anti Join` over a sequential scan of all 200,000 rows of the clinic. That is why the migration adds this index.

### 2026-12-11 — Ticket 02: full DATASUS CID-10 catalogue
- Migration `0050_cid10_datasus_search` adds `cid10_codes.sex_restriction`, `cid10_codes.synonyms` (`text[]`, default `'{}'`), the function `cid10_search_text(description, synonyms)` and the generated `search_text` column over both (`clinical_search_fold` of the description plus the synonyms, STORED, so it **rewrites `cid10_codes`**; at migration time it holds only the previous, short catalogue), swaps the trigram index on the raw description for one on `search_text`, and adds `idx_clinical_records_clinic_professional_created` on `clinical_records` (a plain `CREATE INDEX`, which blocks writes to `clinical_records` while it builds). Additive only: an old container keeps working against it.
- **The bootstrap now loads the full catalogue (14,233 codes) as an upsert** through `syncReferenceCatalogsFromEnv` in the `clinic-bootstrap.cjs` bundle, so the image must ship the rebuilt bundle (`pnpm build:cli`) next to `docker/bootstrap.mjs` and `docker/cid-ciap-catalog.json`. It runs before the observation codes and clinic nº 1's bootstrap, in one transaction: inserts new codes, updates description, category, sex restriction and synonyms, and marks `is_active = false` the codes DATASUS no longer lists. It never deletes, so signed records keep resolving retired codes. The first deploy inserts most of the catalogue; later ones change nothing unless the JSON changed.
- **Review I10 (fixed in 0050 before it reached `develop`):** the catalogue JSON carries `synonyms` (about 120 codes: AVC, DPOC, DRGE, TDAH, burnout…) and two cited local additions DATASUS 2008 lacks, `U07.1` (COVID-19) and `A92.5` (Zika). The bootstrap upserts both, so changing a synonym later is a JSON edit and a deploy, never a migration. A database that already applied the earlier 0050 (a dev or test copy) has a different migration hash: rebuild it (the test setup does this on its own).

### 2026-12-11 — Ticket 11: prick test 2.0 and allergy verification
- Migration `0051_prick_test_and_allergy_verification` creates the `allergy_verification` enum (`CONFIRMED`, `SUSPECTED`), adds the value `INSECT` to `allergy_category` (before `OTHER`) and adds **`patient_allergies.verification`, non-null with default `CONFIRMED`**. Every existing allergy was recorded as a fact, so it becomes `CONFIRMED` through the default. On PostgreSQL 11+ a constant default is stored in the catalog, so the column does not rewrite `patient_allergies`; the `ALTER TYPE … ADD VALUE` takes only a short lock on the type. Additive only: an old container keeps inserting allergies (they take the default) and reading them.
- The migration also inserts the observation code `PRICK_WHEAL_MM` (`ALLERGY_TEST`, `QUANTITY`, `mm`, 0–100) with `ON CONFLICT DO NOTHING`, and **the bootstrap upserts the same row** from `src/lib/clinical/observation-codes.ts` (as for ticket 01). Signing an Alergologia v2 prontuário with measured wheals writes one observation per allergen with that code, so it must be in the catalog before the app opens.
- Pending clinical validation (Dra. Adalfa): the ≥ 3 mm threshold, the default panels and the antihistamine warning. They are code, not data: changing them is a new deploy, not a migration.

### 2026-12-11 — Ticket 08: lab results per analyte
- Migration `0052_lab_result_values` creates the global `observation_panels` and `observation_panel_members` tables (`SELECT` granted to `clinica_chang_app`), adds `exam_orders.external_request` (non-null, constant default `false`: no rewrite), **drops `NOT NULL` on `observations.encounter_id`** (an external result's values hang off the exam order only) and adds `chk_observations_encounter` (encounter or exam order present). Adding that CHECK scans `observations` under its lock; every existing row has an encounter, so it passes. Additive only: an old container keeps working against it.
- **The bootstrap upserts the lab codes, their default reference ranges and the panels** from `src/lib/clinical/lab-observation-codes.ts` through the same `syncObservationCodes` (ticket 01), so the image must ship the rebuilt `clinic-bootstrap.cjs` bundle. Recording a lab value refuses a code the catalog lacks.

### 2026-12-11 — Ticket 10: Ginecologia/Obstetrícia form
- Migration `0053_specialty_form_gynecology_obstetrics` drops and re-adds `chk_specialties_payload_schema_key` so a medical specialty may store `gynecology_obstetrics_v1` (the full list: `general_medicine_v1`, `allergy_immunology_v1`, `ultrasound_v1`, `gynecology_obstetrics_v1`; `psychology_v1` for psychology). Re-adding the CHECK scans `specialties` (a few rows). Additive only, but **an old container cannot open a specialty switched to Gineco**, so switch specialties only after the new image is live.
- **The bootstrap upserts the Gineco history observation codes** (`OB_*` and the other codes in `src/lib/clinical/gynecology-history-codes.ts`) through `syncObservationCodes`, as for ticket 01. Signing a Gineco prontuário writes them, so they must be in the catalog before the app opens.

### 2026-12-11 — Ticket 12: allergen immunotherapy
- Migration `0054_immunotherapy` creates four enums and the clinic tables `immunotherapy_courses`, `immunotherapy_doses` and `immunotherapy_dose_reactions`, with tenant RLS (`enable_tenant_isolation`), append-only triggers on doses and reactions, and least-privilege grants (`SELECT, INSERT, UPDATE` on courses; `SELECT, INSERT` on doses and reactions). New tables only: no lock on existing rows, and an old container keeps working against it. No bootstrap data.

### 2026-12-11 — Ticket 14: USG report engine
- No migration. **The bootstrap upserts the `ULTRASOUND` measurement codes** (`USG_*`) that the shipped exam definitions declare (`ultrasoundObservationCodeSeeds` in `src/lib/clinical/ultrasound/exam-catalog.ts`) through `syncObservationCodes`. Signing a v2 USG report with measurements writes them, so they must be in the catalog before the app opens.
- New USG prontuários start as payload v2; an old container cannot open a v2 draft, so stop it before the new one serves (stop-then-start, as for `0049`).

### 2026-12-11 — Ticket 09: Pediatria form
- Migration `0055_pediatrics_payload_schema_key` drops and re-adds `chk_specialties_payload_schema_key` with `pediatrics_v1` added to the full list (`general_medicine_v1`, `allergy_immunology_v1`, `ultrasound_v1`, `gynecology_obstetrics_v1`, `pediatrics_v1`; `psychology_v1` for psychology). Re-adding the CHECK scans `specialties` (a few rows). Switch a specialty to Pediatria only after the new image is live.
- Migration `0056_pediatric_birth_history_codes` inserts the six birth `HISTORY` codes (`BIRTH_WEIGHT`, `BIRTH_GESTATIONAL_AGE_WEEKS`, `BIRTH_GESTATIONAL_AGE_DAYS`, `APGAR_1_MIN`, `APGAR_5_MIN`, `BIRTH_DELIVERY_TYPE`) with `ON CONFLICT DO NOTHING`; **the bootstrap upserts the same rows** from `src/lib/clinical/pediatric-observation-codes.ts` and stays the source of truth. The Gineco (ticket 10), lab (08) and USG (14) codes have no such migration: they rely on the bootstrap alone.
- Signing now refuses (422) a `vital_signs.headCircumferenceCm` from the patient's second birthday on, in every specialty.

### 2026-12-11 — Ticket 13: anaphylaxis action plan document
- Migration `0057_anaphylaxis_action_plan_document_type` adds the value `ANAPHYLAXIS_ACTION_PLAN` to `clinical_document_type` (`ALTER TYPE … ADD VALUE`: a short lock on the type, no table rewrite). Additive only, but an old container's document list fails to parse a document of the new type, so issue none until the new image is live.

### 2026-12-11 — Tickets 15–18 and 14b: USG exam catalogue
- No migration. The new exam definitions (abdomen, urinary tract, pelvic, prostate, scrotal, soft tissue, neck, thyroid TI-RADS, breast BI-RADS, adnexa O-RADS, obstetric 1st trimester, 2nd/3rd trimester and morphology, venous, arterial and carotid Doppler: 21 shipped definitions) declare their `USG_*` measurement and coded-field codes, and **the bootstrap upserts them** through `syncObservationCodes`, as for ticket 14. Signing a report of a new exam type writes them, so they must be in the catalog before the app opens.

### 2026-12-11 — Ticket 19: images in the USG report
- Migration `0058_clinical_record_images` creates the clinic table `clinical_record_images` (an attachment of a prontuário with its position, caption and "include in the report" flag), with tenant RLS (`enable_tenant_isolation`), the trigger `trg_clinical_record_images_signed` that freezes the images of a `SIGNED` record (and refuses every `DELETE`, for the schema owner too), a no-truncate trigger and the grants `SELECT, INSERT, UPDATE` to `clinica_chang_app`. New table only: no lock on existing rows, no bootstrap data, and an old container keeps working against it.
- The images are ordinary `attachments` files: the deploy needs no new storage, but the attachment volume grows with the photos the doctor uploads (compressed in the browser before upload).
- **No backfill of pre-deploy USG files into `clinical_record_images`** (the signed-record trigger would have to be bypassed). They stay reachable instead: a USG v1 record lists every file of its encounter, read-only; a v2 report lists the encounter's images that are not report images under "Imagens anteriores"; and the integral export (LGPD) lists each signed record's files and prints its structured form.
- **USG v1 drafts open at the deploy keep a v1 editor** (spec D5: a draft opens with its version), so a laudo begun before the deploy is finished, not signed half-written. Nothing needs to be signed or discarded before deploying.

### 2026-12-11 — Ticket 20: acceptance gate
- No migration and no bootstrap change. The doctor's inbox gains "Valores" on a received result, served by the existing `result-values` routes.
- `src/db/seed-demo-specialties.ts` adds the Pediatria and Ginecologia e Obstetrícia specialties **to the dev seed only** (the E2E uses them). Production gets them when the clinic's administrator creates a specialty with that form in Configurações; nothing in the deploy creates them.

### 2026-12-11 — Review fixes, group A (I1, I4, I5, I12, N1)
- **All pending migrations apply in one transaction** (the node-postgres migrator wraps the whole batch), so the locks `0049` takes, including the `ACCESS EXCLUSIVE` lock on `exam_orders` while it builds `uq_exam_orders_clinic_id_id`, are held until the last migration commits. The "an old container keeps working against it" notes of `0050`–`0062` therefore do not matter at deploy time: stop-then-start (from `0049`) covers the whole batch.
- **I1:** `0056_pediatric_birth_history_codes` was empty on the integration branch (merge damage) and now holds its `INSERT … ON CONFLICT DO NOTHING` again. A database that already applied the empty file does not run it again; such a database (only `*_dev`/`*_test` ones, since spec 04 has not been deployed) gets the codes from the bootstrap.
- **I4:** `0059_clinical_record_history_base` adds `clinical_records.history_base` (nullable jsonb, no default: no rewrite). A new draft stores the history values it was prefilled with; signing writes a history value only when the doctor changed it from that base, so a stale prefill no longer reverts a newer value. Drafts created before the deploy keep `NULL` and are compared with the patient's current value, as before.
- **I5 and N1:** `0060_observation_correction_of_inactive_code` replaces `validate_observation_value()`: a row that supersedes another (a correction or a retraction) is accepted for a code deactivated after the value was recorded, and must be of the same patient and code as the row it supersedes. `0061_observation_single_correction` swaps `idx_observations_supersedes` for the partial unique index `uq_observations_supersedes` (at most one correction per row; a plain `CREATE UNIQUE INDEX`, which blocks writes to `observations` while it builds and fails if a row already has two corrections). Before the deploy, this must return no row: `SELECT clinic_id, supersedes_id FROM observations WHERE supersedes_id IS NOT NULL GROUP BY 1, 2 HAVING count(*) > 1;`
- **I12:** a new prontuário is created only in the current version of its form (422 `SPECIALTY_FORM_VERSION_MISMATCH` otherwise), and a draft update must keep the record's version. A browser tab opened before the deploy gets that 422 on its next create or autosave and must be reloaded.

### 2026-12-11 — Review nits N2–N18 (database, concurrency, security)
- Migration `0062_spec04_review_integrity`, in the same batch as the rest of spec 04 (stop-then-start):
  - **N2:** adds `UNIQUE (clinic_id, id, patient_id)` on `attachments`, `clinical_records`, `exam_orders`, `immunotherapy_courses` and `immunotherapy_doses` (each builds an index, scanning its table once), and rebuilds the composite foreign keys observation → exam order, dose → course, reaction → dose and report image → record and → attachment with `patient_id`. Re-adding a foreign key validates every existing row. Before the deploy, each of these must return no row:
    - `SELECT o.id FROM observations o JOIN exam_orders e ON e.id = o.exam_order_id WHERE o.patient_id <> e.patient_id;`
    - `SELECT d.id FROM immunotherapy_doses d JOIN immunotherapy_courses c ON c.id = d.course_id WHERE d.patient_id <> c.patient_id;`
    - `SELECT r.id FROM immunotherapy_dose_reactions r JOIN immunotherapy_doses d ON d.id = r.dose_id WHERE r.patient_id <> d.patient_id;`
    - `SELECT i.id FROM clinical_record_images i JOIN clinical_records c ON c.id = i.clinical_record_id JOIN attachments a ON a.id = i.attachment_id WHERE i.patient_id <> c.patient_id OR i.patient_id <> a.patient_id;`
  - **N2:** the app role's `UPDATE` on `immunotherapy_courses` becomes column-level (lot, concentration, phase, schedule, interval, status, `updated_at`), so it can never move a course to another patient.
  - **N4:** `clinical_record_images` gains `removed_at` and `removed_by_user_id` (nullable, no rewrite) and its position unique constraint becomes a partial unique index over the images not removed. A doctor removes an image from a draft's report; the row stays, marked, and its file stays in the chart (attachments are append-only).
  - **N3:** `prevent_signed_record_image_mutation()` reads the record's status `FOR SHARE` and refuses to un-remove an image.
- No bootstrap change, but **`syncObservationCodes` now writes only what changed (N5)** and **refuses to change the value type of a code observations already use**: a deploy whose catalog does that fails in the bootstrap, before the app opens. Ship a new code and deactivate the old one instead.
- `syncCid10Catalog` keeps deciding `is_active` from the bundled file (N6, deliberate): retire a CID-10 code in `docker/cid-ciap-catalog.json` (`active: false`), not only in the database, or the next deploy reactivates it. A draft that already holds a retired code stays savable.

### 2026-12-11 — env/03: clinical form keys as a lookup table
- Migration `0063_payload_schemas` creates the global table `payload_schemas` (`SELECT` granted to `clinica_chang_app`), inserts the six keys that exist today, drops `chk_specialties_payload_schema_key` and adds the composite foreign key `fk_specialties_payload_schema` `(payload_schema_key, record_domain) -> payload_schemas(key, record_domain)`. Validating it scans `specialties` (a few rows). Additive for an old container: it writes only keys the table holds.
- **The bootstrap syncs `payload_schemas`** from `src/lib/clinical/specialty-form-key.ts` (`syncPayloadSchemasFromEnv` in the `clinic-bootstrap.cjs` bundle) before clinic nº 1's bootstrap. A new form is a TS entry and no migration, so a deploy that skips the bootstrap would refuse a specialty switched to it with a foreign key error. The bootstrap fails, before the app opens, if a shipped key changed its record domain.
- **From `0063` on, each migration carries its own deploy note**: a `-- Deploy:` line in its header comment, checked by `src/db/__tests__/migration-deploy-notes.test.ts`. Copy it here when a checklist is assembled for a release.

### 2026-12-11 — Coolify does not populate bind mounts
- Coolify's docker-compose build pack fetches only the compose file and the `build:` contexts. **It never copies the source of a bind mount** (`./path:/target`) to the server, so Docker creates an empty directory there. The first deploy mounted `./docker/postgres/init.prod.sql` that way: `initdb` failed with `could not read from input file: Is a directory`, `clinica_chang_owner` and `clinica_chang_app` were never created, and migrate failed with `password authentication failed for user "clinica_chang_owner"`.
- Fix: the `db` service is built from `docker/postgres/Dockerfile` (`postgres:16-alpine` plus the init script). Every file a service needs goes into its image; `scripts/coolify-compose.test.ts` fails if `docker-compose.coolify.yml` bind-mounts a relative path again.
- An environment whose first initialisation already failed this way keeps an initialised volume without the roles (the init script runs only on an empty volume). If it holds no data, delete its `clinica_chang_pgdata` volume and redeploy. An instance with data is unaffected: it only gets a new `db` container from the built image.

## Migration checklist (spec 04)

| Migration | Ticket | Entry |
|---|---|---|
| `0049_observations` | 01 | Rewrites `vital_sign_measurements` as `observations`; stop-then-start; bootstrap loads `observation_codes` |
| `0050_cid10_datasus_search` | 02 | Rewrites `cid10_codes`; bootstrap loads the full catalogue with its synonyms |
| `0051_prick_test_and_allergy_verification` | 11 | Additive; bootstrap upserts `PRICK_WHEAL_MM` |
| `0052_lab_result_values` | 08 | Additive; bootstrap upserts lab codes, ranges and panels |
| `0053_specialty_form_gynecology_obstetrics` | 10 | Re-adds the specialty CHECK; switch specialties after the new image is live |
| `0054_immunotherapy` | 12 | New tables only |
| `0055_pediatrics_payload_schema_key` | 09 | Re-adds the specialty CHECK |
| `0056_pediatric_birth_history_codes` | 09 | Inserts the birth codes; bootstrap stays the source |
| `0057_anaphylaxis_action_plan_document_type` | 13 | Adds an enum value; issue no plan until the new image is live |
| `0058_clinical_record_images` | 19 | New table only |
| `0059_clinical_record_history_base` | review I4 | Adds a nullable column; no rewrite |
| `0060_observation_correction_of_inactive_code` | review I5, N1 | Replaces the observation validation function |
| `0061_observation_single_correction` | review N1 | Unique index on `supersedes_id`; run the duplicate check first |
| `0062_spec04_review_integrity` | review N2, N3, N4 | Patient-bound foreign keys, column grants on courses, image removal; run the four patient checks first |
| `0063_payload_schemas` | env/03 | Form keys become a lookup table; bootstrap syncs them before the app opens |

## Related Pages
- [Spec 03 Deploy Checklist](./spec-03-deploy-checklist.md)
- [Doctor-First Program](./doctor-first-program.md)
- [Wiki Index](../index.md)
