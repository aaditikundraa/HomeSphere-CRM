import { db, schema } from "@/db";
import { and, desc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { Ctx, ContactGuard, DAY, inr, isEnabled, loadContactGuard, logActivity, notify, once, recordRun, requestApproval, resetPolicyCache, sendMessage, flushBatch } from "../core";
import { analyseSentiment, chatbotReply } from "../ai";
import {
  AgentInfo,
  ESCALATION_LABEL,
  TICKET_CATEGORIES,
  churnScore,
  escalationTarget,
  growthOpportunity,
  healthGate,
  pickAgent,
  ticketPriority,
} from "./scoring";
import { createEnquiry } from "./marketing";
import type { HandoverPack } from "@/db/schema";
import { healthInputFrom, healthScore } from "./shared/health";
import { billingFresh, writeHealth } from "./shared/dataSources";
import { levelFor, logPriority } from "./shared/priority";

/** Service agents with their current open-ticket load (2 queries). */
export async function agentsWithLoad(): Promise<AgentInfo[]> {
  const agents = await db.select().from(schema.serviceAgents);
  const loads = await db
    .select({ agentId: schema.tickets.assignedAgentId, n: sql<number>`count(*)::int` })
    .from(schema.tickets)
    .where(ne(schema.tickets.status, "resolved"))
    .groupBy(schema.tickets.assignedAgentId);
  const m = new Map(loads.map((l) => [l.agentId, Number(l.n)]));
  return agents.map((a) => ({ ...a, openLoad: m.get(a.id) ?? 0 }));
}


export async function createTicket(
  ctx: Ctx,
  input: {
    customerId: number;
    channel: string;
    category: string;
    subject: string;
    description: string;
    source?: "customer" | "telemetry" | "social" | "chatbot";
    createdAt?: Date;
    /** Fixed sentiment for scripted demos, so the outcome never depends on the AI's wording. */
    sentiment?: "positive" | "neutral" | "negative" | "very_negative";
  },
) {
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, input.customerId));
  if (!c) throw new Error("Customer not found");
  const createdAt = input.createdAt ?? ctx.now;
  const { sentiment, by } = input.sentiment ? { sentiment: input.sentiment, by: "rules" as const } : await analyseSentiment(`${input.subject}. ${input.description}`);
  const since = new Date(createdAt.getTime() - 30 * DAY);
  const prior = await db
    .select()
    .from(schema.tickets)
    .where(and(eq(schema.tickets.customerId, c.id), gte(schema.tickets.createdAt, since)));
  const complaints30 = prior.filter((t) => t.isComplaint).length;
  const devices = await db.select().from(schema.devices).where(and(eq(schema.devices.customerId, c.id), ne(schema.devices.status, "removed")));
  // Part 2: a fault reported with negative sentiment also counts as a complaint (deck: "3rd complaint in 30 days").
  const isComplaint = input.category === "complaint" || sentiment === "very_negative" || (ctx.partB && sentiment === "negative");

  let priority: "P1" | "P2" | "P3" | "P4" = "P3";
  let score = 0;
  let reasons: string[] = ["Legacy: first-in-first-out queue"];
  let queue = "General queue";
  let slaHours = 24;
  let agent: { id: number; name: string } | null = null;
  let agentReason: string[] = [];
  const legacy = ctx.mode === "legacy" || !(await isEnabled("V1"));
  if (!legacy) {
    const p = ticketPriority({
      category: input.category,
      segment: c.segment,
      lifetimeValue: c.lifetimeValue,
      deviceCount: devices.length,
      createdAt,
      complaints30,
      sentiment,
      entitlement: c.entitlement,
    });
    priority = p.priority;
    score = p.score;
    reasons = p.reasons;
    queue = p.queue;
    slaHours = p.slaHours;
    const pick = pickAgent({ category: input.category, city: c.city, segment: c.segment }, await agentsWithLoad());
    if (pick) {
      agent = pick.agent;
      agentReason = pick.reasons;
    }
  }
  const acknowledged = !legacy && input.source !== "chatbot";

  const [t] = await db
    .insert(schema.tickets)
    .values({
      customerId: c.id,
      channel: input.channel,
      source: input.source ?? "customer",
      category: input.category,
      subject: input.subject,
      description: input.description,
      priority,
      priorityScore: score,
      priorityReasons: reasons,
      sentiment,
      isComplaint,
      queue,
      slaDueAt: new Date(createdAt.getTime() + slaHours * 3600_000),
      slaHours,
      assignedAgentId: agent?.id ?? null,
      agentReason,
      firstResponseAt: acknowledged ? createdAt : null,
      mode: ctx.mode,
      createdAt,
    })
    .returning();

  await logActivity(ctx, {
    customerId: c.id,
    team: "service",
    type: "ticket",
    title: `Ticket #${t.id} (${priority}) via ${input.channel}: ${input.subject}`,
    detail: input.description,
    automationKey: legacy ? undefined : "V1",
  });

  if (legacy) {
    await recordRun(ctx, {
      key: "V1",
      customerId: c.id,
      trigger: `Ticket via ${input.channel}`,
      conditions: [{ label: "Legacy — processed in order of arrival", passed: true }],
      actions: ["Added to the end of the general queue", "No customer context shown to agent"],
      outcome: "executed",
    });
    return t;
  }

  const openDeals = await db
    .select()
    .from(schema.deals)
    .where(and(eq(schema.deals.customerId, c.id), inArray(schema.deals.stage, ["contact", "needs", "site_visit", "proposal", "negotiation"])));
  await recordRun(ctx, {
    key: "V1",
    customerId: c.id,
    trigger: `Ticket via ${input.channel}${input.source === "telemetry" ? " (device telemetry)" : ""}`,
    conditions: [
      { label: "Severity", passed: true, value: TICKET_CATEGORIES[input.category]?.severity ?? "partial" },
      { label: "Segment", passed: true, value: c.segment },
      { label: "Complaints in last 30 days", passed: complaints30 > 0, value: String(complaints30) },
      { label: `Sentiment (${by === "ai" ? "AI" : "rules"})`, passed: sentiment === "negative" || sentiment === "very_negative", value: sentiment.replace("_", " ") },
      { label: "Entitlement", passed: c.entitlement !== "none", value: c.entitlement === "amc" ? "Business AMC (4 h SLA)" : c.entitlement === "care" ? "HomeSphere Care" : "none" },
      { label: "Priority score", passed: true, value: `${score} → ${priority}` },
    ],
    actions: [
      `Priority ${priority} · SLA ${slaHours} h`,
      `Routed to ${queue}`,
      agent ? `Assigned to ${agent.name} — ${agentReason.filter((r) => !r.includes("(+0)")).join(", ")}` : "No agent available — team queue",
      ...reasons,
      `Customer 360 attached: ${inr(c.lifetimeValue)} lifetime · ${c.referralsCount} referrals · ${complaints30} recent complaints · ${openDeals.length} open sales deals`,
    ],
    humanStep: priority === "P1" ? "Named engineer owns the ticket; agent can override priority" : "Agent can override priority with a reason",
    outcome: "executed",
  });

  await notify(ctx, {
    team: "service",
    title: `${priority === "P1" ? "🚨 " : ""}${priority} ticket: ${c.businessName ?? c.name}`,
    body: `${input.subject} · ${queue}${agent ? ` · ${agent.name}` : ""}`,
    severity: priority === "P1" ? "critical" : priority === "P2" ? "warning" : "info",
    link: `/service/tickets/${t.id}`,
  });

  if (input.source !== "chatbot") {
    const eta = priority === "P1" ? "An engineer will call you within 15 minutes." : priority === "P2" ? "Our team will contact you within 4 hours." : "We'll get back to you within 24 hours.";
    await sendMessage(ctx, {
      customerId: c.id,
      channel: "whatsapp",
      body:
        input.source === "telemetry"
          ? `Hi ${c.name.split(" ")[0]}, we noticed your ${input.subject.toLowerCase().replace("detected offline", "").trim()} went offline. Quick fix: unplug it for 10 seconds and plug it back in. We've opened ticket #${t.id} and are monitoring it — ${eta}`
          : `Hi ${c.name.split(" ")[0]}, we've received your request (ticket #${t.id}): "${input.subject}". ${eta}`,
      automationKey: "V1",
    });
  }

  await evaluateRisk(ctx, t.id, complaints30);
  if (input.category === "add_device") {
    await createEnquiry(ctx, {
      name: c.name,
      email: c.email,
      phone: c.phone,
      city: c.city,
      segment: c.segment,
      propertyType: c.propertyType,
      homeOwner: c.homeOwner,
      businessName: c.businessName,
      source: "Website",
      enquiry: "existing_customer",
      productInterest: "smart_lock",
      budget: null,
    });
  }
  return t;
}

