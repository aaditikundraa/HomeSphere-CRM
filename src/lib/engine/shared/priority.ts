/**
 * Shared engine 5 — Priority resolver.
 * When two automations want to act on the same customer in the same window:
 * 1 Safety → 2 Service recovery → 3 Retention → 4 Sales → 5 Marketing.
 */
import { db, schema } from "@/db";

export const PRIORITY_ORDER = ["safety", "service_recovery", "retention", "sales", "marketing"] as const;
export type PriorityLevel = (typeof PRIORITY_ORDER)[number];

export const LEVEL_LABEL: Record<PriorityLevel, string> = {
  safety: "1 · Safety",
  service_recovery: "2 · Service recovery",
  retention: "3 · Retention",
  sales: "4 · Sales",
  marketing: "5 · Marketing",
};

export type Claim = { key: string; level: PriorityLevel; action: string };

/** Default level for an automation key (callers can pass an explicit level, e.g. a P1 security ticket = safety). */
export function levelFor(key: string, opts: { securityCritical?: boolean } = {}): PriorityLevel {
  if (opts.securityCritical) return "safety";
  if (["V1", "V2", "V3", "V4"].includes(key)) return "service_recovery";
  if (key === "V5") return "retention";
  if (key.startsWith("S")) return "sales";
  return "marketing";
}

export function resolvePriority(claims: Claim[]): { winner: Claim; losers: Claim[]; reason: string } {
  if (!claims.length) throw new Error("resolvePriority needs at least one claim");
  const sorted = [...claims].sort((a, b) => PRIORITY_ORDER.indexOf(a.level) - PRIORITY_ORDER.indexOf(b.level));
  const winner = sorted[0];
  const losers = sorted.slice(1).filter((c) => c.key !== winner.key || c.action !== winner.action);
  const reason = losers.length
    ? `${LEVEL_LABEL[winner.level].replace(/^\d · /, "")} (${winner.key}) outranks ${[...new Set(losers.map((l) => `${LEVEL_LABEL[l.level].replace(/^\d · /, "")} (${l.key})`))].join(" and ")}`
    : `${winner.key} acts alone`;
  return { winner, losers, reason };
}

/* ───────── Logging which automation won ───────── */

export async function logPriority(now: Date, customerId: number | null, claims: Claim[]) {
  const r = resolvePriority(claims);
  await db.insert(schema.priorityLog).values({ customerId, claims, winner: `${r.winner.key} · ${r.winner.action}`, reason: r.reason, createdAt: now });
  return r;
}
