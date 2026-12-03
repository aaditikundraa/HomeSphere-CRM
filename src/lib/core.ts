import { db, schema } from "@/db";
import { eq, inArray } from "drizzle-orm";
import { sendEmail } from "./email";

export type Mode = "legacy" | "onesphere";
export type Ctx = { now: Date; mode: Mode; offsetDays: number };

export const DAY = 86_400_000;

export async function getCtx(): Promise<Ctx> {
  const rows = await db
    .select()
    .from(schema.settings)
    .where(inArray(schema.settings.key, ["mode", "clock_offset_days"]));
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const offsetDays = Number(map.clock_offset_days ?? 0) || 0;
  const mode: Mode = map.mode === "legacy" ? "legacy" : "onesphere";
  return { now: new Date(Date.now() + offsetDays * DAY), mode, offsetDays };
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

export async function logActivity(
  ctx: Ctx,
  a: { customerId: number; team: string; type: string; title: string; detail?: string; automationKey?: string },
) {
  await db.insert(schema.activities).values({
    customerId: a.customerId,
    team: a.team,
    type: a.type,
    title: a.title,
    detail: a.detail ?? "",
    automationKey: a.automationKey ?? null,
    mode: ctx.mode,
    createdAt: ctx.now,
  });
}

export async function notify(
  ctx: Ctx,
  n: { team: string; title: string; body: string; severity?: "info" | "warning" | "critical" | "success"; link?: string },
) {
  await db.insert(schema.notifications).values({
    team: n.team,
    title: n.title,
    body: n.body,
    severity: n.severity ?? "info",
    link: n.link ?? null,
    createdAt: ctx.now,
  });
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
  await db.insert(schema.automationRuns).values({
    automationKey: r.key,
    customerId: r.customerId ?? null,
    triggerEvent: r.trigger,
    conditions: r.conditions,
    actions: r.actions,
    humanStep: r.humanStep ?? null,
    outcome: r.outcome,
    mode: ctx.mode,
    createdAt: ctx.now,
  });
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
  const [row] = await db
    .insert(schema.approvals)
    .values({
      automationKey: a.key,
      customerId: a.customerId ?? null,
      team: a.team,
      kind: a.kind,
      refId: a.refId ?? null,
      title: a.title,
      detail: a.detail,
      recommendation: a.recommendation,
      createdAt: ctx.now,
    })
    .returning();
  await notify(ctx, {
    team: a.team,
    title: "Approval needed: " + a.title,
    body: a.recommendation,
    severity: "warning",
    link: "/approvals",
  });
  return row;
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
  },
) {
  let status: "sent" | "delivered" | "logged" | "suppressed" | "failed" = "logged";
  let statusNote: string | null = null;

  if (m.suppressedReason) {
    status = "suppressed";
    statusNote = m.suppressedReason;
  } else if (m.channel === "email") {
    const [customer] = await db.select().from(schema.customers).where(eq(schema.customers.id, m.customerId));
    if (!customer) return null;
    const res = await sendEmail({
      to: customer.email,
      name: customer.name,
      subject: m.subject || "A message from HomeSphere",
      body: m.body,
    });
    status = res.status;
    statusNote = res.note;
  } else if (m.channel === "whatsapp") {
    status = "delivered";
    statusNote = "WhatsApp simulation (in-app)";
  }

  const [row] = await db
    .insert(schema.communications)
    .values({
      customerId: m.customerId,
      channel: m.channel,
      subject: m.subject ?? "",
      body: m.body,
      status,
      statusNote,
      automationKey: m.automationKey ?? null,
      sentBy: m.sentBy ?? "Automation",
      mode: ctx.mode,
      createdAt: ctx.now,
    })
    .returning();
  return row;
}

/** Returns true the first time it is called for a key (used for once-only reminders). */
export async function once(key: string): Promise<boolean> {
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