/** V4 — risk escalation and cross-team service hold. */
async function evaluateRisk(ctx: Ctx, ticketId: number, complaints30: number) {
  if (!(await isEnabled("V4"))) return;
  const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId));
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, t.customerId));
  const highValue = c.lifetimeValue >= 100000 || c.segment === "C" || c.segment === "D";
  const conds = [
    { label: "Very negative sentiment", passed: t.sentiment === "very_negative" },
    { label: "3rd+ complaint in 30 days", passed: t.isComplaint && complaints30 >= 2, value: String(complaints30 + (t.isComplaint ? 1 : 0)) },
    { label: "Public social-media post", passed: t.source === "social" },
    { label: "P1 for a high-value customer", passed: t.priority === "P1" && highValue },
  ];
  // Part 2 (deck, Scenario B): negative sentiment + 3 complaints in 30 days + LTV ≥ ₹1 lakh → hold.
  const partBRule = ctx.partB && (t.sentiment === "negative" || t.sentiment === "very_negative") && t.isComplaint && complaints30 >= 2 && c.lifetimeValue >= 100000;
  if (ctx.partB) conds.push({ label: "Negative sentiment + 3 complaints in 30 days + LTV ≥ ₹1 lakh", passed: partBRule });
  const escalate = conds.slice(0, 3).some((x) => x.passed) || partBRule;
  const vipP1 = conds[3].passed;
  if (!escalate && !vipP1) return;

  if (escalate) {
    const reason = conds.filter((x) => x.passed).map((x) => x.label).join(" · ");
    await db.update(schema.tickets).set({ status: "escalated" }).where(eq(schema.tickets.id, ticketId));
    await db.update(schema.customers).set({ serviceHold: true, serviceHoldReason: `Ticket #${ticketId}: ${reason}` }).where(eq(schema.customers.id, c.id));
    const openDeals = await db
      .select()
      .from(schema.deals)
      .where(and(eq(schema.deals.customerId, c.id), inArray(schema.deals.stage, ["contact", "needs", "site_visit", "proposal", "negotiation"])));
    const renewalSoon = c.careStatus === "active" && c.careRenewalDate && c.careRenewalDate.getTime() - ctx.now.getTime() <= 30 * DAY;
    // Part B: paused opportunities are marked, and the priority resolver records why service wins.
    if (ctx.partB && openDeals.length) await db.update(schema.deals).set({ holdStatus: "on hold – service" }).where(inArray(schema.deals.id, openDeals.map((d) => d.id)));
    resetPolicyCache();
    // Renewal due during a hold: cover is extended by 30 days so the customer is never without Care.
    if (ctx.partB && renewalSoon && c.careRenewalDate && (await once(`v4-care-extend-${c.id}-${c.careRenewalDate.getTime()}`))) {
      await db.update(schema.customers).set({ careRenewalDate: new Date(c.careRenewalDate.getTime() + 30 * DAY) }).where(eq(schema.customers.id, c.id));
      await logActivity(ctx, { customerId: c.id, team: "service", type: "care_extended", title: "Care cover auto-extended by 30 days during the service hold", detail: "Renewal reminders are held; the customer is never without cover.", automationKey: "V4" });
    }
    const security = ["security", "lock", "smart_lock", "camera"].some((k) => t.category.includes(k)) && t.priority === "P1";
    if (ctx.partB) await logPriority(ctx.now, c.id, [
      { key: "V4", level: levelFor("V4", { securityCritical: security }), action: security ? "P1 security recovery + service hold" : "Service recovery + hold" },
      ...(openDeals.length ? [{ key: "S5", level: "sales" as const, action: `${openDeals.length} open opportunity(ies)` }] : []),
      { key: "M3", level: "marketing" as const, action: "Scheduled campaigns" },
      ...(renewalSoon ? [{ key: "V5", level: "retention" as const, action: "Care renewal reminder" }] : []),
    ]);
    await sendMessage(ctx, {
      customerId: c.id,
      channel: "email",
      subject: "We're sorry — a senior manager is now handling your case",
      body: `We're truly sorry for the experience you've had. Your case (ticket #${ticketId}) has been escalated to our senior service manager, who will call you personally within the hour.\n\nWe've paused all promotional messages to you until this is fully resolved.`,
      automationKey: "V4",
    });
    await notify(ctx, { team: "manager", title: `⚠️ Escalation: ${c.businessName ?? c.name}`, body: reason, severity: "critical", link: `/service/tickets/${ticketId}` });
    await notify(ctx, { team: "service", title: `Escalated: ticket #${ticketId}`, body: reason, severity: "critical", link: `/service/tickets/${ticketId}` });
    if (openDeals.length) await notify(ctx, { team: "sales", title: `Selling paused: ${c.name}`, body: `Service hold — ${openDeals.length} open opportunity(ies) paused`, severity: "warning", link: `/customers/${c.id}` });
    await notify(ctx, { team: "marketing", title: `Campaigns suppressed: ${c.name}`, body: "Customer on service hold", severity: "info", link: `/customers/${c.id}` });
    await requestApproval(ctx, {
      key: "V4",
      customerId: c.id,
      team: "service",
      kind: "escalation_call",
      refId: ticketId,
      title: `Senior manager call: ${c.businessName ?? c.name}`,
      detail: `${reason}. Lifetime value ${inr(c.lifetimeValue)}, ${c.referralsCount} referrals.`,
      recommendation: "Call the customer personally, agree a recovery plan, and record the outcome.",
    });
    await logActivity(ctx, { customerId: c.id, team: "service", type: "escalation", title: "Escalated to senior manager — service hold ON", detail: reason, automationKey: "V4" });
    await recordRun(ctx, {
      key: "V4",
      customerId: c.id,
      trigger: `Ticket #${ticketId} evaluated`,
      conditions: conds,
      actions: [
        "Escalated to senior service manager",
        "Service hold ON → marketing suppressed (M3)",
        openDeals.length ? `${openDeals.length} sales opportunity(ies) paused (S3/S5)` : "No open sales opportunities",
        renewalSoon ? "Renewal reminder held until resolved (V5)" : "No renewal due",
        "Personal acknowledgement email sent",
      ],
      humanStep: "Senior manager calls the customer and decides the recovery",
      outcome: "pending_approval",
    });
    for (const d of openDeals) {
      const { refreshDeal } = await import("./sales");
      await refreshDeal(ctx, d.id);
    }
  } else if (vipP1) {
    await notify(ctx, { team: "manager", title: `P1 for high-value customer: ${c.name}`, body: t.subject, severity: "warning", link: `/service/tickets/${ticketId}` });
    await recordRun(ctx, {
      key: "V4",
      customerId: c.id,
      trigger: `Ticket #${ticketId} evaluated`,
      conditions: conds,
      actions: ["Service manager informed of a P1 for a high-value customer", "No service hold (not a complaint)"],
      outcome: "executed",
    });
  }
}

