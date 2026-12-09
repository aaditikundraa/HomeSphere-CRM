/**
 * Customer lifecycle after the sale: onboarding (V3), live churn inputs and win-back (V5),
 * the satisfaction loop (V4 → partner programme), preventive maintenance (V3) and proactive battery care (V1).
 * Every decision is recorded with recordRun / logActivity / requestApproval, and legacy mode
 * records what would have happened before One HomeSphere.
 */
import { db, schema } from "@/db";
import { and, eq, gte, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { Ctx, DAY, flushBatch, isEnabled, logActivity, notify, once, recordRun, requestApproval, sendMessage } from "../core";
import { ONBOARDING_DAYS, churnScore, healthGate, preventiveDue, surveyRoute, winbackRoute } from "./scoring";

type CustomerRow = typeof schema.customers.$inferSelect;
type TicketRow = typeof schema.tickets.$inferSelect;
type DeviceRow = typeof schema.devices.$inferSelect;

const first = (c: { name: string }) => c.name.split(" ")[0];
const fmt = (d: Date) => d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

function churnFor(c: CustomerRow, tickets: TicketRow[], devices: DeviceRow[], now: Date) {
  const since60 = now.getTime() - 60 * DAY;
  return churnScore({
    appUsageChange: c.appUsageChange,
    deviceUsageChange: c.deviceUsageChange,
    techComplaints60: tickets.filter((t) => t.createdAt.getTime() >= since60 && !["password", "billing", "installation_status"].includes(t.category)).length,
    lastCsat: c.lastCsat,
    careStatus: c.careStatus,
    offerNonResponses: c.offerNonResponses,
    negativeSentimentRecent: tickets.some((t) => t.createdAt.getTime() >= since60 && (t.sentiment === "negative" || t.sentiment === "very_negative")),
    devicesRemoved: devices.filter((d) => d.status === "removed").length,
  });
}

/** V5 — re-score one customer's churn risk now (used by live signals instead of waiting for the daily run). */
export async function rescoreChurn(ctx: Ctx, customerId: number, signal: string) {
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, customerId));
  if (!c) throw new Error("Customer not found");
  if (ctx.mode === "legacy" || !(await isEnabled("V5"))) {
    await recordRun(ctx, { key: "V5", customerId, trigger: signal, conditions: [{ label: "Legacy — churn is not scored; nobody sees the signal", passed: true }], actions: ["No action"], outcome: "skipped" });
    return null;
  }
  const tickets = await db.select().from(schema.tickets).where(eq(schema.tickets.customerId, customerId));
  const devices = await db.select().from(schema.devices).where(eq(schema.devices.customerId, customerId));
  const ch = churnFor(c, tickets, devices, ctx.now);
  await db.update(schema.customers).set({ churnScore: ch.score, churnReasons: ch.reasons }).where(eq(schema.customers.id, customerId));
  if (ch.level === "high" && ch.score > c.churnScore) {
    await notify(ctx, { team: "service", title: `Churn risk now high: ${c.businessName ?? c.name}`, body: `${c.churnScore} → ${ch.score} · ${signal}`, severity: "warning", link: `/customers/${c.id}` });
  }
  await recordRun(ctx, {
    key: "V5",
    customerId,
    trigger: signal,
    conditions: [{ label: "Churn score", passed: ch.level !== "low", value: `${c.churnScore} → ${ch.score} (${ch.level})` }, ...ch.reasons.map((r) => ({ label: r, passed: true }))],
    actions: [ch.level === "high" ? "Promotions suppressed; retention play queued for the account owner" : "Score updated"],
    outcome: "executed",
  });
  return ch;
}

/** Demo signal — telemetry shows app usage dropped 60%. */
export async function appUsageDropped(ctx: Ctx, customerId: number) {
  await db.update(schema.customers).set({ appUsageChange: -60 }).where(eq(schema.customers.id, customerId));
  await logActivity(ctx, { customerId, team: "service", type: "telemetry", title: "App usage dropped 60% (30-day trend)", detail: "Source: HomeSphere app analytics", automationKey: "V5" });
  return rescoreChurn(ctx, customerId, "Telemetry: app usage dropped 60%");
}

