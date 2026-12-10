import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

function makePool() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const isLocal = /localhost|127\.0\.0\.1/.test(url);
  return new Pool({
    connectionString: stripParams(url),
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: process.env.VERCEL ? 3 : 10,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
  });
}

// Removes sslmode and channel_binding cleanly (Neon adds both), keeping the database name intact.
function stripParams(url: string) {
  const u = new URL(url);
  u.searchParams.delete("sslmode");
  u.searchParams.delete("channel_binding");
  return u.toString();
}

const g = globalThis as unknown as { __hsPool?: Pool };
const realPool = () => g.__hsPool ?? (g.__hsPool = makePool());

// The pool is created on first use, not on import, so `next build` can load pages without DATABASE_URL.
// The proxy keeps Pool's prototype so drizzle still recognises it as a pool.
export const pool: Pool = new Proxy(Object.create(Pool.prototype) as Pool, {
  get(_t, prop) {
    const p = realPool();
    const v = Reflect.get(p, prop, p);
    return typeof v === "function" ? v.bind(p) : v;
  },
});
type DB = ReturnType<typeof drizzle<typeof schema>>;
const gd = globalThis as unknown as { __hsDb?: DB };
const realDb = () => gd.__hsDb ?? (gd.__hsDb = drizzle(realPool(), { schema }));
// Also created on first use: drizzle() inspects its client as soon as it is called.
export const db: DB = new Proxy({} as DB, {
  get(_t, prop) {
    const d = realDb();
    const v = Reflect.get(d, prop, d);
    return typeof v === "function" ? v.bind(d) : v;
  },
});
export { schema };
