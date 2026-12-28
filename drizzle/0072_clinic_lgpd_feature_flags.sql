-- docs/legal ticket 10 (2026-12-28): move waiting-room TV full names and clinical voice dictation
-- from global environment variables to audited per-clinic LGPD opt-in flags (default false).
-- Deploy: none. Adds two boolean NOT NULL DEFAULT false columns on the small clinics table
-- (metadata-only in PostgreSQL 16). Old env vars TV_SHOW_FULL_NAMES and VOICE_DICTATION_ENABLED
-- are ignored once the new app starts; clinics opt in explicitly in Configurações.
ALTER TABLE "clinics" ADD COLUMN "tv_show_full_names_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clinics" ADD COLUMN "voice_dictation_enabled" boolean DEFAULT false NOT NULL;