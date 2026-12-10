/**
 * Shared engine 1 — Identity & Customer 360.
 * The person key is the verified mobile in E.164. Every person gets an HS-ID at first contact; every channel
 * writes to it. Email is never the key (one person can have many). Same verified mobile → automatic merge;
 * email-only or name + city → merge_review queue. Every merge is logged with before/after and can be undone.
 */
import { and, eq, inArray, ne, notInArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { MergeMoved, MergeSnapshot } from "@/db/schema";
import { logActivity, notify, type Ctx } from "@/lib/core";

type Customer = typeof schema.customers.$inferSelect;

/* ───────── Pure helpers ───────── */

/** Normalises an Indian mobile (or any +country number) to E.164. Returns null when it isn't a mobile. */
export function normalizeMobile(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const plus = raw.trim().startsWith("+");
  const digits = raw.replace(/\D/g, "");
  if (plus && digits.length >= 10 && digits.length <= 15) return `+${digits}`;
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith("0") && /^[6-9]/.test(digits.slice(1))) return `+91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith("91") && /^[6-9]/.test(digits.slice(2))) return `+${digits}`;
  return null;
}

export function hsIdFor(customerId: number) {
  return `HS-${String(100000 + customerId)}`;
}

export type MatchPerson = { id: number; hsId: string | null; createdAt: Date; name: string; city: string; mobiles: { value: string; verified: boolean }[]; emails: string[] };
export type MatchDecision = { rule: "auto_mobile" | "review_email" | "review_name_city" | "none"; evidence: string };

/** Match rules, strongest first. */
export function matchRule(a: MatchPerson, b: MatchPerson): MatchDecision {
  const verifiedA = new Set(a.mobiles.filter((m) => m.verified).map((m) => m.value));
  const shared = b.mobiles.find((m) => m.verified && verifiedA.has(m.value));
  if (shared) return { rule: "auto_mobile", evidence: `Same verified mobile ${maskMobile(shared.value)}` };
  const emailsA = new Set(a.emails.map((e) => e.toLowerCase()));
  const email = b.emails.find((e) => emailsA.has(e.toLowerCase()));
  if (email) return { rule: "review_email", evidence: `Same email ${email} but no verified mobile in common` };
  if (a.name.trim().toLowerCase() === b.name.trim().toLowerCase() && a.city === b.city) return { rule: "review_name_city", evidence: `Same name "${a.name}" and city ${a.city}` };
  return { rule: "none", evidence: "" };
}

/** The oldest HS-ID survives. */
export function pickSurvivor<T extends { id: number; createdAt: Date }>(a: T, b: T): [T, T] {
  if (a.createdAt.getTime() !== b.createdAt.getTime()) return a.createdAt < b.createdAt ? [a, b] : [b, a];
  return a.id < b.id ? [a, b] : [b, a];
}

export type FieldValue = { value: string; systemOfRecord: boolean; verified: boolean; updatedAt: Date; source: string };

/** Conflicting values: system of record wins, then a verified value, then the most recent. */
export function resolveConflict(values: FieldValue[]): FieldValue | null {
  const v = values.filter((x) => x.value);
  if (!v.length) return null;
  return [...v].sort((a, b) => Number(b.systemOfRecord) - Number(a.systemOfRecord) || Number(b.verified) - Number(a.verified) || b.updatedAt.getTime() - a.updatedAt.getTime())[0];
}

export function maskMobile(m: string) {
  // +919800004412 → +91 98xxx 4412
  if (/^\+91\d{10}$/.test(m)) return `+91 ${m.slice(3, 5)}xxx ${m.slice(-4)}`;
  return m.length > 8 ? `${m.slice(0, m.length - 8)}xxxx ${m.slice(-4)}` : m;
}

/* ───────── Writing identifiers ───────── */

export async function ensureHsId(customerId: number) {
  const [c] = await db.select({ hsId: schema.customers.hsId }).from(schema.customers).where(eq(schema.customers.id, customerId));
  if (c?.hsId) return c.hsId;
  const hs = hsIdFor(customerId);
  await db.update(schema.customers).set({ hsId: hs }).where(eq(schema.customers.id, customerId));
  return hs;
}

export async function linkIdentifier(ctx: Ctx, customerId: number, kind: "mobile" | "email" | "cookie" | "app_id" | "session_token", value: string, opts: { verified?: boolean; source: string }) {
  const v = kind === "mobile" ? normalizeMobile(value) ?? value : kind === "email" ? value.trim().toLowerCase() : value;
  const existing = await db.select().from(schema.identities).where(and(eq(schema.identities.customerId, customerId), eq(schema.identities.kind, kind), eq(schema.identities.value, v)));
  if (existing.length) {
    if (opts.verified && !existing[0].verified) await db.update(schema.identities).set({ verified: true }).where(eq(schema.identities.id, existing[0].id));
    return existing[0];
  }
  const [row] = await db.insert(schema.identities).values({ customerId, kind, value: v, verified: !!opts.verified, source: opts.source, createdAt: ctx.now }).returning();
  return row;
}

async function personOf(c: Customer): Promise<MatchPerson> {
  const ids = await db.select().from(schema.identities).where(eq(schema.identities.customerId, c.id));
  const mobiles = ids.filter((i) => i.kind === "mobile").map((i) => ({ value: i.value, verified: i.verified }));
  const emails = [...new Set([c.email, ...ids.filter((i) => i.kind === "email").map((i) => i.value)].filter(Boolean))];
  return { id: c.id, hsId: c.hsId, createdAt: c.createdAt, name: c.name, city: c.city, mobiles, emails };
}

/* ───────── Resolution: run after any identifier is linked ───────── */

export type ResolveResult = { merged: { logId: number; survivorId: number; absorbedId: number; evidence: string }[]; queued: { reviewId: number; evidence: string }[] };

export async function resolveIdentity(ctx: Ctx, customerId: number, by = "Identity engine"): Promise<ResolveResult> {
  const out: ResolveResult = { merged: [], queued: [] };
  let [me] = await db.select().from(schema.customers).where(eq(schema.customers.id, customerId));
  if (!me || me.mergedIntoId) return out;
  const mine = await personOf(me);
  const values = [...mine.mobiles.map((m) => m.value), ...mine.emails.map((e) => e.toLowerCase())];
  if (!values.length) return out;
  const hits = await db.select().from(schema.identities).where(and(inArray(schema.identities.value, values), ne(schema.identities.customerId, customerId)));
  const emailHits = await db.select({ id: schema.customers.id }).from(schema.customers).where(and(inArray(schema.customers.email, mine.emails), ne(schema.customers.id, customerId)));
  const nameHits = await db.select({ id: schema.customers.id }).from(schema.customers).where(and(eq(schema.customers.name, me.name), eq(schema.customers.city, me.city), ne(schema.customers.id, customerId)));
  const candidateIds = [...new Set([...hits.map((h) => h.customerId), ...emailHits.map((h) => h.id), ...nameHits.map((h) => h.id)])];
  if (!candidateIds.length) return out;
  const cands = await db.select().from(schema.customers).where(inArray(schema.customers.id, candidateIds));
  for (const other of cands) {
    if (other.mergedIntoId) continue;
    const decision = matchRule(mine, await personOf(other));
    if (decision.rule === "auto_mobile") {
      const [survivor, absorbed] = pickSurvivor(me, other);
      const logId = await mergeCustomers(ctx, survivor.id, absorbed.id, decision.evidence, by);
      out.merged.push({ logId, survivorId: survivor.id, absorbedId: absorbed.id, evidence: decision.evidence });
      [me] = await db.select().from(schema.customers).where(eq(schema.customers.id, survivor.id));
    } else if (decision.rule !== "none") {
      const pending = await db
        .select()
        .from(schema.mergeReviews)
        .where(and(eq(schema.mergeReviews.status, "pending"), inArray(schema.mergeReviews.survivorId, [me.id, other.id]), inArray(schema.mergeReviews.candidateId, [me.id, other.id])));
      if (pending.length) continue;
      const [survivor, absorbed] = pickSurvivor(me, other);
      const [r] = await db
        .insert(schema.mergeReviews)
        .values({ survivorId: survivor.id, candidateId: absorbed.id, matchType: decision.rule === "review_email" ? "email" : "name_city", evidence: decision.evidence, createdAt: ctx.now })
        .returning();
      out.queued.push({ reviewId: r.id, evidence: decision.evidence });
      await notify(ctx, { team: "manager", title: "Possible duplicate for review", body: `${me.name}: ${decision.evidence}`, severity: "info", link: "/part-b/merge-review" });
    }
  }
  return out;
}

/* ───────── Merge & undo ───────── */

const MOVABLE = {
  leads: schema.leads,
  deals: schema.deals,
  tickets: schema.tickets,
  communications: schema.communications,
  activities: schema.activities,
  web_events: schema.webEvents,
  identities: schema.identities,
  appointments: schema.appointments,
  devices: schema.devices,
  automation_runs: schema.automationRuns,
  approvals: schema.approvals,
  handoffs: schema.handoffs,
  chat_messages: schema.chatMessages,
  health_scores: schema.healthScores,
  source_events: schema.sourceEvents,
  consents: schema.consents,
} as const;

function plain(c: Customer): Record<string, unknown> {
  return JSON.parse(JSON.stringify(c));
}

async function snapshot(c: Customer): Promise<MergeSnapshot> {
  const leads = await db.select({ id: schema.leads.id, stage: schema.leads.stage, mergedIntoLeadId: schema.leads.mergedIntoLeadId }).from(schema.leads).where(eq(schema.leads.customerId, c.id));
  return { customer: plain(c), leads };
}

const OPEN_LEAD = ["new", "nurture", "mql", "accepted"];

/** Moves everything from `absorbedId` onto `survivorId`. Returns the merge_log id. */
export async function mergeCustomers(ctx: Ctx, survivorId: number, absorbedId: number, rule: string, by: string): Promise<number> {
  const [survivor] = await db.select().from(schema.customers).where(eq(schema.customers.id, survivorId));
  const [absorbed] = await db.select().from(schema.customers).where(eq(schema.customers.id, absorbedId));
  if (!survivor || !absorbed) throw new Error("Customer not found");
  if (absorbed.mergedIntoId) throw new Error(`${absorbed.name} is already merged`);
  const before = { survivor: await snapshot(survivor), absorbed: await snapshot(absorbed) };

  // Consents: the survivor's recorded choice wins for the same channel × purpose (a duplicate row would violate the key).
  const survivorConsents = await db.select().from(schema.consents).where(eq(schema.consents.customerId, survivorId));
  const taken = new Set(survivorConsents.map((c) => `${c.channel}:${c.purpose}`));
  const absorbedConsents = await db.select().from(schema.consents).where(eq(schema.consents.customerId, absorbedId));
  const keepAside = absorbedConsents.filter((c) => taken.has(`${c.channel}:${c.purpose}`)).map((c) => c.id);

  const moved: MergeMoved = {};
  for (const [name, table] of Object.entries(MOVABLE)) {
    const t = table as typeof schema.leads; // every movable table has customer_id + id
    const where = name === "consents" && keepAside.length ? and(eq(t.customerId, absorbedId), notInArray(t.id, keepAside)) : eq(t.customerId, absorbedId);
    const rows = await db.update(t).set({ customerId: survivorId }).where(where).returning({ id: t.id });
    if (rows.length) moved[name] = rows.map((r) => r.id);
  }

  // Two open leads → one owner: keep the newest (it carries the latest intent), close the other as "merged".
  const open = (await db.select().from(schema.leads).where(and(eq(schema.leads.customerId, survivorId), inArray(schema.leads.stage, OPEN_LEAD as never[])))).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const closed: string[] = [];
  for (const l of open.slice(1)) {
    await db.update(schema.leads).set({ stage: "merged", mergedIntoLeadId: open[0].id }).where(eq(schema.leads.id, l.id));
    closed.push(l.ref ?? `#${l.id}`);
  }

  // Field conflicts: system of record → verified → most recent.
  const ids = await db.select().from(schema.identities).where(eq(schema.identities.customerId, survivorId));
  const verifiedMobile = resolveConflict(ids.filter((i) => i.kind === "mobile").map((i) => ({ value: i.value, systemOfRecord: false, verified: i.verified, updatedAt: i.createdAt, source: i.source })));
  const newestEmail = resolveConflict(ids.filter((i) => i.kind === "email").map((i) => ({ value: i.value, systemOfRecord: false, verified: i.verified, updatedAt: i.createdAt, source: i.source })));
  const name = resolveConflict([
    // The surviving CRM record is the system of record for the name unless only the absorbed one is a customer.
    { value: survivor.name, systemOfRecord: survivor.status === "customer" || absorbed.status !== "customer", verified: false, updatedAt: survivor.createdAt, source: "CRM" },
    { value: absorbed.name, systemOfRecord: absorbed.status === "customer" && survivor.status !== "customer", verified: false, updatedAt: absorbed.createdAt, source: "Web form" },
  ]);
  const update = {
    hsId: survivor.hsId ?? hsIdFor(survivor.id),
    phone: verifiedMobile?.value ?? survivor.phone,
    email: newestEmail?.value ?? survivor.email,
    name: name?.value ?? survivor.name,
    lifetimeValue: survivor.lifetimeValue + absorbed.lifetimeValue,
    products: [...new Set([...survivor.products, ...absorbed.products])],
    status: survivor.status === "customer" || absorbed.status === "customer" ? ("customer" as const) : ("prospect" as const),
  };
  await db.update(schema.customers).set(update).where(eq(schema.customers.id, survivorId));
  await db.update(schema.customers).set({ mergedIntoId: survivorId }).where(eq(schema.customers.id, absorbedId));
  const [after] = await db.select().from(schema.customers).where(eq(schema.customers.id, survivorId));
  const [log] = await db
    .insert(schema.mergeLog)
    .values({ survivorId, absorbedId, rule, before, after: { survivor: plain(after) }, moved, mergedBy: by, createdAt: ctx.now })
    .returning();
  await logActivity(ctx, {
    customerId: survivorId,
    team: "marketing",
    type: "merge",
    title: `Records merged into ${update.hsId}`,
    detail: `${rule}. ${absorbed.name} (${absorbed.hsId ?? hsIdFor(absorbed.id)}) absorbed; ${Object.values(moved).reduce((n, a) => n + a.length, 0)} records moved.${closed.length ? ` Lead ${closed.join(", ")} closed as merged.` : ""}`,
  });
  return log.id;
}

