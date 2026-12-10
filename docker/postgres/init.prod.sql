-- Production PostgreSQL bootstrap for Clínica Chang
-- Database timezone is enforced as UTC; UI/PDF formatting uses America/Bahia.
-- Runs once, as the superuser, when the data volume is empty (an instance created before
-- ticket 13 is adopted with docker/postgres/adopt-owner-role.sql instead; see docs/09).

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- The schema owner (spec 02, ticket 13): docker/migrate.mjs logs in as it to apply the
-- migrations, so it owns every table and routine. No superuser; BYPASSRLS so the SECURITY DEFINER
-- locators see clinic rows under FORCE ROW LEVEL SECURITY; CREATEROLE to create and manage the
-- application role (clinica_chang_app). Without OWNER_DB_PASSWORD the statement fails and so does
-- the initialisation.
\getenv owner_password OWNER_DB_PASSWORD
\getenv database_name POSTGRES_DB
CREATE ROLE clinica_chang_owner LOGIN NOSUPERUSER NOCREATEDB CREATEROLE BYPASSRLS PASSWORD :'owner_password';
ALTER DATABASE :"database_name" OWNER TO clinica_chang_owner;
