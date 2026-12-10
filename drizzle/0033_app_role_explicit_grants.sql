-- Least privilege for clinica_chang_app (spec 02, ticket 15).
--
-- 1. No default privileges: 0009 made every future table and sequence writable by the app role.
--    From now on each migration that creates a table grants the app role exactly what it needs,
--    and src/test/app-role-privileges.ts lists it. The loop revokes the defaults whichever role
--    granted them (the migration owner of the time), so it also holds after the owner changes.
DO $$
DECLARE
  entry record;
BEGIN
  FOR entry IN
    SELECT DISTINCT pg_get_userbyid(d.defaclrole) AS grantor,
           n.nspname AS schema_name,
           d.defaclobjtype AS object_type
    FROM pg_default_acl d
    LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
    CROSS JOIN LATERAL aclexplode(d.defaclacl) AS acl
    WHERE acl.grantee = 'clinica_chang_app'::regrole
  LOOP
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I %s REVOKE ALL ON %s FROM clinica_chang_app',
      entry.grantor,
      CASE WHEN entry.schema_name IS NULL THEN '' ELSE format('IN SCHEMA %I', entry.schema_name) END,
      CASE entry.object_type
        WHEN 'r' THEN 'TABLES'
        WHEN 'S' THEN 'SEQUENCES'
        WHEN 'f' THEN 'FUNCTIONS'
        WHEN 'T' THEN 'TYPES'
        WHEN 'n' THEN 'SCHEMAS'
      END
    );
  END LOOP;
END
$$;
--> statement-breakpoint
-- 2. CID-10 and CIAP-2 are global catalogues: only migrations change them.
REVOKE ALL ON cid10_codes, ciap2_codes FROM clinica_chang_app;
--> statement-breakpoint
GRANT SELECT ON cid10_codes, ciap2_codes TO clinica_chang_app;
