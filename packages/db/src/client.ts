import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";

let cached: PostgresJsDatabase<typeof schema> | null = null;

export type Database = PostgresJsDatabase<typeof schema>;

export function getDb(): Database {
  if (cached) return cached;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  const client = postgres(url, { prepare: false });
  cached = drizzle(client, { schema });
  return cached;
}
