import { AsyncLocalStorage } from "node:async_hooks";
import { db, schema } from "@/db";
import { and, eq, gte, inArray, lte, notInArray } from "drizzle-orm";
import { isRealAddress, sendEmail } from "./email";
import { contactGuardDecision, teamOfAutomation, type RecentContact } from "./engine/scoring";
import { createPolicyCache, decideContact, dedupeKeyOf, purposeFor, type PolicyCache, type PolicyTeam, type Purpose } from "./engine/shared/contactPolicy";

export type Mode = "legacy" | "onesphere";
/** The three tabs in the header: Before (legacy) → Part 1 (One HomeSphere, 15 automations) → Part 2 (integrated system). */
export type Stage = "before" | "part1" | "part2";
/** partB: the five shared engines are live (Part 2 only). */
export type Ctx = { now: Date; mode: Mode; offsetDays: number; partB: boolean };

export function stageOf(ctx: Pick<Ctx, "mode" | "partB">): Stage {
  return ctx.mode === "legacy" ? "before" : ctx.partB ? "part2" : "part1";
}

export const DAY = 86_400_000;

export async function getCtx(): Promise<Ctx> {
  const rows = await db
    .select()
    .from(schema.settings)
    .where(inArray(schema.settings.key, ["mode", "clock_offset_days", "part_b"]));
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const offsetDays = Number(map.clock_offset_days ?? 0) || 0;
  const mode: Mode = map.mode === "legacy" ? "legacy" : "onesphere";
  return { now: new Date(Date.now() + offsetDays * DAY), mode, offsetDays, partB: mode === "onesphere" && map.part_b !== "off" };
}

export async function setSetting(key: string, value: string) {
  await db
    .insert(schema.settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value } });
}

let flagCache: { at: number; map: Map<string, boolean> } | null = null;

/** Automation on/off flags, cached for 3 s so bulk runs don't re-query per customer. */
export async function isEnabled(key: string): Promise<boolean> {
  if (!flagCache || Date.now() - flagCache.at > 3000) {
    const rows = await db.select().from(schema.automations);
    flagCache = { at: Date.now(), map: new Map(rows.map((r) => [r.key, r.enabled])) };
  }
  return flagCache.map.get(key) ?? true;
}

export function clearFlagCache() {
  flagCache = null;
}

/* ── Write batching ──
 * Bulk runs (hourly/daily checks, scenarios, fast-forward) write hundreds of audit rows. Inside withBatch()
 * those rows are collected in memory and written in a few multi-row inserts at the end, and "once" flags are
 * checked against a set loaded in one query. On a hosted database this turns ~1,000 round trips into ~10.
 * Code that reads communications / automation runs written in the same batch calls flushBatch() first.
 */
type Batch = {
  activities: (typeof schema.activities.$inferInsert)[];
  notifications: (typeof schema.notifications.$inferInsert)[];
  runs: (typeof schema.automationRuns.$inferInsert)[];
  comms: (typeof schema.communications.$inferInsert)[];
  approvals: (typeof schema.approvals.$inferInsert)[];
  onceKeys: Set<string>;
  newOnce: string[];
  people: Map<number, { email: string; name: string }> | null;
  /** SMTP sends started in this batch; awaited (in parallel) before the outbox rows are written. */
  sends: Promise<void>[];
  demoCopies: number;
  /** Contact-policy facts for every customer, loaded once per run (Part B shared engine). */
  policy: PolicyCache | null;
};
const batchStore = new AsyncLocalStorage<Batch>();

async function insertChunks<T>(rows: T[], write: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += 400) await write(rows.slice(i, i + 400));
}

/** Writes everything collected so far in the current batch (no-op outside a batch). */
export async function flushBatch() {
  const b = batchStore.getStore();
  if (!b) return;
  const take = <T,>(a: T[]) => a.splice(0, a.length);
  await Promise.all(take(b.sends));
  const [acts, notes, runs, comms, flags, approvals] = [take(b.activities), take(b.notifications), take(b.runs), take(b.comms), take(b.newOnce), take(b.approvals)];
  await Promise.all([
    insertChunks(flags, (c) => db.insert(schema.onceFlags).values(c.map((key) => ({ key }))).onConflictDoNothing()),
    insertChunks(acts, (c) => db.insert(schema.activities).values(c)),
    insertChunks(notes, (c) => db.insert(schema.notifications).values(c)),
    insertChunks(runs, (c) => db.insert(schema.automationRuns).values(c)),
    insertChunks(comms, (c) => db.insert(schema.communications).values(c)),
    insertChunks(approvals, (c) => db.insert(schema.approvals).values(c)),
  ]);
}

