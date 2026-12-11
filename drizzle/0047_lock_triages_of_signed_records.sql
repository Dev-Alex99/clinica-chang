-- Custom SQL (review I4): signing a record now freezes its encounter's triage. A record signed before
-- this release, while its consultation had not started, left the triage editable, so a later edit
-- could supersede the vital signs the record signed. Freeze those triages as of their signature.
-- Runs as the schema owner (BYPASSRLS); the 0042 trigger allows the update of an unlocked triage.
UPDATE encounter_triages AS triage
   SET locked_at = signed.signed_at
  FROM (
    SELECT record.clinic_id, record.encounter_id, coalesce(min(record.signed_at), now()) AS signed_at
      FROM clinical_records AS record
     WHERE record.status = 'SIGNED'
     GROUP BY record.clinic_id, record.encounter_id
  ) AS signed
 WHERE triage.locked_at IS NULL
   AND triage.clinic_id = signed.clinic_id
   AND triage.encounter_id = signed.encounter_id;