export async function overridePriority(ctx: Ctx, ticketId: number, priority: "P1" | "P2" | "P3" | "P4", reason: string, by: string) {
  const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId));
  await db
    .update(schema.tickets)
    .set({ priority, priorityOverridden: true, priorityReasons: [...t.priorityReasons, `Overridden to ${priority} by ${by}: ${reason}`] })
    .where(eq(schema.tickets.id, ticketId));
  await logActivity(ctx, { customerId: t.customerId, team: "service", type: "override", title: `Priority overridden ${t.priority} → ${priority}`, detail: `${by}: ${reason}`, automationKey: "V1" });
}

export async function resolveTicket(ctx: Ctx, ticketId: number, csat: number | null, note: string, by: string) {
  const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId));
  if (!t) throw new Error("Ticket not found");
  await db.update(schema.tickets).set({ status: "resolved", resolvedAt: ctx.now }).where(eq(schema.tickets.id, ticketId));
  if (csat != null) await db.update(schema.customers).set({ lastCsat: csat }).where(eq(schema.customers.id, t.customerId));
  await logActivity(ctx, { customerId: t.customerId, team: "service", type: "resolved", title: `Ticket #${ticketId} resolved by ${by}`, detail: `${note}${csat != null ? ` · CSAT ${csat}/5` : ""}` });

  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, t.customerId));
  const stillOpen = await db
    .select()
    .from(schema.tickets)
    .where(and(eq(schema.tickets.customerId, c.id), inArray(schema.tickets.status, ["open", "in_progress", "escalated"])));
  const openRisk = stillOpen.filter((x) => x.isComplaint || x.status === "escalated");

  if (c.serviceHold && openRisk.length === 0 && ctx.mode === "onesphere") {
    await db.update(schema.customers).set({ serviceHold: false, serviceHoldReason: null }).where(eq(schema.customers.id, c.id));
    await db.update(schema.deals).set({ holdStatus: null }).where(eq(schema.deals.customerId, c.id));
    resetPolicyCache();
    await logActivity(ctx, { customerId: c.id, team: "service", type: "hold_lifted", title: "Service hold lifted — complaint resolved", automationKey: "V4" });
    await recordRun(ctx, {
      key: "V4",
      customerId: c.id,
      trigger: `Ticket #${ticketId} resolved`,
      conditions: [{ label: "No open complaints / escalations", passed: true }, { label: "CSAT collected", passed: csat != null, value: csat != null ? `${csat}/5` : "—" }],
      actions: ["Service hold lifted", "Marketing & Sales outreach resumed"],
      outcome: "executed",
    });
    const deals = await db.select().from(schema.deals).where(eq(schema.deals.customerId, c.id));
    const { refreshDeal } = await import("./sales");
    for (const d of deals) await refreshDeal(ctx, d.id);
    // V5 — held renewal goes out now, with goodwill
    if (c.careStatus === "active" && c.careRenewalDate && c.careRenewalDate.getTime() - ctx.now.getTime() <= 30 * DAY && (await once(`v5-held-renewal-${c.id}-${c.careRenewalDate.getTime()}`))) {
      await sendMessage(ctx, {
        customerId: c.id,
        channel: "email",
        subject: "Your HomeSphere Care renewal — with our thanks for your patience",
        body: `Now that your issue is resolved, here's a reminder that your HomeSphere Care plan renews on ${c.careRenewalDate.toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" })}.\n\nAs an apology for the trouble, we've added one extra month of Care at no cost.`,
        automationKey: "V5",
      });
      await recordRun(ctx, { key: "V5", customerId: c.id, trigger: "Complaint resolved", conditions: [{ label: "Renewal was held during complaint", passed: true }], actions: ["Renewal reminder released with 1 free month goodwill"], outcome: "executed" });
    }
  }

  // Satisfaction loop: a manual CSAT is routed straight away; otherwise the survey goes out automatically.
  const { routeSurvey, sendSurvey } = await import("./lifecycle");
  if (csat != null) {
    await db.update(schema.tickets).set({ csat }).where(eq(schema.tickets.id, ticketId));
    await routeSurvey(ctx, c.id, csat, null);
  } else if (ctx.mode === "onesphere" && !t.surveySentAt) {
    await sendSurvey(ctx, ticketId);
  }
}

/** V1 — proactive ticket from device telemetry. */
export async function deviceOffline(ctx: Ctx, deviceId: number) {
  const [d] = await db.select().from(schema.devices).where(eq(schema.devices.id, deviceId));
  if (!d) throw new Error("Device not found");
  await db.update(schema.devices).set({ status: "offline", lastSeenAt: new Date(ctx.now.getTime() - 35 * 60_000) }).where(eq(schema.devices.id, deviceId));
  if (ctx.mode === "legacy") {
    await logActivity(ctx, { customerId: d.customerId, team: "service", type: "telemetry", title: `${d.type} (${d.location}) went offline`, detail: "Legacy: nobody is alerted until the customer calls" });
    await recordRun(ctx, { key: "V1", customerId: d.customerId, trigger: "Device offline (telemetry)", conditions: [{ label: "Legacy — telemetry not connected to service", passed: true }], actions: ["No action"], outcome: "skipped" });
    return null;
  }
  const category = d.type.toLowerCase().includes("lock") ? "lock_malfunction" : "camera_offline";
  return createTicket(ctx, {
    customerId: d.customerId,
    channel: "Device telemetry",
    source: "telemetry",
    category,
    subject: `${d.type} (${d.location}) detected offline`,
    description: `No heartbeat from ${d.type} at ${d.location} for 35 minutes. Detected automatically.`,
  });
}