/** Runs fn with batched audit writes; nested calls join the outer batch. */
export async function withBatch<T>(fn: () => Promise<T>): Promise<T> {
  if (batchStore.getStore()) return fn();
  const keys = await db.select({ key: schema.onceFlags.key }).from(schema.onceFlags);
  const b: Batch = { activities: [], notifications: [], runs: [], comms: [], approvals: [], onceKeys: new Set(keys.map((k) => k.key)), newOnce: [], people: null, sends: [], demoCopies: 0, policy: null };
  return batchStore.run(b, async () => {
    try {
      return await fn();
    } finally {
      await flushBatch();
    }
  });
}

export async function logActivity(
  ctx: Ctx,
  a: { customerId: number; team: string; type: string; title: string; detail?: string; automationKey?: string },
) {
  const row = {
    customerId: a.customerId,
    team: a.team,
    type: a.type,
    title: a.title,
    detail: a.detail ?? "",
    automationKey: a.automationKey ?? null,
    mode: ctx.mode,
    createdAt: ctx.now,
  };
  const b = batchStore.getStore();
  if (b) b.activities.push(row);
  else await db.insert(schema.activities).values(row);
}

export async function notify(
  ctx: Ctx,
  n: { team: string; title: string; body: string; severity?: "info" | "warning" | "critical" | "success"; link?: string },
) {
  const row = {
    team: n.team,
    title: n.title,
    body: n.body,
    severity: n.severity ?? "info",
    link: n.link ?? null,
    createdAt: ctx.now,
  };
  const b = batchStore.getStore();
  if (b) b.notifications.push(row);
  else await db.insert(schema.notifications).values(row);
}

export async function recordRun(
  ctx: Ctx,
  r: {
    key: string;
    customerId?: number | null;
    trigger: string;
    conditions: schema.ConditionResult[] | { label: string; passed: boolean; value?: string }[];
    actions: string[];
    humanStep?: string | null;
    outcome: "executed" | "pending_approval" | "suppressed" | "skipped";
  },
) {
  const row = {
    automationKey: r.key,
    customerId: r.customerId ?? null,
    triggerEvent: r.trigger,
    conditions: r.conditions,
    actions: r.actions,
    humanStep: r.humanStep ?? null,
    outcome: r.outcome,
    mode: ctx.mode,
    createdAt: ctx.now,
  };
  const b = batchStore.getStore();
  if (b) b.runs.push(row);
  else await db.insert(schema.automationRuns).values(row);
}

export async function requestApproval(
  ctx: Ctx,
  a: {
    key: string;
    customerId?: number | null;
    team: string;
    kind: string;
    refId?: number | null;
    title: string;
    detail: string;
    recommendation: string;
  },
) {
  const values = {
    automationKey: a.key,
    customerId: a.customerId ?? null,
    team: a.team,
    kind: a.kind,
    refId: a.refId ?? null,
    title: a.title,
    detail: a.detail,
    recommendation: a.recommendation,
    createdAt: ctx.now,
  };
  const batch = batchStore.getStore();
  let row: typeof schema.approvals.$inferSelect | null = null;
  if (batch) batch.approvals.push(values);
  else [row] = await db.insert(schema.approvals).values(values).returning();
  await notify(ctx, {
    team: a.team,
    title: "Approval needed: " + a.title,
    body: a.recommendation,
    severity: "warning",
    link: "/approvals",
  });
  return row;
}

