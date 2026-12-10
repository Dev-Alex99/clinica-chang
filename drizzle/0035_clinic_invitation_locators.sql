-- Custom SQL migration: invitations to join a clinic (spec 02, ticket 14). clinic_invitations is a
-- clinic table like any other: canonical tenant policies, so a clinic sees only its own invitations.
CALL enable_tenant_isolation('clinic_invitations');
--> statement-breakpoint

-- Least privilege (0033): the app role creates, reads, accepts (UPDATE) and replaces (DELETE) a
-- clinic's pending invitations; listed in src/test/app-role-privileges.ts.
GRANT SELECT, INSERT, UPDATE, DELETE ON clinic_invitations TO clinica_chang_app;
--> statement-breakpoint

-- The account accepting a code does not know which clinic issued it, so this SECURITY DEFINER
-- locator maps the code's hash to that clinic, as the public token locators do (0027). It returns
-- only the clinic id, only for a code not yet accepted, and only in an ACTIVE clinic. The service
-- then reads the invitation in that clinic's TenantScope and checks expiry and the account there.
CREATE FUNCTION locate_clinic_by_invitation_code(target_code_hash bpchar)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT i.clinic_id
  FROM clinic_invitations i
  JOIN clinics c ON c.id = i.clinic_id
  WHERE i.code_hash = target_code_hash
    AND i.accepted_at IS NULL
    AND c.status = 'ACTIVE';
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION locate_clinic_by_invitation_code(bpchar) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION locate_clinic_by_invitation_code(bpchar) TO clinica_chang_app;
--> statement-breakpoint

-- Whether an account has an invitation it can still accept, at `at_time`. An account without any
-- clinic may sign in only to accept one (a new account created by an invitation). Only a boolean.
CREATE FUNCTION account_has_pending_invitation(target_user_id uuid, at_time timestamptz)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM clinic_invitations i
    JOIN clinics c ON c.id = i.clinic_id
    JOIN users u ON lower(u.email) = i.email
    WHERE u.id = target_user_id
      AND i.accepted_at IS NULL
      AND i.expires_at > at_time
      AND c.status = 'ACTIVE'
  );
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION account_has_pending_invitation(uuid, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION account_has_pending_invitation(uuid, timestamptz) TO clinica_chang_app;
