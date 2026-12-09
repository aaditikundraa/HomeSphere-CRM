/**
 * Part B — audited changes to protected fields.
 *  · Consent changes only through a "customer requested" action that records who and why.
 *  · Score overrides require a reason and are written to score_overrides.
 */
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { ContactChannel, Purpose } from "@/db/schema";
import { logActivity, resetPolicyCache, type Ctx } from "@/lib/core";

export const CONSENT_CHANNELS: ContactChannel[] = ["whatsapp", "email", "sms", "call"];
export const CONSENT_PURPOSES: Purpose[] = ["service", "transactional", "promotional"];

export async function changeConsent(
  ctx: Ctx,
  a: { customerId: number; channel: ContactChannel; purpose: Purpose; granted: boolean; by: string; reason: string; customerRequested: boolean },
) {
  if (!a.customerRequested) throw new Error("Consent can only change when the customer requested it — tick “Customer requested”.");
  const reason = a.reason.trim();
  if (reason.length < 5) throw new Error("Record why the customer asked for this change (at least 5 characters).");
  if (!CONSENT_CHANNELS.includes(a.channel) || !CONSENT_PURPOSES.includes(a.purpose)) throw new Error("Unknown channel or purpose.");
  const [prev] = await db
    .select()
    .from(schema.consents)
    .where(and(eq(schema.consents.customerId, a.customerId), eq(schema.consents.channel, a.channel), eq(schema.consents.purpose, a.purpose)));
  const values = { granted: a.granted, changedBy: a.by, reason: `Customer requested: ${reason}`, updatedAt: ctx.now };
  if (prev) await db.update(schema.consents).set(values).where(eq(schema.consents.id, prev.id));
  else await db.insert(schema.consents).values({ customerId: a.customerId, channel: a.channel, purpose: a.purpose, ...values });
  // Keep the legacy Part A flag in step: "marketing consent" = any promotional consent granted.
  const promo = await db
    .select({ granted: schema.consents.granted })
    .from(schema.consents)
    .where(and(eq(schema.consents.customerId, a.customerId), eq(schema.consents.purpose, "promotional")));
  await db.update(schema.customers).set({ consentMarketing: promo.some((p) => p.granted) }).where(eq(schema.customers.id, a.customerId));
  resetPolicyCache();
  await logActivity(ctx, {
    customerId: a.customerId,
    team: "marketing",
    type: "consent",
    title: `Consent ${a.granted ? "granted" : "withdrawn"}: ${a.channel} · ${a.purpose}`,
    detail: `Customer requested. Changed by ${a.by}. Reason: ${reason}. Was: ${prev ? (prev.granted ? "granted" : "withdrawn") : "not recorded"}.`,
  });
}

export async function overrideScore(ctx: Ctx, a: { leadId: number; newScore: number; by: string; reason: string }) {
  const reason = a.reason.trim();
  if (reason.length < 5) throw new Error("A score override needs a reason (at least 5 characters).");
  if (!Number.isInteger(a.newScore) || a.newScore < 0 || a.newScore > 100) throw new Error("Score must be a whole number from 0 to 100.");
  const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, a.leadId));
  if (!lead) throw new Error("Lead not found.");
  await db.update(schema.leads).set({ score: a.newScore }).where(eq(schema.leads.id, lead.id));
  await db.insert(schema.scoreOverrides).values({
    customerId: lead.customerId,
    leadId: lead.id,
    field: "lead.score",
    oldValue: String(lead.score),
    newValue: String(a.newScore),
    reason,
    changedBy: a.by,
    createdAt: ctx.now,
  });
  await logActivity(ctx, {
    customerId: lead.customerId,
    team: "marketing",
    type: "score_override",
    title: `Lead score overridden ${lead.score} → ${a.newScore}`,
    detail: `By ${a.by}. Reason: ${reason}. (Audited in score_overrides.)`,
    automationKey: "M1",
  });
}
