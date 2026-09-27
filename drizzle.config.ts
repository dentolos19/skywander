import { defineConfig } from "drizzle-kit";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) throw new Error("Set DATABASE_URL before running Drizzle Kit.");

export default defineConfig({
  schema: "src/lib/database/schema.ts",
  out: "migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: databaseUrl,
  },
});
