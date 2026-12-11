-- Hands an already deployed database to the schema owner role (spec 02, ticket 13; docs/09).
--
-- Run it ONCE per instance, as the PostgreSQL superuser (POSTGRES_USER), connected to the
-- application database, BEFORE deploying the version whose MIGRATION_DATABASE_URL logs in as
-- clinica_chang_owner. It can run again safely: each step skips what is already done.
--
-- Until now a superuser applied the migrations, so it owns every table and routine. From now on
-- clinica_chang_owner applies them: no superuser, BYPASSRLS so the SECURITY DEFINER locators and
-- list_user_clinics see clinic rows under FORCE ROW LEVEL SECURITY, and CREATEROLE to manage the
-- application role (clinica_chang_app) that the migrations create.
--
-- It sets no password: the operator sets one afterwards with `\password clinica_chang_owner`.

-- 1. The owner role.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clinica_chang_owner') THEN
    CREATE ROLE clinica_chang_owner NOLOGIN NOSUPERUSER NOCREATEDB CREATEROLE BYPASSRLS;
  END IF;
END
$$;
ALTER ROLE clinica_chang_owner NOSUPERUSER NOCREATEDB CREATEROLE BYPASSRLS;

-- 2. The owner manages the application role (docker/migrate.mjs sets its password). When the
--    role does not exist yet, migration 0009 creates it as the owner, which then administers it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clinica_chang_app') THEN
    GRANT clinica_chang_app TO clinica_chang_owner WITH ADMIN OPTION, INHERIT FALSE, SET FALSE;
  END IF;
END
$$;

-- 3. The database, and with it the right to create schemas and the trusted extensions.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I OWNER TO clinica_chang_owner', current_database());
END
$$;

-- 4. The schemas, their relations, routines and types. Objects of an extension (pg_trgm in
--    public) stay with the extension. ALTER TABLE also moves the indexes and the sequences owned
--    by a column, and keeps the grants already made, now granted by the owner.
DO $$
DECLARE
  item record;
  owner_oid oid := 'clinica_chang_owner'::regrole;
BEGIN
  FOR item IN
    SELECT n.nspname
    FROM pg_namespace n
    WHERE n.nspname IN ('public', 'drizzle')
      AND n.nspowner NOT IN (owner_oid, 'pg_database_owner'::regrole)
  LOOP
    EXECUTE format('ALTER SCHEMA %I OWNER TO clinica_chang_owner', item.nspname);
  END LOOP;

  FOR item IN
    SELECT n.nspname, c.relname, c.relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('public', 'drizzle')
      AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
      AND c.relowner <> owner_oid
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('e', 'a', 'i')
      )
  LOOP
    EXECUTE format(
      'ALTER %s %I.%I OWNER TO clinica_chang_owner',
      CASE item.relkind
        WHEN 'v' THEN 'VIEW'
        WHEN 'm' THEN 'MATERIALIZED VIEW'
        WHEN 'S' THEN 'SEQUENCE'
        WHEN 'f' THEN 'FOREIGN TABLE'
        ELSE 'TABLE'
      END,
      item.nspname,
      item.relname
    );
  END LOOP;

  FOR item IN
    SELECT p.oid::regprocedure AS routine
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'drizzle')
      AND p.proowner <> owner_oid
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
      )
  LOOP
    EXECUTE format('ALTER ROUTINE %s OWNER TO clinica_chang_owner', item.routine);
  END LOOP;

  FOR item IN
    SELECT t.oid::regtype AS type_name, t.typtype
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname IN ('public', 'drizzle')
      AND t.typtype IN ('e', 'd', 'r', 'm')
      AND t.typowner <> owner_oid
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e'
      )
  LOOP
    EXECUTE format(
      'ALTER %s %s OWNER TO clinica_chang_owner',
      CASE item.typtype WHEN 'd' THEN 'DOMAIN' ELSE 'TYPE' END,
      item.type_name
    );
  END LOOP;
END
$$;

-- 5. Default privileges move to the owner: the objects the next migrations create get what the
--    objects the superuser created got. Migration 0033 then revokes them as the owner (FOR ROLE
--    clinica_chang_owner), which it could not do for a superuser's.
DO $$
DECLARE
  item record;
  scope text;
  objects text;
  grantee text;
BEGIN
  FOR item IN
    SELECT pg_get_userbyid(d.defaclrole) AS grantor, n.nspname AS schema_name,
           d.defaclobjtype AS object_type, acl.grantee AS grantee_oid, acl.privilege_type
    FROM pg_default_acl d
    LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
    CROSS JOIN LATERAL aclexplode(d.defaclacl) AS acl
    WHERE d.defaclrole <> 'clinica_chang_owner'::regrole
      AND acl.grantee <> d.defaclrole
  LOOP
    scope := CASE WHEN item.schema_name IS NULL THEN '' ELSE format('IN SCHEMA %I', item.schema_name) END;
    objects := CASE item.object_type
      WHEN 'r' THEN 'TABLES'
      WHEN 'S' THEN 'SEQUENCES'
      WHEN 'f' THEN 'FUNCTIONS'
      WHEN 'T' THEN 'TYPES'
      WHEN 'n' THEN 'SCHEMAS'
    END;
    grantee := CASE WHEN item.grantee_oid = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(item.grantee_oid)) END;
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE clinica_chang_owner %s GRANT %s ON %s TO %s',
      scope, item.privilege_type, objects, grantee
    );
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I %s REVOKE %s ON %s FROM %s',
      item.grantor, scope, item.privilege_type, objects, grantee
    );
  END LOOP;
END
$$;