export async function socialMention(ctx: Ctx, customerId: number, text: string) {
  if (ctx.mode === "legacy") {
    await logActivity(ctx, { customerId, team: "marketing", type: "social", title: "Negative post on social media", detail: `${text}\n(Legacy: not monitored — managers learn about it later)` });
    return null;
  }
  return createTicket(ctx, { customerId, channel: "Social media", source: "social", category: "complaint", subject: "Negative public post about HomeSphere", description: text });
}

/** V3 — installation scheduling. */
export async function scheduleInstallation(ctx: Ctx, customerId: number, dealId: number | null, handover: HandoverPack | null = null) {
  const when = new Date(ctx.now.getTime() + 3 * DAY);
  when.setUTCHours(4, 30, 0, 0); // 10:00 IST
  const techs = ["Suresh Yadav", "Imran Khan", "Ravi Teja", "Manoj Patil", "Anil Kumar"];
  const technician = techs[customerId % techs.length];
  const [a] = await db.insert(schema.appointments).values({ customerId, dealId, type: "installation", technician, scheduledAt: when, handover, mode: ctx.mode, createdAt: ctx.now }).returning();
  await sendMessage(ctx, {
    customerId,
    channel: "email",
    subject: "Your HomeSphere installation is scheduled",
    body: `Your installation is booked for ${when.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" })}, 10:00 am – 12:00 pm, with technician ${technician}.\n\nWe'll send a reminder the day before and a live ETA when ${technician.split(" ")[0]} is on the way.`,
    automationKey: "V3",
  });
  await logActivity(ctx, { customerId, team: "service", type: "appointment", title: `Installation scheduled with ${technician}`, automationKey: "V3" });
  await recordRun(ctx, {
    key: "V3",
    customerId,
    trigger: "Deal won",
    conditions: [{ label: "Installation required", passed: true }],
    actions: ["Installation job created", "Slot confirmed by email", "Reminders scheduled (24 h, 2 h, ETA)", ...(handover ? [`Handover pack attached for ${technician}: ${handover.decisionMakers.length} decision maker(s), ${handover.promises.length} promise(s)`] : [])],
    outcome: "executed",
  });
  return a;
}

/** V3 — missed visit recovery. */
export async function appointmentMissed(ctx: Ctx, appointmentId: number) {
  const [a] = await db.select().from(schema.appointments).where(eq(schema.appointments.id, appointmentId));
  if (!a) throw new Error("Appointment not found");
  await db.update(schema.appointments).set({ status: "missed" }).where(eq(schema.appointments.id, appointmentId));
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, a.customerId));
  const since = new Date(ctx.now.getTime() - 30 * DAY);
  const misses = (await db.select().from(schema.appointments).where(and(eq(schema.appointments.customerId, c.id), eq(schema.appointments.status, "missed"), gte(schema.appointments.scheduledAt, since)))).length;
  await logActivity(ctx, { customerId: c.id, team: "service", type: "missed", title: `${a.type === "installation" ? "Installation" : "Visit"} missed (${a.technician})`, detail: `${misses} missed visit(s) in 30 days` });

  if (ctx.mode === "legacy" || !(await isEnabled("V3"))) {
    await recordRun(ctx, { key: "V3", customerId: c.id, trigger: "Visit missed", conditions: [{ label: "Legacy — no recovery process", passed: true }], actions: ["Nothing happens until the customer complains"], outcome: "skipped" });
    return;
  }
  const next = new Date(ctx.now.getTime() + 1 * DAY);
  next.setUTCHours(3, 30, 0, 0); // 9:00 IST first slot
  await db.insert(schema.appointments).values({ customerId: c.id, dealId: a.dealId, type: a.type, technician: "Senior technician — Deepak Sharma", scheduledAt: next, priority: true, rescheduledFromId: a.id, mode: ctx.mode, createdAt: ctx.now });
  await sendMessage(ctx, {
    customerId: c.id,
    channel: "whatsapp",
    body: `We're very sorry, ${c.name.split(" ")[0]} — our technician did not reach you as promised. We've booked you the first priority slot tomorrow at 9:00 am with a senior technician. Reply CHANGE if that doesn't suit you.`,
    automationKey: "V3",
  });
  const actions = ["Apology sent", "Priority slot booked within 24 h (senior technician)"];
  if (misses === 2) {
    await requestApproval(ctx, {
      key: "V3",
      customerId: c.id,
      team: "service",
      kind: "compensation",
      refId: appointmentId,
      title: `Goodwill gesture: ${c.name} (2nd missed visit)`,
      detail: `Two missed visits in 30 days. Lifetime value ${inr(c.lifetimeValue)}.`,
      recommendation: "Approve ₹1,000 service credit + free extra month of HomeSphere Care.",
    });
    actions.push("Goodwill compensation proposed to service manager");
  }
  if (misses >= 3) {
    await createTicket(ctx, {
      customerId: c.id,
      channel: "Phone",
      category: "complaint",
      subject: "Installation team failed to arrive — third time this month",
      description: "This is the third time in one month that the installation team did not arrive at the agreed time. This is unacceptable and I am fed up.",
    });
    actions.push("3rd miss → complaint escalated (V4)");
  }
  await recordRun(ctx, {
    key: "V3",
    customerId: c.id,
    trigger: "Technician marked visit missed",
    conditions: [{ label: "Missed visits in 30 days", passed: true, value: String(misses) }, { label: "2nd miss → compensation", passed: misses === 2 }, { label: "3rd miss → escalation", passed: misses >= 3 }],
    actions,
    humanStep: misses >= 2 ? "Service manager approves compensation / calls the customer" : null,
    outcome: misses === 2 ? "pending_approval" : "executed",
  });
}