/** Demo signal — a device was removed from the account. */
export async function deviceRemovedFromAccount(ctx: Ctx, customerId: number) {
  const [d] = await db.select().from(schema.devices).where(and(eq(schema.devices.customerId, customerId), inArray(schema.devices.status, ["online", "offline"])));
  if (d) await db.update(schema.devices).set({ status: "removed", lastSeenAt: ctx.now }).where(eq(schema.devices.id, d.id));
  else await db.insert(schema.devices).values({ customerId, type: "Security camera", location: "Unknown", status: "removed", lastSeenAt: ctx.now });
  await logActivity(ctx, { customerId, team: "service", type: "telemetry", title: `Device removed from account${d ? `: ${d.type} (${d.location})` : ""}`, detail: "Source: device platform", automationKey: "V5" });
  return rescoreChurn(ctx, customerId, "Device platform: device removed from account");
}

/** The customer replied to a message — the offer counts as answered. */
export async function customerReplied(ctx: Ctx, communicationId: number) {
  await flushBatch();
  const [m] = await db.select().from(schema.communications).where(eq(schema.communications.id, communicationId));
  if (!m) throw new Error("Message not found");
  if (m.repliedAt) return;
  await db.update(schema.communications).set({ repliedAt: ctx.now }).where(eq(schema.communications.id, communicationId));
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, m.customerId));
  if (m.kind === "offer" && c.offerNonResponses > 0) await db.update(schema.customers).set({ offerNonResponses: 0 }).where(eq(schema.customers.id, c.id));
  await logActivity(ctx, { customerId: c.id, team: "service", type: "reply", title: `Customer replied${m.subject ? ` to “${m.subject}”` : ""}`, detail: m.kind === "offer" ? "Engaging again — offer non-response count reset" : undefined, automationKey: m.automationKey ?? undefined });
  if (m.kind === "offer") await rescoreChurn(ctx, c.id, "Customer replied to an offer");
}

/* ───────── V3 — visit completion, onboarding ───────── */

const PRODUCT_DEVICE: Record<string, string> = { camera: "Security camera", doorbell: "Video doorbell", smart_lock: "Smart lock", sensor: "Motion sensor", hub: "Home automation hub", lighting: "Smart lighting" };

export async function completeAppointment(ctx: Ctx, appointmentId: number, by: string) {
  const [a] = await db.select().from(schema.appointments).where(eq(schema.appointments.id, appointmentId));
  if (!a) throw new Error("Appointment not found");
  await db.update(schema.appointments).set({ status: "completed" }).where(eq(schema.appointments.id, appointmentId));
  await logActivity(ctx, { customerId: a.customerId, team: "service", type: "appointment", title: `${a.type.replace("_", " ")} completed by ${a.technician}`, detail: `Marked by ${by}` });
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, a.customerId));
  if (a.type === "preventive") await db.update(schema.customers).set({ lastPreventiveVisitAt: ctx.now }).where(eq(schema.customers.id, c.id));
  if (a.type !== "installation") return;
  const existing = await db.select().from(schema.devices).where(eq(schema.devices.customerId, c.id));
  if (!existing.length && c.products.length) {
    await db.insert(schema.devices).values(c.products.map((p) => ({ customerId: c.id, type: PRODUCT_DEVICE[p] ?? p, location: "Installed today", status: "online" as const, lastSeenAt: ctx.now })));
  }
  if (ctx.mode === "legacy" || !(await isEnabled("V3"))) {
    await recordRun(ctx, { key: "V3", customerId: c.id, trigger: "Installation completed", conditions: [{ label: "Legacy — no onboarding; the customer is on their own", passed: true }], actions: ["Nothing until the customer calls"], outcome: "skipped" });
    return;
  }
  await db.update(schema.customers).set({ onboardingStartedAt: ctx.now, appActivatedAt: c.appActivatedAt }).where(eq(schema.customers.id, c.id));
  await sendMessage(ctx, { customerId: c.id, channel: "whatsapp", body: `Welcome to HomeSphere, ${first(c)}! Your system is live. Download the HomeSphere app and sign in with this number to see your cameras and get alerts: homesphere.in/app`, automationKey: "V3", kind: "onboarding" });
  await recordRun(ctx, {
    key: "V3",
    customerId: c.id,
    trigger: "Installation completed",
    conditions: [{ label: "App activated", passed: !!c.appActivatedAt }, { label: "Segment", passed: true, value: c.segment }],
    actions: ["Welcome message sent", `Day ${ONBOARDING_DAYS.appCheck}: app check`, `Day ${ONBOARDING_DAYS.devicesCheck}: devices check`, `Day ${ONBOARDING_DAYS.survey}: CSAT survey`],
    outcome: "executed",
  });
}

