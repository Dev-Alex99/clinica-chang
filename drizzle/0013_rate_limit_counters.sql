CREATE TABLE "rate_limit_counters" (
	"key_hash" char(64) NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"hits" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "rate_limit_counters_key_hash_window_start_pk" PRIMARY KEY("key_hash","window_start")
);
--> statement-breakpoint
CREATE INDEX "idx_rate_limit_counters_expires_at" ON "rate_limit_counters" USING btree ("expires_at");