/** V5 + V3 reminders + legacy calendar messages — daily. */
export async function serviceDaily(ctx: Ctx) {
  await flushBatch();
  const customers = await db.select().from(schema.customers).where(eq(schema.customers.status, "customer"));
  const tickets = await db.select().from(schema.tickets);
  const devices = await db.select().from(schema.devices);
  const lastOffers = await db
    .select({ customerId: schema.communications.customerId, createdAt: schema.communications.createdAt })
    .from(schema.communications)
    .where(and(eq(schema.communications.automationKey, "V5")))
    .orderBy(desc(schema.communications.createdAt));
  const lastOfferMap = new Map<number, Date>();
  for (const o of lastOffers) if (!lastOfferMap.has(o.customerId)) lastOfferMap.set(o.customerId, o.createdAt);

  let atRisk = 0;
  let offers = 0;
  const healthRows: { id: number; score: number; reasons: string[]; stale: boolean; changed: boolean }[] = [];
  const billing = ctx.partB ? await billingFresh(ctx.now) : { fresh: true, ageH: 0, at: null };
  if (!billing.fresh && (await once(`billing-stale-${Math.floor(ctx.now.getTime() / DAY)}`))) {
    await notify(ctx, { team: "manager", title: "Billing data is stale — renewals paused", body: `The last billing batch is ${Number.isFinite(billing.ageH) ? `${Math.round(billing.ageH)} h` : "missing"} old (limit 24 h). Care renewal reminders are paused until it arrives.`, severity: "critical", link: "/part-b/data-flow" });
  }
  const guard: ContactGuard = ctx.mode === "onesphere" && (await isEnabled("V5")) ? await loadContactGuard(ctx) : () => ({ defer: false, reason: "" });
  for (const c of customers) {
    const ct = tickets.filter((t) => t.customerId === c.id);
    const open = ct.filter((t) => t.status !== "resolved");
    const renewalDays = c.careRenewalDate ? (c.careRenewalDate.getTime() - ctx.now.getTime()) / DAY : null;

    if (ctx.mode === "legacy") {
      if (c.careStatus === "active" && renewalDays != null && renewalDays >= 0 && renewalDays <= 15 && (await once(`legacy-renew-${c.id}-${c.careRenewalDate!.getTime()}`))) {
        await sendMessage(ctx, {
          customerId: c.id,
          channel: "email",
          subject: "Renew HomeSphere Care today and save 10%",
          body: "Your HomeSphere Care subscription is due for renewal. Renew now and save 10%!",
          automationKey: "V5",
        });
        await recordRun(ctx, { key: "V5", customerId: c.id, trigger: "Calendar: renewal due", conditions: [{ label: "Legacy — sent regardless of open complaints", passed: true }], actions: ["Renewal promotion sent"], outcome: "executed" });
      }
      continue;
    }
    if (!(await isEnabled("V5"))) continue;

    const since60 = ctx.now.getTime() - 60 * DAY;
    const techComplaints60 = ct.filter((t) => t.createdAt.getTime() >= since60 && t.category !== "password" && t.category !== "billing" && t.category !== "installation_status").length;
    const negRecent = ct.some((t) => t.createdAt.getTime() >= since60 && (t.sentiment === "negative" || t.sentiment === "very_negative"));
    const removed = devices.filter((d) => d.customerId === c.id && d.status === "removed").length;
    const ch = churnScore({
      appUsageChange: c.appUsageChange,
      deviceUsageChange: c.deviceUsageChange,
      techComplaints60,
      lastCsat: c.lastCsat,
      careStatus: c.careStatus,
      offerNonResponses: c.offerNonResponses,
      negativeSentimentRecent: negRecent,
      devicesRemoved: removed,
    });
    if (ch.score !== c.churnScore) {
      await db.update(schema.customers).set({ churnScore: ch.score, churnReasons: ch.reasons }).where(eq(schema.customers.id, c.id));
    }
    // Shared health engine (Part B): 0–100 with reasons; telemetry silent > 7 days → stale.
    const h = healthScore(healthInputFrom(c, ct, devices.filter((d) => d.customerId === c.id), ctx.now), ctx.now);
    healthRows.push({ id: c.id, score: h.score, reasons: h.reasons, stale: h.stale, changed: h.score !== c.health || h.stale !== c.healthStale });
    if (ctx.partB && h.stale && (await once(`stale-checkin-${c.id}-${Math.floor(ctx.now.getTime() / (7 * DAY))}`))) {
      await logActivity(ctx, { customerId: c.id, team: "service", type: "task", title: "Check-in task: devices silent for more than 7 days", detail: "Health marked stale — no automated offers until telemetry is back. Call to check the system is still installed and online.", automationKey: "V5" });
      await notify(ctx, { team: "service", title: `Check-in: ${c.name}`, body: "Telemetry silent > 7 days — health is stale, offers paused.", severity: "warning", link: `/customers/${c.id}` });
    }
    if (ch.level === "high") {
      atRisk++;
      if (await once(`v5-churn-${c.id}-${Math.floor(ctx.now.getTime() / (30 * DAY))}`)) {
        const vip = c.segment === "C" || c.segment === "D" || c.lifetimeValue >= 100000;
        if (vip) {
          await requestApproval(ctx, {
            key: "V5",
            customerId: c.id,
            team: "service",
            kind: "retention_call",
            refId: c.id,
            title: `Retention call: ${c.businessName ?? c.name} (churn risk ${ch.score})`,
            detail: ch.reasons.join(" · "),
            recommendation: "Account owner calls to understand issues; offer a free health check of all devices.",
          });
        } else {
          await sendMessage(ctx, {
            customerId: c.id,
            channel: "whatsapp",
            body: `Hi ${c.name.split(" ")[0]}, we noticed you haven't been using the HomeSphere app much lately. Is everything working as expected? Reply HELP and we'll arrange a free remote health check of your devices.`,
            automationKey: "V5",
          });
        }
        await notify(ctx, { team: "service", title: `Churn risk: ${c.name}`, body: `Score ${ch.score} · ${ch.reasons[0] ?? ""}`, severity: "warning", link: `/customers/${c.id}` });
        await recordRun(ctx, {
          key: "V5",
          customerId: c.id,
          trigger: "Daily churn scoring",
          conditions: [{ label: "Churn score ≥ 50", passed: true, value: String(ch.score) }, ...ch.reasons.map((r) => ({ label: r, passed: true })), { label: "Premium / Business / LTV ≥ ₹1 L", passed: vip }],
          actions: [vip ? "Retention call task for account owner" : "Helpful check-in message sent", "Promotions suppressed for this customer"],
          humanStep: vip ? "Account owner calls the customer" : null,
          outcome: vip ? "pending_approval" : "executed",
        });
      }
    }

    // Renewal — held during complaints; paused while billing data is stale (> 24 h)
    if (c.careStatus === "active" && renewalDays != null && renewalDays >= 0 && renewalDays <= 15 && !billing.fresh) {
      if (await once(`v5-renew-billing-${c.id}-${Math.floor(ctx.now.getTime() / DAY)}`))
        await recordRun(ctx, { key: "V5", customerId: c.id, trigger: "Renewal due", conditions: [{ label: "Billing data fresh (≤ 24 h)", passed: false, value: Number.isFinite(billing.ageH) ? `${Math.round(billing.ageH)} h old` : "missing" }], actions: ["Renewal reminder paused — admin alerted"], outcome: "suppressed" });
    } else if (c.careStatus === "active" && renewalDays != null && renewalDays >= 0 && renewalDays <= 15) {
      if (c.serviceHold || open.some((t) => t.isComplaint)) {
        if (await once(`v5-renew-held-${c.id}-${c.careRenewalDate!.getTime()}`)) {
          await sendMessage(ctx, { customerId: c.id, channel: "email", subject: "HomeSphere Care renewal", body: "Renewal reminder", automationKey: "V5", suppressedReason: "Renewal held — open complaint / service hold" });
          await recordRun(ctx, {
            key: "V5",
            customerId: c.id,
            trigger: "Renewal due",
            conditions: [{ label: "Renewal within 15 days", passed: true, value: `${Math.ceil(renewalDays)} days` }, { label: "Open complaint / service hold", passed: true }],
            actions: ["Renewal reminder HELD until the complaint is resolved"],
            outcome: "suppressed",
          });
        }
      } else if (await once(`v5-renew-${c.id}-${c.careRenewalDate!.getTime()}`)) {
        await sendMessage(ctx, {
          customerId: c.id,
          channel: "email",
          subject: "Your HomeSphere Care renews soon",
          body: `Your HomeSphere Care plan renews on ${c.careRenewalDate!.toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" })}. This year Care stored footage from your cameras, gave you priority support and included your preventive maintenance visit. No action needed — it renews automatically, or reply to change your plan.`,
          automationKey: "V5",
        });
        await recordRun(ctx, { key: "V5", customerId: c.id, trigger: "Renewal due", conditions: [{ label: "Renewal within 15 days", passed: true }, { label: "Healthy relationship", passed: true }], actions: ["Value-based renewal reminder sent"], outcome: "executed" });
      }
    }

    // Development — health-gated
    const g = {
      segment: c.segment,
      products: c.products,
      careStatus: c.careStatus,
      warrantyEndDate: c.warrantyEndDate,
      careRenewalDate: c.careRenewalDate,
      openTickets: open.length,
      serviceHold: c.serviceHold,
      lastCsat: c.lastCsat,
      lastOfferAt: lastOfferMap.get(c.id) ?? null,
      churnLevel: ch.level,
      health: ctx.partB ? h.score : null,
      healthStale: ctx.partB && h.stale,
    };
    const offer = growthOpportunity(g, ctx.now);
    if (!offer) continue;
    const gate = healthGate(g, ctx.now);
    const key = `v5-offer-${c.id}-${offer.code}`;
    if (!gate.passed) {
      if (await once(`${key}-blocked-${Math.floor(ctx.now.getTime() / (14 * DAY))}`)) {
        await recordRun(ctx, {
          key: "V5",
          customerId: c.id,
          trigger: "Daily growth check",
          conditions: [{ label: `Opportunity: ${offer.title}`, passed: true }, ...gate.checks],
          actions: ["Offer NOT sent — health gate failed"],
          outcome: "suppressed",
        });
      }
      continue;
    }
    const cg = guard(c.id);
    if (cg.defer) {
      if (await once(`${key}-deferred-${Math.floor(ctx.now.getTime() / DAY)}`)) {
        await recordRun(ctx, { key: "V5", customerId: c.id, trigger: "Daily growth check", conditions: [{ label: `Opportunity: ${offer.title}`, passed: true }, { label: "Global contact guard", passed: false, value: cg.reason }], actions: [cg.reason], outcome: "suppressed" });
        await logActivity(ctx, { customerId: c.id, team: "service", type: "suppressed", title: cg.reason, detail: `Offer held for a day: ${offer.product}`, automationKey: "V5" });
      }
      continue;
    }
    if (!(await once(key))) continue;
    offers++;
    const vip = c.segment === "C" || c.segment === "D";
    if (vip) {
      await requestApproval(ctx, {
        key: "V5",
        customerId: c.id,
        team: "service",
        kind: "growth_offer",
        refId: c.id,
        title: `Offer for ${c.businessName ?? c.name}: ${offer.product}`,
        detail: offer.message,
        recommendation: `Account owner reviews and sends the ${offer.product} suggestion personally.`,
      });
    } else {
      await sendMessage(ctx, { customerId: c.id, channel: "email", subject: offer.title.split("→").pop()!.trim(), body: offer.message, automationKey: "V5", kind: "offer" });
    }
    await recordRun(ctx, {
      key: "V5",
      customerId: c.id,
      trigger: "Daily growth check",
      conditions: [{ label: `Opportunity: ${offer.title}`, passed: true }, ...gate.checks],
      actions: [vip ? "Sent to account owner for approval" : "Personalised suggestion sent", "Next offer not before 14 days"],
      humanStep: vip ? "Account owner approves Premium / Business offers" : null,
      outcome: vip ? "pending_approval" : "executed",
    });
  }

  await writeHealth(ctx.now, healthRows);

  // V3 — 24 h reminders
  if (ctx.mode === "onesphere" && (await isEnabled("V3"))) {
    const upcoming = await db.select().from(schema.appointments).where(eq(schema.appointments.status, "scheduled"));
    for (const a of upcoming) {
      const hrs = (a.scheduledAt.getTime() - ctx.now.getTime()) / 3600_000;
      if (hrs > 0 && hrs <= 36 && (await once(`v3-rem-${a.id}`))) {
        await sendMessage(ctx, {
          customerId: a.customerId,
          channel: "whatsapp",
          body: `Reminder: your HomeSphere ${a.type.replace("_", " ")} is on ${a.scheduledAt.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short", timeZone: "Asia/Kolkata" })} at ${a.scheduledAt.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })} with ${a.technician}. You'll get a live ETA when they're on the way.`,
          automationKey: "V3",
        });
      }
    }
  }
  return { atRisk, offers };
}

