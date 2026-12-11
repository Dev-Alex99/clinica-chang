import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    // Migrations need the schema owner; DATABASE_URL is the app's restricted role (ticket 02/16).
    url:
      process.env.MIGRATION_DATABASE_URL ??
      process.env.DATABASE_URL ??
      "postgresql://clinica_chang:clinica_chang_dev@localhost:5432/clinica_chang_dev",
  },
  strict: true,
  verbose: true,
});
