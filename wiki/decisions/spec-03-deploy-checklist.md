# Spec 03 Deploy Checklist (doctor-first workspace)

Steps the production deploy must include once `integ/03-doctor-first` reaches `main`. These come on top of the [Spec 01 Deploy Checklist](./spec-01-deploy-checklist.md) and the [Spec 02 Deploy Checklist](./spec-02-deploy-checklist.md).

## Timeline

### 2026-12-11 — Items collected from the spec 03 review
- On 2026-12-11, review finding N9 noted that migration `0038_vital_sign_measurements` copies the vital signs of the records that are SIGNED when it runs into `vital_sign_measurements`. Migrations run when the new container starts, while the old one still serves. A record the old app signs in that window keeps its vitals only in the JSON snapshot, so trends and "últimos sinais vitais" miss them. **This deploy must stop the old app container before the new one migrates** (a stop-then-start deploy, as spec 01 already requires for `0014`). No migration can close the window itself, since the old app keeps signing after any migration of the same release.
- If a rolling deploy happened anyway, re-run the `INSERT … SELECT` of `0038` restricted to records with no measurement (`NOT EXISTS` on `vital_sign_measurements.clinical_record_id`), as the owner role, once the old container is gone.

## Related Pages
- [Spec 01 Deploy Checklist](./spec-01-deploy-checklist.md)
- [Spec 02 Deploy Checklist](./spec-02-deploy-checklist.md)
- [Doctor-First Program](./doctor-first-program.md)
- [Wiki Index](../index.md)