/** S1 via V5 — business opens a new branch. */
export async function newBranch(ctx: Ctx, customerId: number, branchCity: string) {
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, customerId));
  await db.update(schema.customers).set({ locations: c.locations + 1 }).where(eq(schema.customers.id, customerId));
  await logActivity(ctx, { customerId, team: "service", type: "branch", title: `New branch opening in ${branchCity}`, detail: "Recorded by service engineer during maintenance visit", automationKey: "V5" });
  if (ctx.mode === "legacy") return;
  await recordRun(ctx, {
    key: "V5",
    customerId,
    trigger: "Business customer opening a new location",
    conditions: [{ label: "Segment D", passed: c.segment === "D" }, { label: "Healthy relationship", passed: !c.serviceHold }],
    actions: ["New Sales opportunity created for the account owner (S1)"],
    outcome: "executed",
  });
  await createEnquiry(ctx, {
    name: c.name,
    email: c.email,
    phone: c.phone,
    city: c.city,
    segment: c.segment,
    propertyType: c.propertyType,
    homeOwner: c.homeOwner,
    businessName: c.businessName,
    source: "Business prospect list",
    enquiry: "business_quote",
    productInterest: "business_security",
    budget: 220000,
  });
}

/** V1 — a service user moves the ticket to another agent. */
export async function reassignAgent(ctx: Ctx, ticketId: number, agentId: number, by: string) {
  const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId));
  const [a] = await db.select().from(schema.serviceAgents).where(eq(schema.serviceAgents.id, agentId));
  if (!t || !a) throw new Error("Ticket or agent not found");
  await db
    .update(schema.tickets)
    .set({ assignedAgentId: a.id, agentReason: [`Reassigned to ${a.name} by ${by}`, ...t.agentReason.filter((r) => !r.startsWith("Reassigned"))] })
    .where(eq(schema.tickets.id, ticketId));
  await logActivity(ctx, { customerId: t.customerId, team: "service", type: "assignment", title: `Ticket #${ticketId} reassigned to ${a.name}`, detail: `by ${by}`, automationKey: "V1" });
}

