import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

function makePool() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const isLocal = /localhost|127\.0\.0\.1/.test(url);
  return new Pool({
    connectionString: url.replace(/[?&]sslmode=[^&]+/, ""),
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: process.env.VERCEL ? 3 : 10,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
  });
}

const g = globalThis as unknown as { __hsPool?: Pool };
export const pool = g.__hsPool ?? (g.__hsPool = makePool());
export const db = drizzle(pool, { schema });
export { schema };
