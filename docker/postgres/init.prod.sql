-- Production PostgreSQL bootstrap for Clínica Chang
-- Database timezone is enforced as UTC; UI/PDF formatting uses America/Bahia.

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
