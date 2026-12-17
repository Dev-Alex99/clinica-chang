-- /privacidade no longer lists the clinics (it published the platform's customer list): each
-- clinic links its own notice, found by slug with locate_clinic_by_slug (0070). The listing
-- function goes, so no public surface can enumerate the clinics' slugs.
-- Deploy: none. Drops one function; until the new app serves, the old one's /privacidade answers
-- an error page (no other route calls it).
DROP FUNCTION IF EXISTS list_public_privacy_notices();