/** V4 — escalation matrix: 75% of SLA → agent · breach → team lead (L2) · 2× SLA → service manager (L3). */
export async function checkEscalations(ctx: Ctx) {
  const open = await db.select().from(schema.tickets).where(ne(schema.tickets.status, "resolved"));
  if (ctx.mode === "legacy" || !(await isEnabled("V4"))) {
    const breached = open.filter((t) => t.slaDueAt && t.slaDueAt < ctx.now).length;
    if (breached && ctx.mode === "legacy" && (await once(`legacy-sla-${Math.floor(ctx.now.getTime() / (6 * 3600_000))}`))) {
      await recordRun(ctx, {
        key: "V4",
        trigger: "SLA check",
        conditions: [{ label: "Legacy — no SLA monitoring or escalation matrix", passed: true, value: `${breached} ticket(s) past due` }],
        actions: ["Nobody is alerted — managers find out when the customer complains"],
        outcome: "skipped",
      });
    }
    return { escalated: 0 };
  }
  const changes = open
    .map((t) => ({ t, target: escalationTarget(t, ctx.now) }))
    .filter((x) => x.target.level > x.t.escalationLevel);
  if (!changes.length) return { escalated: 0 };
  const agents = await db.select().from(schema.serviceAgents);
  const amap = new Map(agents.map((a) => [a.id, a]));
  const lead = agents.find((a) => a.level === "lead");
  const manager = agents.find((a) => a.level === "manager");
  const custIds = Array.from(new Set(changes.map((x) => x.t.customerId)));
  const cust = await db.select().from(schema.customers).where(inArray(schema.customers.id, custIds));
  const cmap = new Map(cust.map((c) => [c.id, c]));
  let escalated = 0;
  for (const { t, target } of changes) {
    const c = cmap.get(t.customerId);
    const who = (c?.businessName ?? c?.name) || `customer #${t.customerId}`;
    const agent = t.assignedAgentId ? amap.get(t.assignedAgentId) : undefined;
    const pct = Math.round(target.fraction * 100);
    const actions: string[] = [];
    if (target.level >= 1 && t.escalationLevel < 1) {
      await notify(ctx, { team: "service", title: `SLA 75% used: #${t.id}`, body: `${agent?.name ?? "Assigned agent"} — ${t.priority} for ${who} is due ${t.slaDueAt?.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}`, severity: "warning", link: `/service/tickets/${t.id}` });
      actions.push(`L1: ${agent?.name ?? "assigned agent"} warned (75% of SLA)`);
    }
    if (target.level >= 2 && t.escalationLevel < 2) {
      await notify(ctx, { team: "service", title: `SLA breached → team lead: #${t.id}`, body: `${lead?.name ?? "Team lead"} now owns the follow-up for ${who} (${t.priority}).`, severity: "critical", link: `/service/tickets/${t.id}` });
      actions.push(`L2: escalated to team lead ${lead?.name ?? ""}`.trim(), "Ticket status → escalated");
    }
    if (target.level >= 3 && t.escalationLevel < 3) {
      await requestApproval(ctx, {
        key: "V4",
        customerId: t.customerId,
        team: "service",
        kind: "sla_breach_review",
        refId: t.id,
        title: `SLA breach review: #${t.id} ${who} (${pct}% of SLA)`,
        detail: `${t.subject}. ${t.priority}, SLA ${t.slaHours ?? "?"} h, still ${t.status.replace("_", " ")}. Assigned: ${agent?.name ?? "—"}.`,
        recommendation: `${manager?.name ?? "Service manager"} calls the customer, takes ownership and records the recovery plan.`,
      });
      actions.push(`L3: service manager ${manager?.name ?? ""} review requested`.trim());
    }
    await db
      .update(schema.tickets)
      .set({ escalationLevel: target.level, status: target.level >= 2 ? "escalated" : t.status })
      .where(eq(schema.tickets.id, t.id));
    await logActivity(ctx, { customerId: t.customerId, team: "service", type: "escalation", title: `Ticket #${t.id}: ${ESCALATION_LABEL[target.level]}`, detail: pct > 200 ? `${Math.round((pct / 100) * (t.slaHours ?? 0))} h open against a ${t.slaHours ?? "?"} h SLA` : `${pct}% of a ${t.slaHours ?? "?"} h SLA used`, automationKey: "V4" });
    await recordRun(ctx, {
      key: "V4",
      customerId: t.customerId,
      trigger: `SLA check — ticket #${t.id}`,
      conditions: [
        { label: "Share of SLA used", passed: true, value: `${pct}%` },
        { label: "≥ 75% → warn the agent (L1)", passed: target.level >= 1 },
        { label: "≥ 100% → team lead (L2)", passed: target.level >= 2 },
        { label: "≥ 200% → service manager (L3)", passed: target.level >= 3 },
      ],
      actions,
      humanStep: target.level >= 3 ? "Service manager reviews the breach and calls the customer" : target.level >= 2 ? "Team lead takes over the follow-up" : "Agent acts before the deadline",
      outcome: target.level >= 3 ? "pending_approval" : "executed",
    });
    escalated++;
  }
  return { escalated };
}

/* ── V2 chatbot ── */
const INTENTS: { key: string; words: string[] }[] = [
  { key: "agent", words: ["agent", "human", "person", "call me", "talk to someone"] },
  { key: "security", words: ["lock not", "lock stopped", "can't open", "cannot open", "door won't", "locked out", "lock is not", "break in", "intruder"] },
  { key: "password", words: ["password", "forgot", "login", "log in", "reset"] },
  { key: "installation_status", words: ["installation", "install", "technician coming", "when will"] },
  { key: "billing", words: ["bill", "charge", "charged", "invoice", "subscription", "renewal", "care plan", "payment"] },
  { key: "wifi", words: ["wifi", "wi-fi", "offline", "not connecting", "camera not", "disconnected"] },
  { key: "cloud_storage", words: ["cloud", "recording", "footage", "storage", "playback"] },
  { key: "add_device", words: ["add another", "add a device", "new device", "buy another", "one more camera", "add lock", "add a lock"] },
];

export function detectIntent(text: string) {
  const t = text.toLowerCase();
  return INTENTS.find((i) => i.words.some((w) => t.includes(w)))?.key ?? "unknown";
}