/* ───────── V4 → partner programme — satisfaction loop ───────── */

/** Sent automatically when a ticket is resolved without a manual CSAT. */
export async function sendSurvey(ctx: Ctx, ticketId: number) {
  const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId));
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, t.customerId));
  await db.update(schema.tickets).set({ surveySentAt: ctx.now }).where(eq(schema.tickets.id, ticketId));
  await sendMessage(ctx, {
    customerId: c.id,
    channel: "whatsapp",
    subject: "How did we do?",
    body: `Hi ${first(c)}, your request “${t.subject}” is resolved. Two quick questions: how satisfied are you (0–10), and how likely are you to recommend HomeSphere to a friend (0–10)? Just reply with two numbers.`,
    automationKey: "V4",
    kind: "survey",
  });
  await recordRun(ctx, { key: "V4", customerId: c.id, trigger: `Ticket #${ticketId} resolved`, conditions: [{ label: "Survey not already answered", passed: true }], actions: ["CSAT + NPS survey sent on WhatsApp"], outcome: "executed" });
}

export async function answerSurvey(ctx: Ctx, input: { customerId: number; ticketId?: number | null; csat: number; nps: number | null }, by = "Customer") {
  const { customerId, ticketId, csat, nps } = input;
  if (ticketId) await db.update(schema.tickets).set({ csat, nps }).where(eq(schema.tickets.id, ticketId));
  await db.update(schema.customers).set({ lastCsat: csat, ...(nps != null ? { lastNps: nps } : {}) }).where(eq(schema.customers.id, customerId));
  await logActivity(ctx, { customerId, team: "service", type: "survey", title: `Survey answered: CSAT ${csat}/5${nps != null ? ` · NPS ${nps}/10` : ""}`, detail: ticketId ? `Ticket #${ticketId} · ${by}` : by, automationKey: "V4" });
  return routeSurvey(ctx, customerId, csat, nps);
}

