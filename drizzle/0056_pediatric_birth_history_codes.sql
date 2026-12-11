-- Spec 04, ticket 09: the birth history codes of Pediatria (HISTORY, OD5), as
-- src/lib/clinical/pediatric-observation-codes.ts ships them. The bootstrap upserts the same rows
-- (it is the source of truth); loading them here lets a prontuário of Pediatria be signed on a
-- database the bootstrap has not synced yet. Plausible ranges pending clinical validation.
INSERT INTO observation_codes (code, loinc, display_pt, category, value_type, ucum, decimals, min_plausible, max_plausible, answers)
VALUES
  ('BIRTH_WEIGHT', '8339-4', 'Peso ao nascer (g)', 'HISTORY', 'QUANTITY', 'g', 0, 200, 7000, NULL),
  ('BIRTH_GESTATIONAL_AGE_WEEKS', NULL, 'Idade gestacional ao nascer (semanas)', 'HISTORY', 'QUANTITY', 'wk', 0, 20, 45, NULL),
  ('BIRTH_GESTATIONAL_AGE_DAYS', NULL, 'Idade gestacional ao nascer (dias além das semanas)', 'HISTORY', 'QUANTITY', 'd', 0, 0, 6, NULL),
  ('APGAR_1_MIN', '9272-6', 'Apgar no 1º minuto', 'HISTORY', 'QUANTITY', '{score}', 0, 0, 10, NULL),
  ('APGAR_5_MIN', '9274-2', 'Apgar no 5º minuto', 'HISTORY', 'QUANTITY', '{score}', 0, 0, 10, NULL),
  ('BIRTH_DELIVERY_TYPE', NULL, 'Tipo de parto', 'HISTORY', 'CODED', NULL, NULL, NULL, NULL,
    '[{"code":"VAGINAL","labelPt":"Parto vaginal"},{"code":"INSTRUMENTAL","labelPt":"Parto vaginal instrumental (fórceps ou vácuo)"},{"code":"CESAREAN","labelPt":"Cesárea"}]'::jsonb)
ON CONFLICT (code) DO NOTHING;
