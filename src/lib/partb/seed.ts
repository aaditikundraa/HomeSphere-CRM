/**
 * Idempotent Part B data: safe to run on every deploy (scripts/setup.ts) and after "Reset demo data".
 * Running it twice creates no duplicates.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { healthInputFrom, healthScore } from "@/lib/engine/shared/health";
import { writeHealth } from "@/lib/engine/shared/dataSources";
import { db, pool, schema } from "@/db";
import { DAY, PARTB_REPS } from "./fixtures";

export async function ensurePartB(now = new Date()) {
  // 1 · Every existing person gets an HS-ID and identity rows (mobile = person key).
  await pool.query(`update customers set hs_id = 'HS-' || (100000 + id) where hs_id is null`);
  await pool.query(
    `insert into identities (customer_id, kind, value, verified, source, created_at)
     select c.id, 'mobile', c.phone, c.status = 'customer', 'CRM backfill', c.created_at from customers c
     where not exists (select 1 from identities i where i.customer_id = c.id and i.kind = 'mobile')`,
  );
  await pool.query(
    `insert into identities (customer_id, kind, value, verified, source, created_at)
     select c.id, 'email', lower(c.email), false, 'CRM backfill', c.created_at from customers c
     where not exists (select 1 from identities i where i.customer_id = c.id and i.kind = 'email')`,
  );

  // 2 · The two Delhi NCR field reps of Scenario A (Part B pool — never used for Part A leads).
  for (const r of PARTB_REPS) {
    const [exists] = await db.select().from(schema.reps).where(and(eq(schema.reps.name, r.name), eq(schema.reps.pool, "partb")));
    if (!exists)
      await db.insert(schema.reps).values({ name: r.name, role: r.role, city: r.city, expertise: r.expertise, conversionRate: r.conversionRate, capacity: r.capacity, maxDealValue: r.maxDealValue, industries: ["residential"], pool: "partb", openDealsSnapshot: r.openDealsSnapshot });
  }

  // 3 · A week of events from the seven source systems (data-flow page), only once.
  const [{ n }] = (await pool.query(`select count(*)::int as n from source_events`)).rows;
  if (n === 0) {
    const plan: [string, string, string, number][] = [
      ["web", "cookie", "page_view", 140],
      ["whatsapp", "mobile", "message", 52],
      ["crm", "hs_id", "record_update", 88],
      ["service", "ticket", "ticket_update", 34],
      ["telemetry", "device", "heartbeat_rollup", 7],
      ["billing", "account", "billing_batch", 7],
      ["survey", "response", "survey_answer", 14],
    ];
    const rows: (typeof schema.sourceEvents.$inferInsert)[] = [];
    for (const [source, idk, type, count] of plan) {
      for (let i = 0; i < count; i++) {
        const daysAgo = count <= 7 ? i : (i * 7) / count;
        rows.push({ source, identifier: `${idk}`, type, createdAt: new Date(now.getTime() - daysAgo * DAY - (count <= 7 ? 2 * 3600_000 : 0)) });
      }
    }
    for (let i = 0; i < rows.length; i += 400) await db.insert(schema.sourceEvents).values(rows.slice(i, i + 400));
  }

  // 4 · Two possible duplicates waiting for a CRM admin (merge-review page).
  await ensureReviewExample(now, "review-email", "Meera Iyer", "M. Iyer", (c) => ({ email: c.email, phone: "+919845011102" }), "email", (c) => `Same email ${c.email} but no verified mobile in common`);
  await ensureReviewExample(now, "review-namecity", "Amit Shah", "Amit Shah", () => ({ email: "amit.shah.pune@example.com", phone: "+919822011104" }), "name_city", (c) => `Same name "${c.name}" and city ${c.city}`);

  // 5 · A first health score for every customer.
  await backfillHealth(now);
}

/** First health score for customers that have none yet, so the gate has something to read before the first daily run. */
export async function backfillHealth(now: Date) {
  const cs = await db.select().from(schema.customers).where(and(eq(schema.customers.status, "customer"), isNull(schema.customers.health)));
  if (!cs.length) return;
  const ids = cs.map((c) => c.id);
  const [tickets, devices] = await Promise.all([
    db.select({ customerId: schema.tickets.customerId, createdAt: schema.tickets.createdAt, isComplaint: schema.tickets.isComplaint, sentiment: schema.tickets.sentiment }).from(schema.tickets).where(inArray(schema.tickets.customerId, ids)),
    db.select({ customerId: schema.devices.customerId, status: schema.devices.status, lastSeenAt: schema.devices.lastSeenAt }).from(schema.devices).where(inArray(schema.devices.customerId, ids)),
  ]);
  await writeHealth(
    now,
    cs.map((c) => {
      const h = healthScore(healthInputFrom(c, tickets.filter((t) => t.customerId === c.id), devices.filter((d) => d.customerId === c.id), now), now);
      return { id: c.id, score: h.score, reasons: h.reasons, stale: h.stale, changed: true };
    }),
  );
}

async function ensureReviewExample(
  now: Date,
  key: string,
  originalName: string,
  dupName: string,
  contact: (c: typeof schema.customers.$inferSelect) => { email: string; phone: string },
  matchType: "email" | "name_city",
  evidence: (c: typeof schema.customers.$inferSelect) => string,
) {
  const [dup] = await db.select().from(schema.customers).where(eq(schema.customers.partbKey, key));
  if (dup) return;
  const [orig] = await db.select().from(schema.customers).where(and(eq(schema.customers.name, originalName), isNull(schema.customers.partbKey)));
  if (!orig) return;
  const { email, phone } = contact(orig);
  const [c] = await db
    .insert(schema.customers)
    .values({ name: dupName, email, phone, city: orig.city, segment: orig.segment, propertyType: orig.propertyType, status: "prospect", partbKey: key, createdAt: new Date(now.getTime() - 2 * DAY) })
    .returning();
  await db.update(schema.customers).set({ hsId: `HS-${100000 + c.id}` }).where(eq(schema.customers.id, c.id));
  await db.insert(schema.identities).values([
    { customerId: c.id, kind: "mobile", value: phone, verified: false, source: "Exhibition form", createdAt: c.createdAt },
    { customerId: c.id, kind: "email", value: email, verified: false, source: "Exhibition form", createdAt: c.createdAt },
  ]);
  await db.insert(schema.mergeReviews).values({ survivorId: orig.id, candidateId: c.id, matchType, evidence: evidence(orig), createdAt: now });
}
