import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

export function getDatabase() {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required to connect to Postgres.");
  return drizzle({ client: postgres(databaseUrl, { prepare: false, max: 1 }) });
}