export async function chatTurn(ctx: Ctx, customerId: number, sessionId: string, message: string) {
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, customerId));
  const add = async (role: "customer" | "bot" | "agent" | "system", body: string) =>
    db.insert(schema.chatMessages).values({ sessionId, customerId, role, body, createdAt: new Date() });
  await add("customer", message);
  const history = await db.select().from(schema.chatMessages).where(eq(schema.chatMessages.sessionId, sessionId));
  if (history.some((h) => h.role === "system" && h.body.startsWith("Handed over"))) {
    await add("agent", "An agent has your conversation and will reply here shortly.");
    return;
  }
  const intent = detectIntent(message);
  const { sentiment } = await analyseSentiment(message);
  const failures = history.filter((h) => h.role === "bot" && h.body.startsWith("Sorry, I didn't")).length;

  const handover = async (why: string, category: string) => {
    const t = await createTicket(ctx, {
      customerId,
      channel: "WhatsApp chatbot",
      source: "chatbot",
      category,
      subject: category === "lock_malfunction" ? "Smart lock not working (from chat)" : "Customer asked for help in chat",
      description: history.filter((h) => h.role === "customer").map((h) => h.body).join("\n"),
    });
    await add("bot", `I'm connecting you to a HomeSphere specialist now. I've shared our conversation so you don't need to repeat anything. (Ticket #${t.id}, priority ${t.priority})`);
    await db.update(schema.tickets).set({ firstResponseAt: ctx.now }).where(eq(schema.tickets.id, t.id));
    await add("system", `Handed over to agent — ${why}`);
    await recordRun(ctx, {
      key: "V2",
      customerId,
      trigger: "Chat message",
      conditions: [{ label: "Intent", passed: true, value: intent }, { label: "Sentiment", passed: sentiment.includes("negative"), value: sentiment }, { label: "Handover rule", passed: true, value: why }],
      actions: [`Handed over to agent with transcript · ticket #${t.id}`],
      humanStep: "Agent takes over the conversation",
      outcome: "executed",
    });
  };

  if (ctx.mode === "legacy" || !(await isEnabled("V2"))) {
    await add("bot", "Thank you for your message. All our agents are busy. Your request has been added to the queue and someone will respond within 24–48 hours.");
    await recordRun(ctx, { key: "V2", customerId, trigger: "Chat message", conditions: [{ label: "Legacy — no self-service; every chat waits for an agent", passed: true }, { label: "Intent", passed: true, value: intent }], actions: ["Queued for an agent (24–48 h)"], outcome: "skipped" });
    return;
  }
  if (intent === "security") return handover("Security-critical fault", "lock_malfunction");
  if (intent === "agent") return handover("Customer asked for a person", "technician_visit");
  if (sentiment === "very_negative" || (sentiment === "negative" && intent === "unknown")) return handover("Negative sentiment detected", "complaint");
  if (intent === "unknown") {
    if (failures >= 1) return handover("Bot could not understand twice", "technician_visit");
    await add("bot", "Sorry, I didn't quite get that. I can help with passwords, installation status, billing & subscription, Wi-Fi / camera issues, cloud recordings, or adding a device. Or type 'agent' to talk to a person.");
    return;
  }

  const appts = await db.select().from(schema.appointments).where(eq(schema.appointments.customerId, customerId)).orderBy(desc(schema.appointments.scheduledAt));
  const nextAppt = appts.find((a) => a.status === "scheduled");
  const fmt = (d: Date) => d.toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  const facts: Record<string, string> = {
    password: "Reset: open HomeSphere app → Login → 'Forgot password' → enter registered mobile → OTP → new password. Link also sent to registered email.",
    installation_status: nextAppt ? `Next ${nextAppt.type.replace("_", " ")}: ${fmt(nextAppt.scheduledAt)} with ${nextAppt.technician}. Status: ${nextAppt.status}.` : "No upcoming installation found on the account.",
    billing: `HomeSphere Care: ${c.careStatus}${c.careRenewalDate ? `, renews ${c.careRenewalDate.toDateString()}` : ""}. Care costs ₹4,999/year (homes) and includes 30-day cloud storage, remote monitoring, priority support and one preventive maintenance visit.`,
    wifi: "Troubleshooting: 1) Check router is on and 2.4 GHz band enabled. 2) Power-cycle the device for 10 s. 3) In the app, Device → Settings → Reconnect Wi-Fi. If still offline after 10 min, we will book a technician.",
    cloud_storage: c.careStatus === "active" ? "Cloud recordings: app → Device → Playback. Care includes 30 days of history." : "Cloud recordings need an active HomeSphere Care plan; without it only 24 h of local playback is available.",
    add_device: "We'll pass this to the customer's account manager, who will suggest compatible devices.",
  };
  if (intent === "add_device") {
    await createEnquiry(ctx, {
      name: c.name, email: c.email, phone: c.phone, city: c.city, segment: c.segment, propertyType: c.propertyType,
      homeOwner: c.homeOwner, businessName: c.businessName, source: "Website", enquiry: "existing_customer",
      productInterest: c.products.includes("smart_lock") ? "hub" : "smart_lock", budget: null,
    });
  }
  const ai = await chatbotReply(intent, message, facts[intent]);
  const templates: Record<string, string> = {
    password: "No problem! Open the HomeSphere app → tap Login → 'Forgot password' → enter your registered mobile number and the OTP. I've also emailed you a reset link. Anything else?",
    installation_status: nextAppt ? `Your ${nextAppt.type.replace("_", " ")} is booked for ${fmt(nextAppt.scheduledAt)} with ${nextAppt.technician}. You'll get a live ETA on WhatsApp when they're on the way.` : "I can't see an upcoming installation on your account. Would you like me to book one? Type 'agent' and a colleague will arrange it.",
    billing: facts.billing + " Would you like a copy of your last invoice?",
    wifi: "Let's fix that: 1) Make sure your router is on (2.4 GHz). 2) Unplug the device for 10 seconds and plug it back in. 3) In the app go to Device → Settings → Reconnect Wi-Fi. Still offline after 10 minutes? Reply 'agent' and I'll book a technician.",
    cloud_storage: facts.cloud_storage,
    add_device: "Great choice! I've passed your request to your HomeSphere account manager, who'll call you with options that work with the devices you already have.",
  };
  await add("bot", ai ?? templates[intent]);
  await recordRun(ctx, {
    key: "V2",
    customerId,
    trigger: "Chat message",
    conditions: [{ label: "Intent", passed: true, value: intent }, { label: "Sentiment", passed: false, value: sentiment }, { label: "Security-critical", passed: false, value: "no" }],
    actions: [intent === "add_device" ? "Answered and created a Sales lead (cross-team)" : "Resolved by self-service", ai ? "Reply by generative AI" : "Reply from knowledge template"],
    outcome: "executed",
  });
}

/** Agent Assist — the agent sends the (edited) suggested reply. */
export async function sendAssistReply(ctx: Ctx, ticketId: number, body: string, channel: "email" | "whatsapp", by: string) {
  const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId));
  if (!t) throw new Error("Ticket not found");
  await sendMessage(ctx, { customerId: t.customerId, channel, subject: channel === "email" ? `Re: ${t.subject}` : undefined, body, automationKey: "V2", sentBy: by });
  await db
    .update(schema.tickets)
    .set({ firstResponseAt: t.firstResponseAt ?? ctx.now, status: t.status === "open" ? "in_progress" : t.status })
    .where(eq(schema.tickets.id, ticketId));
  await recordRun(ctx, { key: "V2", customerId: t.customerId, trigger: `Agent used the suggested reply on #${ticketId}`, conditions: [{ label: "Agent reviewed and edited the draft", passed: true }], actions: [`Reply sent by ${channel}`, t.firstResponseAt ? "Follow-up message" : "First response recorded"], humanStep: `Sent by ${by}`, outcome: "executed" });
}