/** Detractor (CSAT ≤ 2 or NPS ≤ 6) → callback approval + churn re-score. Promoter (CSAT ≥ 4/5) → referral + review ask, only when healthy. */
export async function routeSurvey(ctx: Ctx, customerId: number, csat: number | null, nps: number | null) {
  const route = surveyRoute(csat, nps);
  if (ctx.mode === "legacy") {
    await recordRun(ctx, { key: "V4", customerId, trigger: "Survey answered", conditions: [{ label: "Legacy — scores sit in a spreadsheet", passed: true }], actions: ["No follow-up"], outcome: "skipped" });
    return route;
  }
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, customerId));
  const value = `CSAT ${csat ?? "—"} · NPS ${nps ?? "—"}`;
  if (route === "detractor") {
    await requestApproval(ctx, {
      key: "V4",
      customerId,
      team: "service",
      kind: "detractor_callback",
      refId: customerId,
      title: `Detractor callback: ${c.businessName ?? c.name} (${value})`,
      detail: `Score ≤ 6 after a resolved request. Lifetime value ₹${c.lifetimeValue.toLocaleString("en-IN")}.`,
      recommendation: "Team lead calls within 24 h, listens, and agrees a fix. Promotions stay paused until then.",
    });
    await recordRun(ctx, { key: "V4", customerId, trigger: "Survey answered", conditions: [{ label: "Detractor (≤ 6)", passed: true, value }], actions: ["Callback task for the team lead", "Churn re-scored"], humanStep: "Team lead calls the customer", outcome: "pending_approval" });
    await rescoreChurn(ctx, customerId, `Detractor survey (${value})`);
    return route;
  }
  if (route === "promoter") {
    const open = await db.select().from(schema.tickets).where(and(eq(schema.tickets.customerId, customerId), inArray(schema.tickets.status, ["open", "in_progress", "escalated"])));
    const openComplaint = open.some((t) => t.isComplaint || t.status === "escalated");
    const reviewOk = !c.lastReviewAskAt || ctx.now.getTime() - c.lastReviewAskAt.getTime() >= 90 * DAY;
    const actions: string[] = [];
    if (!openComplaint && (await isEnabled("MP")) && (await once(`m4-ref-ask-${c.id}`))) {
      await sendMessage(ctx, {
        customerId,
        channel: "whatsapp",
        body: `Thank you for the ${csat}/5, ${first(c)}! If a friend or neighbour is thinking about home security, share your referral link — they get ₹2,000 off and you get ₹2,000 credit when they install: homesphere.in/r/${c.id}`,
        automationKey: "MP",
      });
      actions.push("Referral invitation sent");
    }
    if (!openComplaint && reviewOk) {
      await sendMessage(ctx, { customerId, channel: "email", subject: "Would you share your experience?", body: `We're so glad things are working well. If you have a minute, a Google review helps other families find HomeSphere: g.page/homesphere/review`, automationKey: "MP" });
      await db.update(schema.customers).set({ lastReviewAskAt: ctx.now }).where(eq(schema.customers.id, customerId));
      actions.push("Google review requested");
    }
    await recordRun(ctx, {
      key: "MP",
      customerId,
      trigger: "Survey answered",
      conditions: [
        { label: "Promoter (CSAT ≥ 4/5)", passed: true, value },
        { label: "No open complaint", passed: !openComplaint },
        { label: "No review ask in 90 days", passed: reviewOk },
      ],
      actions: actions.length ? actions : ["Nothing sent — guard conditions not met"],
      outcome: actions.length ? "executed" : "suppressed",
    });
    return route;
  }
  await recordRun(ctx, { key: "V4", customerId, trigger: "Survey answered", conditions: [{ label: "Passive (7–8)", passed: true, value }], actions: ["Score stored; no follow-up needed"], outcome: "executed" });
  return route;
}

/* ───────── V1 — proactive battery care ───────── */

export async function lowBattery(ctx: Ctx, deviceId: number) {
  const [d] = await db.select().from(schema.devices).where(eq(schema.devices.id, deviceId));
  if (!d) throw new Error("Device not found");
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
  await logActivity(ctx, { customerId: c.id, team: "service", type: "telemetry", title: `Low battery: ${d.type} (${d.location}) at 15%`, detail: "Source: device telemetry", automationKey: "V1" });
  if (ctx.mode === "legacy" || !(await isEnabled("V1"))) {
    await recordRun(ctx, { key: "V1", customerId: c.id, trigger: "Low battery telemetry", conditions: [{ label: "Legacy — telemetry not monitored", passed: true }], actions: ["Nothing until the lock dies and the customer is locked out"], outcome: "skipped" });
    return null;
  }
  const covered = c.entitlement === "care" || c.entitlement === "amc";
  if (covered) {
    const when = new Date(ctx.now.getTime() + (c.entitlement === "amc" ? 1 : 2) * DAY);
    when.setUTCHours(4, 30, 0, 0);
    const [a] = await db.insert(schema.appointments).values({ customerId: c.id, type: "preventive", technician: "Ravi Teja", scheduledAt: when, note: `Battery replacement — ${d.type} (${d.location})`, mode: ctx.mode, createdAt: ctx.now }).returning();
    await sendMessage(ctx, { customerId: c.id, channel: "whatsapp", body: `Hi ${first(c)}, your ${d.type.toLowerCase()} (${d.location}) battery is at 15%. It's covered by your ${c.entitlement === "amc" ? "AMC" : "HomeSphere Care"} plan — a technician will replace it on ${fmt(when)} at 10:00 am. No charge.`, automationKey: "V1" });
    await recordRun(ctx, { key: "V1", customerId: c.id, trigger: "Low battery telemetry", conditions: [{ label: "Smart-lock battery ≤ 15%", passed: true }, { label: "Care / AMC entitlement", passed: true, value: c.entitlement }], actions: [`Preventive visit #${a.id} booked`, "Customer told before the lock fails", "No fault ticket raised"], outcome: "executed" });
    return a;
  }
  await sendMessage(ctx, { customerId: c.id, channel: "whatsapp", body: `Hi ${first(c)}, your ${d.type.toLowerCase()} (${d.location}) battery is at 15%. Replace the 4 AA batteries in the next week — here's a 60-second video: homesphere.in/help/lock-battery. Your code keeps working while you swap them.`, automationKey: "V1", kind: "advice" });
  await recordRun(ctx, { key: "V1", customerId: c.id, trigger: "Low battery telemetry", conditions: [{ label: "Smart-lock battery ≤ 15%", passed: true }, { label: "Care / AMC entitlement", passed: false, value: "none" }], actions: ["Self-service advice sent", "No fault ticket raised"], outcome: "executed" });
  return null;
}

