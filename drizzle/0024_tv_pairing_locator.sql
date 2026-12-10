-- Custom SQL migration: TV pairing per clinic. Spec 02, ticket 05 (D10, D11).
-- A pairing request now lives in the global tv_pairing_requests until a clinic claims it, so the
-- pending rows of tv_display_devices (which belong to no clinic yet) move there. Expired ones are
-- dropped: the TV asks for a new code on its next poll.
INSERT INTO tv_pairing_requests (id, pairing_code, device_token_hash, expires_at, created_at)
SELECT id, pairing_code, device_token_hash, pairing_expires_at, created_at
FROM tv_display_devices
WHERE status = 'PENDING'
  AND pairing_code IS NOT NULL
  AND pairing_expires_at > now();
--> statement-breakpoint
DELETE FROM tv_display_devices WHERE status = 'PENDING';
--> statement-breakpoint

-- The clinic of a paired (or revoked) TV, from the hash of its device cookie. SECURITY DEFINER
-- because the TV has no session and tv_display_devices is under RLS. It returns only the
-- clinic_id, and only while the clinic is ACTIVE; the caller then reads the device under RLS.
CREATE FUNCTION locate_clinic_by_tv_device_token(token_hash bpchar)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT d.clinic_id
  FROM tv_display_devices d
  JOIN clinics c ON c.id = d.clinic_id
  WHERE d.device_token_hash = token_hash
    AND c.status = 'ACTIVE';
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION locate_clinic_by_tv_device_token(bpchar) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION locate_clinic_by_tv_device_token(bpchar) TO clinica_chang_app;
