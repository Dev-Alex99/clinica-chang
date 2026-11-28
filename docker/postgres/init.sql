-- Local development and test database bootstrap for Clínica Chang
-- Database timezone is enforced as UTC; UI/PDF formatting uses America/Bahia.

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

SELECT 'CREATE DATABASE clinica_chang_test'
WHERE NOT EXISTS (
  SELECT FROM pg_database WHERE datname = 'clinica_chang_test'
)\gexec

\connect clinica_chang_test

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