/* ───────── Daily lifecycle run (bulk) ───────── */

const DAILY_CAP = 25; // field capacity: preventive visits and win-back offers booked per day

export async function lifecycleDaily(ctx: Ctx) {
  const out = { onboarding: 0, nonResponses: 0, winback: 0, winbackBlocked: 0, preventive: 0 };
  const since = new Date(ctx.now.getTime() - (ONBOARDING_DAYS.survey + 1) * DAY);

  // ── Onboarding (V3)
  const onboarding = await db.select().from(schema.customers).where(and(isNotNull(schema.customers.onboardingStartedAt), gte(schema.customers.onboardingStartedAt, since)));
  if (onboarding.length && ctx.mode === "onesphere" && (await isEnabled("V3"))) {
    const devs = await db.select().from(schema.devices).where(inArray(schema.devices.customerId, onboarding.map((c) => c.id)));
    for (const c of onboarding) {
      const day = (ctx.now.getTime() - c.onboardingStartedAt!.getTime()) / DAY;
      const active = !!c.appActivatedAt && devs.some((d) => d.customerId === c.id && d.status === "online" && d.lastSeenAt.getTime() > c.onboardingStartedAt!.getTime() + DAY);
      if (day >= ONBOARDING_DAYS.appCheck && !c.appActivatedAt && (await once(`onb-app-${c.id}`))) {
        await sendMessage(ctx, { customerId: c.id, channel: "whatsapp", body: `Hi ${first(c)}, looks like the HomeSphere app isn't set up yet. This 2-minute video walks you through it: homesphere.in/setup-video — or reply CALL and we'll do it with you.`, automationKey: "V3", kind: "onboarding" });
        await recordRun(ctx, { key: "V3", customerId: c.id, trigger: `Onboarding day ${ONBOARDING_DAYS.appCheck}`, conditions: [{ label: "App set up", passed: false }], actions: ["Setup video sent on WhatsApp"], outcome: "executed" });
        out.onboarding++;
      }
      if (day >= ONBOARDING_DAYS.appCheck && c.segment === "A" && (await once(`onb-tip-${c.id}`))) {
        await sendMessage(ctx, { customerId: c.id, channel: "whatsapp", body: `3 things your camera can do, ${first(c)}: 1) send a clip when someone is at the door, 2) let you talk through the app, 3) stay quiet while you're home with Home Mode.`, automationKey: "V3", kind: "onboarding" });
        await recordRun(ctx, { key: "V3", customerId: c.id, trigger: `Onboarding day ${ONBOARDING_DAYS.appCheck}`, conditions: [{ label: "Security Starter (Segment A)", passed: true }], actions: ["“3 things your camera can do” tip sent"], outcome: "executed" });
      }
      if (day >= ONBOARDING_DAYS.devicesCheck && !active && (await once(`onb-dev-${c.id}`))) {
        await requestApproval(ctx, { key: "V3", customerId: c.id, team: "service", kind: "onboarding_call", refId: c.id, title: `Onboarding call: ${c.businessName ?? c.name}`, detail: `Day ${ONBOARDING_DAYS.devicesCheck}: ${c.appActivatedAt ? "devices not reporting" : "app still not set up, devices not in use"}.`, recommendation: "Call to set up the app together and check every device is online." });
        await recordRun(ctx, { key: "V3", customerId: c.id, trigger: `Onboarding day ${ONBOARDING_DAYS.devicesCheck}`, conditions: [{ label: "Devices active", passed: false }], actions: ["Onboarding call task created"], humanStep: "Service agent calls the customer", outcome: "pending_approval" });
        out.onboarding++;
      }
      if (day >= ONBOARDING_DAYS.survey && (await once(`onb-survey-${c.id}`))) {
        await sendMessage(ctx, { customerId: c.id, channel: "whatsapp", subject: "30 days with HomeSphere", body: `Hi ${first(c)}, it's been a month since installation. How satisfied are you so far (0–10)? Reply with a number.`, automationKey: "V3", kind: "survey" });
        await recordRun(ctx, { key: "V3", customerId: c.id, trigger: `Onboarding day ${ONBOARDING_DAYS.survey}`, conditions: [{ label: "30 days since installation", passed: true }], actions: ["CSAT survey sent"], outcome: "executed" });
        out.onboarding++;
      }
    }
  }

  if (ctx.mode === "legacy" || !(await isEnabled("V5"))) {
    return out;
  }

  // ── Offer non-response (V5): unanswered for 7 days
  await flushBatch();
  const offers = await db
    .select()
    .from(schema.communications)
    .where(and(eq(schema.communications.kind, "offer"), eq(schema.communications.status, "sent"), isNull(schema.communications.repliedAt), lte(schema.communications.createdAt, new Date(ctx.now.getTime() - 7 * DAY)), gte(schema.communications.createdAt, new Date(ctx.now.getTime() - 60 * DAY))));
  const bump = new Map<number, number>();
  for (const o of offers) if (await once(`offer-nr-${o.id}`)) bump.set(o.customerId, (bump.get(o.customerId) ?? 0) + 1);
  if (bump.size) {
    const rows = await db.select().from(schema.customers).where(inArray(schema.customers.id, [...bump.keys()]));
    for (const c of rows) {
      const n = c.offerNonResponses + (bump.get(c.id) ?? 0);
      await db.update(schema.customers).set({ offerNonResponses: n }).where(eq(schema.customers.id, c.id));
      await logActivity(ctx, { customerId: c.id, team: "service", type: "telemetry", title: `No reply to offer after 7 days (${n} in a row)`, automationKey: "V5" });
      out.nonResponses++;
    }
  }

  // ── Care win-back (V5) and preventive visits (V3)
  const expired = await db.select().from(schema.customers).where(and(eq(schema.customers.status, "customer"), eq(schema.customers.careStatus, "expired")));
  const covered = await db.select().from(schema.customers).where(and(eq(schema.customers.status, "customer"), inArray(schema.customers.entitlement, ["care", "amc"])));
  const dueVisits = covered.filter((c) => preventiveDue(c, ctx.now));
  const ids = [...new Set([...expired.map((c) => c.id), ...dueVisits.map((c) => c.id)])];
  const tickets = ids.length ? await db.select().from(schema.tickets).where(inArray(schema.tickets.customerId, ids)) : [];
  const lastOffer = new Map<number, Date>();
  if (expired.length) {
    const sent = await db.select({ customerId: schema.communications.customerId, at: schema.communications.createdAt }).from(schema.communications).where(and(eq(schema.communications.automationKey, "V5"), inArray(schema.communications.customerId, expired.map((c) => c.id))));
    for (const s of sent) if (!lastOffer.has(s.customerId) || lastOffer.get(s.customerId)! < s.at) lastOffer.set(s.customerId, s.at);
  }
  let budget = DAILY_CAP;
  for (const c of expired) {
    const wb = winbackRoute(c, ctx.now);
    if (!wb.eligible || budget <= 0) continue;
    const open = tickets.filter((t) => t.customerId === c.id && t.status !== "resolved");
    const gate = healthGate({ segment: c.segment, products: c.products, careStatus: c.careStatus, warrantyEndDate: c.warrantyEndDate, careRenewalDate: c.careRenewalDate, openTickets: open.length, serviceHold: c.serviceHold, lastCsat: c.lastCsat, lastOfferAt: lastOffer.get(c.id) ?? null, churnLevel: c.churnScore >= 50 ? "high" : c.churnScore >= 30 ? "medium" : "low", health: ctx.partB ? c.health : null, healthStale: ctx.partB && c.healthStale }, ctx.now);
    const period = Math.floor(ctx.now.getTime() / (14 * DAY));
    if (!gate.passed) {
      if (await once(`v5-winback-blocked-${c.id}-${period}`)) {
        const failed = gate.checks.filter((x) => !x.passed).map((x) => x.label);
        await recordRun(ctx, { key: "V5", customerId: c.id, trigger: `Care expired ${wb.daysExpired} days ago — win-back check`, conditions: [{ label: "Expired ≥ 7 days, not on hold", passed: true }, ...gate.checks], actions: ["Win-back offer NOT sent — health gate failed", `Fix first: ${failed.join(" · ")}`], outcome: "suppressed" });
        await logActivity(ctx, { customerId: c.id, team: "service", type: "suppressed", title: "Care win-back blocked by the health gate", detail: failed.join(" · "), automationKey: "V5" });
        out.winbackBlocked++;
      }
      continue;
    }
    if (!(await once(`v5-winback-${c.id}-${c.careRenewalDate!.getTime()}`))) continue;
    budget--;
    out.winback++;
    if (wb.route === "offer") {
      await sendMessage(ctx, { customerId: c.id, channel: "whatsapp", subject: "Come back to HomeSphere Care — 1 month free", body: `Hi ${first(c)}, your HomeSphere Care plan ended ${wb.daysExpired} days ago. Restart it this week and the first month is on us — cloud recordings, priority support and your yearly check-up. Reply YES to restart.`, automationKey: "V5", kind: "offer" });
    } else {
      await requestApproval(ctx, { key: "V5", customerId: c.id, team: "service", kind: "winback_offer", refId: c.id, title: `Care win-back: ${c.businessName ?? c.name}`, detail: `Care expired ${wb.daysExpired} days ago. Healthy account (all gate checks passed).`, recommendation: "Account owner calls with a tailored renewal (1 free month or a free health check)." });
    }
    await recordRun(ctx, { key: "V5", customerId: c.id, trigger: `Care expired ${wb.daysExpired} days ago — win-back check`, conditions: [{ label: "Expired ≥ 7 days, not on hold", passed: true }, ...gate.checks], actions: [wb.route === "offer" ? "1 free month offered on WhatsApp" : "Sent to account owner for approval"], humanStep: wb.route === "approval" ? "Account owner approves Premium / Business win-back" : null, outcome: wb.route === "offer" ? "executed" : "pending_approval" });
  }

  if (await isEnabled("V3")) {
    let visits = DAILY_CAP;
    for (const c of dueVisits) {
      if (visits <= 0) break;
      if (c.serviceHold) continue;
      if (!(await once(`prev-${c.id}-${(c.lastPreventiveVisitAt ?? c.createdAt).getTime()}`))) continue;
      const when = new Date(ctx.now.getTime() + 7 * DAY);
      when.setUTCHours(4, 30, 0, 0);
      await db.insert(schema.appointments).values({ customerId: c.id, type: "preventive", technician: ["Suresh Yadav", "Imran Khan", "Ravi Teja", "Manoj Patil", "Anil Kumar"][c.id % 5], scheduledAt: when, note: c.entitlement === "amc" ? "Quarterly AMC preventive visit" : "Annual Care check-up", mode: ctx.mode, createdAt: ctx.now });
      await sendMessage(ctx, { customerId: c.id, channel: "whatsapp", body: `Hi ${first(c)}, your ${c.entitlement === "amc" ? "quarterly AMC" : "yearly HomeSphere Care"} check-up is booked for ${fmt(when)}, 10:00 am. Reply CHANGE to pick another slot.`, automationKey: "V3" });
      await recordRun(ctx, { key: "V3", customerId: c.id, trigger: "Daily preventive-maintenance check", conditions: [{ label: c.entitlement === "amc" ? "AMC: > 91 days since last visit" : "Care: > 11 months since last visit", passed: true }], actions: ["Preventive visit booked", "Customer told on WhatsApp"], outcome: "executed" });
      visits--;
      out.preventive++;
    }
  }
  return out;
}