function commValues(
  ctx: Ctx,
  m: { customerId: number; channel: "email" | "whatsapp" | "call" | "in_app"; subject?: string; body: string; automationKey?: string; sentBy?: string; kind?: string },
  status: NonNullable<(typeof schema.communications.$inferInsert)["status"]>,
  statusNote: string | null,
  purpose?: Purpose,
): typeof schema.communications.$inferInsert {
  return {
    purpose: purpose ?? null,
    customerId: m.customerId,
    channel: m.channel,
    subject: m.subject ?? "",
    body: m.body,
    status,
    statusNote,
    automationKey: m.automationKey ?? null,
    sentBy: m.sentBy ?? "Automation",
    mode: ctx.mode,
    kind: m.kind ?? null,
    createdAt: ctx.now,
  };
}

/** Sends (or logs) a message to a customer and writes it to their timeline. */
export async function sendMessage(
  ctx: Ctx,
  m: {
    customerId: number;
    channel: "email" | "whatsapp" | "call" | "in_app";
    subject?: string;
    body: string;
    automationKey?: string;
    sentBy?: string;
    suppressedReason?: string;
    kind?: string;
    /** service | transactional | promotional — defaults from the automation key. */
    purpose?: Purpose;
  },
) {
  let status: "sent" | "delivered" | "logged" | "suppressed" | "failed" | "blocked" = "logged";
  let statusNote: string | null = null;
  const purpose = m.purpose ?? purposeFor(m.automationKey, m.kind);

  // Shared contact policy (One HomeSphere mode): consent → hold → single owner → weekly cap → 48 h duplicate.
  if (!m.suppressedReason && ctx.partB && m.channel !== "in_app") {
    const decision = await checkPolicy(ctx, {
      customerId: m.customerId,
      team: teamOfAutomation(m.automationKey, m.sentBy) as PolicyTeam,
      channel: m.channel,
      purpose,
      dedupeKey: dedupeKeyOf(m),
      sender: m.sentBy ?? "Automation",
    });
    if (!decision.allow) {
      status = "blocked";
      statusNote = decision.reason;
      return writeComm(ctx, m, purpose, status, statusNote);
    }
  }

  if (m.suppressedReason) {
    status = "suppressed";
    statusNote = m.suppressedReason;
  } else if (m.channel === "email") {
    const b = batchStore.getStore();
    let customer: { email: string; name: string } | undefined;
    if (b) {
      if (!b.people) b.people = new Map((await db.select({ id: schema.customers.id, email: schema.customers.email, name: schema.customers.name }).from(schema.customers)).map((c) => [c.id, c]));
      customer = b.people.get(m.customerId);
      if (!customer) [customer] = await db.select().from(schema.customers).where(eq(schema.customers.id, m.customerId));
    } else [customer] = await db.select().from(schema.customers).where(eq(schema.customers.id, m.customerId));
    if (!customer) return null;
    const email = {
      to: customer.email,
      name: customer.name,
      subject: m.subject || "A message from HomeSphere",
      body: m.body,
      // In a batch (fast-forward, scenarios) at most 3 demo-customer emails are copied to the demo inbox.
      allowDemoCopy: !b || isRealAddress(customer.email) || b.demoCopies++ < 3,
    };
    if (b) {
      const values = commValues(ctx, m, "logged", null, purpose);
      b.comms.push(values);
      b.sends.push(
        sendEmail(email).then((res) => {
          values.status = res.status;
          values.statusNote = res.note;
        }),
      );
      return null;
    }
    const res = await sendEmail(email);
    status = res.status;
    statusNote = res.note;
  } else if (m.channel === "whatsapp") {
    status = "delivered";
    statusNote = "WhatsApp simulation (in-app)";
  }

  return writeComm(ctx, m, purpose, status, statusNote);
}

async function writeComm(
  ctx: Ctx,
  m: Parameters<typeof commValues>[1],
  purpose: Purpose,
  status: NonNullable<(typeof schema.communications.$inferInsert)["status"]>,
  statusNote: string | null,
) {
  const values = commValues(ctx, m, status, statusNote, purpose);
  const batch = batchStore.getStore();
  if (batch) {
    batch.comms.push(values);
    return null;
  }
  const [row] = await db.insert(schema.communications).values(values).returning();
  return row;
}

