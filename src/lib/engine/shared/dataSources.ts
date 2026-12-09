/**
 * The seven source systems feeding the Customer 360 (Part B data flow), and the staleness rules:
 * telemetry silent > 7 days → health "stale"; billing data older than 24 h → renewal automation pauses.
 */
import { desc, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/db";

export type SourceDef = { key: string; name: string; identifier: string; rhythm: string; mode: "event" | "batch"; staleAfterH: number; feeds: string };

export const SOURCES: SourceDef[] = [
  { key: "web", name: "Website & app analytics", identifier: "Cookie ID / app ID → HS-ID", rhythm: "Real time (every page view)", mode: "event", staleAfterH: 24, feeds: "Engagement, pages viewed, downloads" },
  { key: "whatsapp", name: "WhatsApp Business", identifier: "Verified mobile (E.164)", rhythm: "Real time (every message)", mode: "event", staleAfterH: 24, feeds: "Identity, consent, conversations" },
  { key: "crm", name: "CRM (leads & deals)", identifier: "HS-ID · lead ref", rhythm: "Real time (every change)", mode: "event", staleAfterH: 24, feeds: "Scores, stage, owner, hand-offs" },
  { key: "service", name: "Service desk", identifier: "Ticket ID + HS-ID", rhythm: "Real time (every ticket update)", mode: "event", staleAfterH: 24, feeds: "Tickets, complaints, holds, case notes" },
  { key: "telemetry", name: "Device telemetry platform", identifier: "Device ID → HS-ID", rhythm: "Heartbeat every 15 min, daily roll-up", mode: "event", staleAfterH: 7 * 24, feeds: "Usage, device status, battery" },
  { key: "billing", name: "Billing system", identifier: "Account number → HS-ID", rhythm: "Nightly batch", mode: "batch", staleAfterH: 24, feeds: "Spend, Care / AMC status, renewal dates" },
  { key: "survey", name: "Survey tool", identifier: "Response ID + mobile", rhythm: "Event (on answer), daily export", mode: "event", staleAfterH: 72, feeds: "CSAT (1–5), NPS" },
];
export const SOURCE_BY_KEY = Object.fromEntries(SOURCES.map((s) => [s.key, s])) as Record<string, SourceDef>;

export async function recordSourceEvent(now: Date, source: string, identifier: string, type: string, customerId: number | null = null) {
  await db.insert(schema.sourceEvents).values({ source, identifier, type, customerId, createdAt: now });
}

/** Nightly batch feeds (billing) and the telemetry roll-up run with the daily automations unless paused for the demo. */
export async function syncBatchSources(now: Date) {
  const paused = await db.select().from(schema.settings).where(eq(schema.settings.key, "billing_feed_paused"));
  const rows: (typeof schema.sourceEvents.$inferInsert)[] = [{ source: "telemetry", identifier: "daily roll-up", type: "heartbeat_rollup", createdAt: now }];
  if (paused[0]?.value !== "true") rows.push({ source: "billing", identifier: "nightly batch", type: "billing_batch", createdAt: now });
  await db.insert(schema.sourceEvents).values(rows);
  // Online devices report in; offline devices stay silent (that is what makes telemetry stale).
  await db.update(schema.devices).set({ lastSeenAt: now }).where(eq(schema.devices.status, "online"));
}

export async function lastUpdate(source: string): Promise<Date | null> {
  const [row] = await db.select({ at: schema.sourceEvents.createdAt }).from(schema.sourceEvents).where(eq(schema.sourceEvents.source, source)).orderBy(desc(schema.sourceEvents.createdAt)).limit(1);
  return row?.at ?? null;
}

export async function billingFresh(now: Date) {
  const at = await lastUpdate("billing");
  const ageH = at ? (now.getTime() - at.getTime()) / 3600_000 : Infinity;
  return { fresh: ageH <= 24, ageH, at };
}

export async function sourceStats(now: Date) {
  const rows = await db
    .select({ source: schema.sourceEvents.source, n: sql<number>`count(*)::int`, last: sql<Date>`max(${schema.sourceEvents.createdAt})` })
    .from(schema.sourceEvents)
    .groupBy(schema.sourceEvents.source);
  const m = new Map(rows.map((r) => [r.source, r]));
  return SOURCES.map((s) => {
    const r = m.get(s.key);
    const last = r?.last ? new Date(r.last) : null;
    const ageH = last ? (now.getTime() - last.getTime()) / 3600_000 : null;
    return { ...s, events: Number(r?.n ?? 0), last, ageH, stale: ageH == null || ageH > s.staleAfterH };
  });
}

/** One UPDATE for every customer's health (plus a history row when the score changed). */
export async function writeHealth(now: Date, rows: { id: number; score: number; reasons: string[]; stale: boolean; changed: boolean }[]) {
  if (!rows.length) return;
  for (let i = 0; i < rows.length; i += 1000) {
    const chunk = rows.slice(i, i + 1000);
    await pool.query(
      `update customers c set health = v.h, health_reasons = v.r::jsonb, health_stale = v.s, health_updated_at = $5
       from (select unnest($1::int[]) as id, unnest($2::int[]) as h, unnest($3::text[]) as r, unnest($4::bool[]) as s) v
       where c.id = v.id`,
      [chunk.map((r) => r.id), chunk.map((r) => r.score), chunk.map((r) => JSON.stringify(r.reasons)), chunk.map((r) => r.stale), now],
    );
  }
  const hist = rows.filter((r) => r.changed).map((r) => ({ customerId: r.id, score: r.score, reasons: r.reasons, stale: r.stale, createdAt: now }));
  for (let i = 0; i < hist.length; i += 400) await db.insert(schema.healthScores).values(hist.slice(i, i + 400));
}

export async function setBillingPaused(paused: boolean) {
  await db.insert(schema.settings).values({ key: "billing_feed_paused", value: String(paused) }).onConflictDoUpdate({ target: schema.settings.key, set: { value: String(paused) } });
}
