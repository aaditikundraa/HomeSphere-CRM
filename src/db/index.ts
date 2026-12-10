import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";
import { countQuery, timingOn } from "@/lib/timing";

/**
 * Two connection strings:
 * - DATABASE_URL: what the app uses at runtime. On Vercel point it at the Supabase *transaction pooler*
 *   (port 6543), which hands each query a pooled server connection, so many short-lived lambdas don't
 *   exhaust Postgres connections.
 * - DIRECT_URL (optional): the direct / session connection (port 5432), used only by scripts/setup.ts for
 *   migrations, which need a real session. Falls back to DATABASE_URL.
 */
export function databaseUrl() {
  const direct = process.env.HS_USE_DIRECT_URL === "1" ? process.env.DIRECT_URL : undefined;
  return direct || process.env.DATABASE_URL;
}

function makePool() {
  const url = databaseUrl();
  if (!url) throw new Error("DATABASE_URL is not set");
  const isLocal = /localhost|127\.0\.0\.1/.test(url);
  const serverless = !!process.env.VERCEL;
  const pool = new Pool({
    connectionString: stripParams(url),
    ssl: isLocal ? false : { rejectUnauthorized: false },
    // One connection per lambda instance: the transaction pooler does the multiplexing. Queries a page
    // starts together simply queue on it, which costs ~1-2 ms each inside the same region.
    max: serverless ? 1 : 10,
    // Release idle connections quickly: a frozen lambda's sockets are dropped by the pooler anyway.
    idleTimeoutMillis: serverless ? 5_000 : 10_000,
    connectionTimeoutMillis: 15_000,
    keepAlive: true,
    // Unnamed queries only (drizzle never names them), so nothing is prepared on a pooled connection.
  });
  if (timingOn()) instrument(pool);
  return pool;
}

// DEBUG_TIMING only: count every query, optionally adding DEBUG_DB_LATENCY_MS per round trip.
function instrument(pool: Pool) {
  const delay = Number(process.env.DEBUG_DB_LATENCY_MS ?? 0);
  const wrap = (target: { query: (...a: unknown[]) => unknown }) => {
    const orig = target.query.bind(target);
    target.query = ((...args: unknown[]) => {
      countQuery();
      if (!delay) return orig(...args);
      return new Promise((r) => setTimeout(r, delay)).then(() => orig(...args));
    }) as typeof target.query;
  };
  pool.on("connect", (client) => wrap(client as unknown as { query: (...a: unknown[]) => unknown }));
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