export async function undoMerge(ctx: Ctx, logId: number, by: string) {
  const [log] = await db.select().from(schema.mergeLog).where(eq(schema.mergeLog.id, logId));
  if (!log) throw new Error("Merge not found");
  if (log.undoneAt) throw new Error("This merge was already undone");
  for (const [name, idList] of Object.entries(log.moved)) {
    const t = MOVABLE[name as keyof typeof MOVABLE] as typeof schema.leads;
    if (t && idList.length) await db.update(t).set({ customerId: log.absorbedId }).where(inArray(t.id, idList));
  }
  for (const snap of [log.before.survivor, log.before.absorbed]) {
    for (const l of snap.leads) await db.update(schema.leads).set({ stage: l.stage as never, mergedIntoLeadId: l.mergedIntoLeadId }).where(eq(schema.leads.id, l.id));
  }
  const s = log.before.survivor.customer;
  await db
    .update(schema.customers)
    .set({ phone: s.phone as string, email: s.email as string, name: s.name as string, lifetimeValue: s.lifetimeValue as number, products: s.products as string[], status: s.status as "prospect" | "customer", hsId: (s.hsId as string | null) ?? null })
    .where(eq(schema.customers.id, log.survivorId));
  await db.update(schema.customers).set({ mergedIntoId: null }).where(eq(schema.customers.id, log.absorbedId));
  await db.update(schema.mergeLog).set({ undoneAt: ctx.now, undoneBy: by }).where(eq(schema.mergeLog.id, logId));
  await logActivity(ctx, { customerId: log.survivorId, team: "marketing", type: "merge_undone", title: `Merge undone by ${by}`, detail: `${log.rule} — records split back into two profiles.` });
}

export async function decideReview(ctx: Ctx, reviewId: number, approve: boolean, by: string) {
  const [r] = await db.select().from(schema.mergeReviews).where(eq(schema.mergeReviews.id, reviewId));
  if (!r) throw new Error("Review not found");
  // Atomic: only the first decision counts, so a double-click is harmless (returns null instead of an error).
  const claimed = await db.update(schema.mergeReviews).set({ status: approve ? "approved" : "rejected", decidedBy: by, decidedAt: ctx.now }).where(and(eq(schema.mergeReviews.id, reviewId), eq(schema.mergeReviews.status, "pending"))).returning({ id: schema.mergeReviews.id });
  if (!claimed.length) return null;
  if (approve) return mergeCustomers(ctx, r.survivorId, r.candidateId, `${r.evidence} — approved by ${by}`, by);
  return 0;
}
