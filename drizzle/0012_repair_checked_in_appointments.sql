-- Repair (A7): appointments left in CHECKED_IN after their encounter ended.
-- Each one takes the status its encounter implies (FINISHED -> COMPLETED, CANCELLED -> CANCELLED,
-- NO_SHOW -> NO_SHOW) and gets an append-only APPOINTMENT_STATUS_CHANGE audit row with
-- metadata.source = 'ENCOUNTER_SYNC'. Idempotent: only rows still in CHECKED_IN are touched.
WITH "repaired" AS (
	UPDATE "appointments" AS a
	SET
		"status" = CASE e."status"
			WHEN 'FINISHED' THEN 'COMPLETED'::"appointment_status"
			WHEN 'CANCELLED' THEN 'CANCELLED'::"appointment_status"
			ELSE 'NO_SHOW'::"appointment_status"
		END,
		"version" = a."version" + 1,
		"updated_at" = now()
	FROM "encounters" AS e
	WHERE e."appointment_id" = a."id"
		AND a."status" = 'CHECKED_IN'
		AND e."status" IN ('FINISHED', 'CANCELLED', 'NO_SHOW')
	RETURNING a."id", a."patient_id", a."status", a."version", e."id" AS "encounter_id"
)
INSERT INTO "audit_logs" ("id", "actor_id", "actor_role", "action", "resource_type", "resource_id", "patient_id", "metadata")
SELECT
	gen_random_uuid(),
	NULL,
	'SYSTEM',
	'APPOINTMENT_STATUS_CHANGE',
	'appointment',
	r."id",
	r."patient_id",
	jsonb_build_object(
		'source', 'ENCOUNTER_SYNC',
		'migration', '0012_repair_checked_in_appointments',
		'encounterId', r."encounter_id",
		'previousStatus', 'CHECKED_IN',
		'nextStatus', r."status",
		'version', r."version"
	)
FROM "repaired" AS r;
