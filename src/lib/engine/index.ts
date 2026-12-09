import { syncBatchSources } from "./shared/dataSources";
import { db, schema } from "@/db";
import { eq } from "drizzle-orm";
import { Ctx, DAY, getCtx, inr, logActivity, sendMessage, setSetting, withBatch } from "../core";
import { handoffMql, reengageDormant } from "./marketing";
import { changeStage, checkFirstContact, reassignDeal, refreshDeal, salesDaily } from "./sales";
import { checkEscalations, serviceDaily } from "./service";

export * from "./marketing";
export * from "./sales";
import { lifecycleDaily } from "./lifecycle";
export * from "./lifecycle";
export * from "./service";

export async function runDaily(ctx: Ctx) {
  return withBatch(() => runDailyInner(ctx));
}

async function runDailyInner(ctx: Ctx) {
  await syncBatchSources(ctx.now); // nightly billing batch + telemetry roll-up (Part B data flow)
  const reminders = await salesDaily(ctx);
  const dormant = await reengageDormant(ctx);
  const svc = await serviceDaily(ctx);
  const life = await lifecycleDaily(ctx);
  const hourly = await runHourly(ctx);
  return { reminders, dormant, ...svc, ...life, ...hourly };
}

/** Lightweight time-based checks: SLA escalation matrix (V4) and speed-to-lead (S1). */
export async function runHourly(ctx: Ctx) {
  return withBatch(() => runHourlyInner(ctx));
}

async function runHourlyInner(ctx: Ctx) {
  const { escalated } = await checkEscalations(ctx);
  const { alerted, reassigned } = await checkFirstContact(ctx);
  return { escalated, firstContactAlerts: alerted, reassigned };
}

export async function fastForward(days: number) {
  const ctx0 = await getCtx();
  await setSetting("clock_offset_days", String(ctx0.offsetDays + days));
  const ctx = await getCtx();
  return runDaily(ctx);
}

export async function fastForwardHours(hours: number) {
  const ctx0 = await getCtx();
  await setSetting("clock_offset_days", String(Math.round((ctx0.offsetDays + hours / 24) * 1e6) / 1e6));
  const ctx = await getCtx();
  return runHourly(ctx);
}

export async function decideApproval(ctx: Ctx, approvalId: number, approve: boolean, note: string, by: string) {
  const [a] = await db.select().from(schema.approvals).where(eq(schema.approvals.id, approvalId));
  if (!a || a.status !== "pending") return;
  await db
    .update(schema.approvals)
    .set({ status: approve ? "approved" : "overridden", decidedBy: by, decisionNote: note || null, decidedAt: ctx.now })
    .where(eq(schema.approvals.id, approvalId));

  const cid = a.customerId;
  switch (a.kind) {
    case "lead_borderline":
      if (approve && a.refId) await handoffMql(ctx, a.refId);
      break;
    case "allocation":
      if (!approve && a.refId) await reassignDeal(ctx, a.refId, by);
      break;
    case "discount":
      if (a.refId) {
        await db.update(schema.deals).set({ discountStatus: approve ? "approved" : "rejected", discountPct: approve ? undefined : 0 }).where(eq(schema.deals.id, a.refId));
        await refreshDeal(ctx, a.refId);
      }
      break;
    case "compensation":
      if (cid)
        await sendMessage(ctx, {
          customerId: cid,
          channel: "email",
          subject: approve ? "A small apology from HomeSphere" : "Our apologies",
          body: approve
            ? "We know missed appointments are frustrating. We've added a ₹1,000 service credit and one extra month of HomeSphere Care to your account. Thank you for your patience."
            : "We're sorry for the missed appointment. Your priority slot is confirmed.",
          automationKey: "V3",
          sentBy: by,
        });
      break;
    case "growth_offer":
      if (approve && cid)
        await sendMessage(ctx, { customerId: cid, channel: "email", subject: a.title.split(":").pop()!.trim() + " — a suggestion from your account manager", body: a.detail, automationKey: "V5", sentBy: by });
      break;
    case "retention_call":
    case "escalation_call":
      if (cid && approve)
        await sendMessage(ctx, { customerId: cid, channel: "call", subject: "Personal call", body: note || "Called the customer personally and agreed next steps.", automationKey: a.automationKey, sentBy: by });
      break;
    case "sla_breach_review":
      if (a.refId) {
        const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, a.refId));
        if (t && !t.firstResponseAt) await db.update(schema.tickets).set({ firstResponseAt: ctx.now }).where(eq(schema.tickets.id, t.id));
        if (cid && approve)
          await sendMessage(ctx, { customerId: cid, channel: "call", subject: "Service manager call", body: note || `Service manager called about ticket #${a.refId}, apologised for the delay and took ownership.`, automationKey: "V4", sentBy: by });
      }
      break;
    case "onboarding_call":
    case "detractor_callback":
      if (cid && approve)
        await sendMessage(ctx, { customerId: cid, channel: "call", subject: a.kind === "onboarding_call" ? "Onboarding call" : "Callback after your feedback", body: note || (a.kind === "onboarding_call" ? "Set up the app together and checked every device is online." : "Listened to the feedback, apologised and agreed a fix."), automationKey: a.automationKey, sentBy: by });
      break;
    case "winback_offer":
      if (cid && approve)
        await sendMessage(ctx, { customerId: cid, channel: "email", subject: "Restart HomeSphere Care — first month on us", body: note || "Your account manager has arranged one free month of HomeSphere Care and a free health check of all your devices. Reply to confirm a date.", automationKey: "V5", sentBy: by, kind: "offer" });
      break;
    case "partner_reward":
      if (approve && cid)
        await sendMessage(ctx, { customerId: cid, channel: "whatsapp", body: "Thank you for recommending HomeSphere! Your reward has been credited.", automationKey: "MP", sentBy: by });
      break;
  }
  if (cid)
    await logActivity(ctx, {
      customerId: cid,
      team: a.team,
      type: "approval",
      title: `${approve ? "Approved" : "Overridden"}: ${a.title}`,
      detail: `${by}${note ? ` — ${note}` : ""}`,
      automationKey: a.automationKey,
    });
}

export { changeStage, inr, DAY };
