/* Dev-only timing: set DEBUG_TIMING=1 to log how long each server action takes and how many
   database queries it ran. DEBUG_DB_LATENCY_MS adds a delay to every query, to see locally
   what a remote database would cost. Nothing here runs unless those variables are set. */
import { AsyncLocalStorage } from "node:async_hooks";

export const timingOn = () => process.env.DEBUG_TIMING === "1";

type Store = { queries: number };
const g = globalThis as unknown as { __hsTiming?: { als: AsyncLocalStorage<Store>; total: number } };
const state = () => (g.__hsTiming ??= { als: new AsyncLocalStorage<Store>(), total: 0 });

/** Called by the database client for every query. */
export function countQuery() {
  const s = state();
  s.total++;
  const st = s.als.getStore();
  if (st) st.queries++;
}

/** Total queries run by this server process (for the dev-only /api/debug/timing route). */
export const totalQueries = () => state().total;

/** Runs fn and, with DEBUG_TIMING=1, logs its duration and query count. */
export async function timed<T>(label: string, fn: () => Promise<T>): Promise<T> {
  if (!timingOn()) return fn();
  const store: Store = { queries: 0 };
  const t0 = performance.now();
  try {
    return await state().als.run(store, fn);
  } finally {
    console.log(`[timing] ${label} ${Math.round(performance.now() - t0)}ms ${store.queries}q`);
  }
}