/** Runs the shared contact policy; in a batched run the facts are loaded once for every customer. */
export async function checkPolicy(ctx: Ctx, req: Parameters<typeof decideContact>[0]) {
  const b = batchStore.getStore();
  let cache: PolicyCache;
  if (b) {
    if (!b.policy) {
      await flushBatch();
      b.policy = createPolicyCache(ctx.now);
      const all = await db.select({ id: schema.customers.id }).from(schema.customers);
      await b.policy.load(all.map((c) => c.id));
    }
    cache = b.policy;
  } else cache = createPolicyCache(ctx.now);
  await cache.load([req.customerId]);
  const f = cache.facts.get(req.customerId);
  const decision = f ? decideContact(req, f, ctx.now) : { allow: true, reason: "", rule: "ok" as const };
  if (decision.allow && b) cache.note(req.customerId, { at: ctx.now, purpose: req.purpose, dedupeKey: req.dedupeKey ?? "", team: req.team });
  return decision;
}

/** Forget cached policy facts (after a hold, consent or ownership change inside a run). */
export function resetPolicyCache() {
  const b = batchStore.getStore();
  if (b) b.policy = null;
}

/* ── Global contact guard ──
 * Before any automated sales or marketing message (S3, S5, V5): was the customer contacted by any team in the
 * last 24 h, or is a service visit scheduled today? Load once per run (2 queries) and check in memory. */
export type ContactGuard = (customerId: number) => { defer: boolean; reason: string };

export async function loadContactGuard(ctx: Ctx, customerIds?: number[]): Promise<ContactGuard> {
  await flushBatch();
  const since = new Date(ctx.now.getTime() - DAY);
  const ist = new Date(ctx.now.getTime() + 5.5 * 3600_000);
  const dayStart = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 5.5 * 3600_000);
  const dayEnd = new Date(dayStart.getTime() + DAY);
  const ids = customerIds?.length ? customerIds : null;
  const [comms, visits] = await Promise.all([
    db
      .select({ customerId: schema.communications.customerId, at: schema.communications.createdAt, key: schema.communications.automationKey, sentBy: schema.communications.sentBy })
      .from(schema.communications)
      .where(
        and(
          gte(schema.communications.createdAt, since),
          lte(schema.communications.createdAt, ctx.now),
          eq(schema.communications.direction, "outbound"),
          notInArray(schema.communications.status, ["suppressed", "blocked"]),
          ids ? inArray(schema.communications.customerId, ids) : undefined,
        ),
      ),
    db
      .select({ customerId: schema.appointments.customerId })
      .from(schema.appointments)
      .where(
        and(
          eq(schema.appointments.status, "scheduled"),
          inArray(schema.appointments.type, ["installation", "repair", "preventive"]),
          gte(schema.appointments.scheduledAt, dayStart),
          lte(schema.appointments.scheduledAt, dayEnd),
          ids ? inArray(schema.appointments.customerId, ids) : undefined,
        ),
      ),
  ]);
  const recent = new Map<number, RecentContact[]>();
  for (const c of comms) {
    const list = recent.get(c.customerId) ?? [];
    list.push({ at: c.at, team: teamOfAutomation(c.key, c.sentBy) });
    recent.set(c.customerId, list);
  }
  const visitToday = new Set(visits.map((v) => v.customerId));
  return (customerId) => contactGuardDecision({ recent: recent.get(customerId) ?? [], serviceVisitToday: visitToday.has(customerId) }, ctx.now);
}

/** Single-customer convenience wrapper around the bulk guard. */
export async function contactGuard(ctx: Ctx, customerId: number) {
  return (await loadContactGuard(ctx, [customerId]))(customerId);
}

/** Returns true the first time it is called for a key (used for once-only reminders). */
export async function once(key: string): Promise<boolean> {
  const b = batchStore.getStore();
  if (b) {
    if (b.onceKeys.has(key)) return false;
    b.onceKeys.add(key);
    b.newOnce.push(key);
    return true;
  }
  const rows = await db.insert(schema.onceFlags).values({ key }).onConflictDoNothing().returning();
  return rows.length > 0;
}

export function inr(n: number | null | undefined) {
  if (n == null) return "—";
  return "₹" + n.toLocaleString("en-IN");
}

export function daysBetween(a: Date, b: Date) {
  return Math.floor((b.getTime() - a.getTime()) / DAY);
}
