import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      "postgresql://clinica_chang:clinica_chang_dev@localhost:5432/clinica_chang_dev",
  },
  strict: true,
  verbose: true,
});
