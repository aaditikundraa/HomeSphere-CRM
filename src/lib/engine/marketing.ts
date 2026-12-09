import { db, schema } from "@/db";
import { createHandoff, handoffSlaHours, setOwner } from "./shared/ownership";
import { createPolicyCache, decideContact, dedupeKeyOf } from "./shared/contactPolicy";
import { passesHealthGate } from "./shared/health";
import { ensureHsId, linkIdentifier, normalizeMobile, resolveIdentity } from "./shared/identity";
import { and, eq, gte, inArray, isNull, or, desc } from "drizzle-orm";
import {
  Ctx,
  DAY,
  isEnabled,
  logActivity,
  notify,
  recordRun,
  requestApproval,
  sendMessage,
  once,
  flushBatch,
  resetPolicyCache,
} from "../core";
import {
  ENQUIRY_TYPES,
  FAST_TRACK_SOURCES,
  PRODUCT_LABELS,
  dominantInterest,
  nurtureTrackFor,
  scoreLead,
} from "./scoring";
import { allocateLead, legacyAssign } from "./sales";
import { getEmailConfig, isRealAddress } from "../email";

export type EnquiryInput = {
  name: string;
  email: string;
  phone: string;
  city: string;
  segment: "A" | "B" | "C" | "D";
  propertyType: string;
  homeOwner: boolean;
  businessName?: string | null;
  source: string;
  enquiry: string;
  productInterest: string;
  budget: number | null;
  partnerName?: string | null;
  referredById?: number | null;
};

/** Intake for every enquiry source — includes identity resolution (no duplicate customers). */
export async function createEnquiry(ctx: Ctx, input: EnquiryInput) {
  const email = input.email.trim().toLowerCase();
  const phone = normalizeMobile(input.phone) ?? input.phone.replace(/\s+/g, "");
  // Part B identity rule: the mobile is the person key; an email-only match goes to the merge-review queue.
  const matches = await db
    .select()
    .from(schema.customers)
    .where(and(or(eq(schema.customers.email, email), eq(schema.customers.phone, phone)), isNull(schema.customers.mergedIntoId)));
  const existing = ctx.mode === "onesphere" ? matches.find((m) => m.phone === phone) : matches[0];
  const emailOnly = ctx.mode === "onesphere" && !existing ? matches.find((m) => m.email === email) : undefined;

  let customerId: number;
  let isExisting = false;
  if (existing && ctx.mode === "onesphere") {
    customerId = existing.id;
    isExisting = existing.status === "customer";
  } else {
    const [c] = await db
      .insert(schema.customers)
      .values({
        name: input.name,
        email,
        phone,
        city: input.city,
        segment: input.segment,
        propertyType: input.propertyType,
        homeOwner: input.homeOwner,
        businessName: input.businessName ?? null,
        referredById: input.referredById ?? null,
        status: "prospect",
        createdAt: ctx.now,
      })
      .returning();
    customerId = c.id;
  }
  if (ctx.mode === "onesphere") {
    // Every person gets an HS-ID at first contact; every channel writes to it.
    await ensureHsId(customerId);
    await linkIdentifier(ctx, customerId, "mobile", phone, { source: input.source });
    await linkIdentifier(ctx, customerId, "email", email, { source: input.source });
    if (emailOnly) await resolveIdentity(ctx, customerId);
  }

  const [lead] = await db
    .insert(schema.leads)
    .values({
      customerId,
      source: input.source,
      productInterest: input.productInterest,
      enquiry: isExisting ? "existing_customer" : input.enquiry,
      budget: input.budget,
      partnerName: input.partnerName ?? null,
      isExistingCustomer: isExisting,
      mode: ctx.mode,
      createdAt: ctx.now,
      lastActivityAt: ctx.now,
    })
    .returning();

  await logActivity(ctx, {
    customerId,
    team: "marketing",
    type: "enquiry",
    title: `New enquiry via ${input.source}`,
    detail: `${ENQUIRY_TYPES[input.enquiry]?.label ?? input.enquiry} · interested in ${PRODUCT_LABELS[input.productInterest] ?? input.productInterest}${isExisting ? " · recognised as an existing customer" : ""}`,
  });

  await processLead(ctx, lead.id, "New enquiry");
  return { leadId: lead.id, customerId, isExisting };
}

async function loadLead(leadId: number) {
  const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, leadId));
  if (!lead) throw new Error("Lead not found");
  const [customer] = await db.select().from(schema.customers).where(eq(schema.customers.id, lead.customerId));
  const events = await db.select().from(schema.webEvents).where(eq(schema.webEvents.customerId, lead.customerId));
  return { lead, customer, events };
}

/** M1 + M2 + partner programme: score the lead and decide where it goes. */
export async function processLead(ctx: Ctx, leadId: number, trigger: string) {
  const { lead, customer, events } = await loadLead(leadId);
  if (["accepted", "converted", "rejected"].includes(lead.stage)) return;

  if (ctx.mode === "legacy") {
    if (lead.stage !== "new") return;
    await db.update(schema.leads).set({ stage: "mql" }).where(eq(schema.leads.id, leadId));
    await recordRun(ctx, {
      key: "M1",
      customerId: customer.id,
      trigger,
      conditions: [{ label: "Legacy process — no qualification rules", passed: true }],
      actions: ["Lead pushed to the general follow-up list", "Generic promotional email sent"],
      outcome: "executed",
    });
    await sendMessage(ctx, {
      customerId: customer.id,
      channel: "email",
      subject: "Thanks for your interest in HomeSphere — this month's offers",
      body: "Thank you for contacting HomeSphere. Check out this month's offers on our Security Starter bundle (2 cameras + video doorbell) starting at just ₹9,999.\n\nOur team will call you soon.",
      automationKey: "M1",
    });
    await legacyAssign(ctx, leadId);
    return;
  }

  if (!(await isEnabled("M1"))) return;
  const interest = dominantInterest(lead.productInterest, events, ctx.now);
  const s = scoreLead(
    {
      segment: customer.segment,
      budget: lead.budget,
      homeOwner: customer.homeOwner,
      propertyType: customer.propertyType,
      city: customer.city,
      enquiry: lead.enquiry,
      source: lead.source,
    },
    events,
  );
  const band = lead.isExistingCustomer && s.total >= 45 ? "mql" : s.band;
  await db
    .update(schema.leads)
    .set({ fitScore: s.fit, intentScore: s.intent, score: s.total, productInterest: interest, lastActivityAt: ctx.now })
    .where(eq(schema.leads.id, leadId));

  await recordRun(ctx, {
    key: "M1",
    customerId: customer.id,
    trigger,
    conditions: [
      { label: "Fit score", passed: true, value: `${s.fit}/50` },
      { label: "Intent score", passed: true, value: `${s.intent}/50` },
      ...(s.bonus ? [{ label: "Trusted-source bonus", passed: true, value: `+${s.bonus}` }] : []),
      { label: "Existing customer recognised", passed: lead.isExistingCustomer },
      { label: "Score ≥ 60 (MQL)", passed: band === "mql", value: `${s.total}` },
    ],
    actions: [
      `Lead scored ${s.total}/100`,
      ...s.reasons.slice(0, 6),
      band === "mql" ? "Qualified as MQL → hand-off (M4)" : band === "borderline" ? "Borderline → marketer review" : "Enrolled in nurture (M2)",
    ],
    humanStep: band === "borderline" ? "Marketer decides: qualify or nurture" : null,
    outcome: band === "borderline" ? "pending_approval" : "executed",
  });

  // Partner programme (unnumbered extra) — trusted sources
  if (FAST_TRACK_SOURCES.includes(lead.source) && (await isEnabled("MP")) && (await once(`mp-intake-${leadId}`))) {
    const actions: string[] = ["Fast-track flag (+20 score)"];
    if (lead.source === "Exhibition / society event") {
      await sendMessage(ctx, {
        customerId: customer.id,
        channel: "whatsapp",
        body: `Hi ${customer.name.split(" ")[0]}, thanks for visiting the HomeSphere stall today! Here's the ${PRODUCT_LABELS[interest] ?? "product"} brochure you asked for. Want a free home security check? Reply YES.`,
        automationKey: "MP",
      });
      actions.push("Same-day thank-you with brochure");
    }
    if (lead.partnerName) actions.push(`Partner ${lead.partnerName} will receive status updates`);
    if (customer.referredById) {
      const [ref] = await db.select().from(schema.customers).where(eq(schema.customers.id, customer.referredById));
      if (ref) {
        await sendMessage(ctx, {
          customerId: ref.id,
          channel: "whatsapp",
          body: `Thank you for referring ${customer.name} to HomeSphere! We've reached out to them personally. You'll receive your referral reward when their installation is complete.`,
          automationKey: "MP",
        });
        actions.push(`Thank-you sent to referrer ${ref.name}`);
      }
    }
    await recordRun(ctx, {
      key: "MP",
      customerId: customer.id,
      trigger: `Lead from ${lead.source}`,
      conditions: [{ label: "Trusted source", passed: true, value: lead.source }],
      actions,
      outcome: "executed",
    });
  }

  if (band === "mql") {
    await handoffMql(ctx, leadId);
  } else if (band === "borderline") {
    await enrolNurture(ctx, leadId, interest);
    if (await once(`m1-borderline-${leadId}`)) {
      await requestApproval(ctx, {
        key: "M1",
        customerId: customer.id,
        team: "marketing",
        kind: "lead_borderline",
        refId: leadId,
        title: `Borderline lead: ${customer.name} (score ${s.total})`,
        detail: s.reasons.join(" · "),
        recommendation: "Review behaviour and decide: qualify as MQL now, or keep nurturing.",
      });
    }
  } else {
    await enrolNurture(ctx, leadId, interest);
  }
}

/** M2 — enrol or switch nurture track based on interest. */
export async function enrolNurture(ctx: Ctx, leadId: number, interest: string) {
  if (!(await isEnabled("M2"))) return;
  const { lead, customer } = await loadLead(leadId);
  const track = nurtureTrackFor(interest, customer.segment);
  if (lead.nurtureTrack === track && lead.stage === "nurture") return;
  const switched = Boolean(lead.nurtureTrack && lead.nurtureTrack !== track);
  await db.update(schema.leads).set({ stage: "nurture", nurtureTrack: track }).where(eq(schema.leads.id, leadId));

  const content: Record<string, string> = {
    "Security starter": "Most break-ins in Indian apartments happen through the main door. Here's a 3-minute guide to choosing the right camera and doorbell for your home — and what to look for in night vision.",
    "Smart lock": "Thinking about a smart lock? Here's how HomeSphere locks work with fingerprints, PINs and one-time codes for guests or house help — plus a 60-second video of how installation works on your existing door.",
    "Connected home": "Connected homes save time every day. See how HomeSphere customers use routines like 'Leaving home' to lock doors, switch off lights and arm cameras with one tap.",
    "Premium whole-home": "A whole-home system is designed around your home, not a catalogue. See how our consultants plan security, lighting and energy for villas and large apartments — and book a no-obligation design session.",
    "Business security": "Running a clinic, store or restaurant? See how HomeSphere Business protects multiple locations from one dashboard, with maintenance contracts and priority service.",
  };
  await sendMessage(ctx, {
    customerId: customer.id,
    channel: "email",
    subject: switched ? `Since you're exploring ${track.toLowerCase()} options…` : "Ideas for a safer, smarter home",
    body: content[track] ?? content["Security starter"],
    automationKey: "M2",
  });
  await logActivity(ctx, {
    customerId: customer.id,
    team: "marketing",
    type: "nurture",
    title: switched ? `Nurture track switched → ${track}` : `Enrolled in nurture: ${track}`,
    automationKey: "M2",
  });
  await recordRun(ctx, {
    key: "M2",
    customerId: customer.id,
    trigger: switched ? "Interest changed" : "Lead below MQL threshold",
    conditions: [
      { label: "Dominant interest (last 14 days)", passed: true, value: PRODUCT_LABELS[interest] ?? interest },
      { label: "Interest changed from previous track", passed: switched, value: lead.nurtureTrack ?? "—" },
      { label: "Marketing consent", passed: customer.consentMarketing },
    ],
    actions: [switched ? `Switched from '${lead.nurtureTrack}' to '${track}'` : `Enrolled in '${track}'`, "Sent first track message"],
    outcome: "executed",
  });
}

/** Records website / app / ad behaviour and re-scores open leads (M1/M2). */
export async function trackBehaviour(ctx: Ctx, customerId: number, type: string, detail: string, times = 1) {
  for (let i = 0; i < times; i++) {
    await db.insert(schema.webEvents).values({ customerId, type, detail, createdAt: new Date(ctx.now.getTime() - (times - i) * 60_000) });
  }
  const open = await db
    .select()
    .from(schema.leads)
    .where(and(eq(schema.leads.customerId, customerId), inArray(schema.leads.stage, ["new", "nurture"])));
  for (const l of open) await processLead(ctx, l.id, `Behaviour: ${type} × ${times} (${detail})`);
}

/** M4 — ranked hand-off with priority tier, SLA and context pack to Sales. */
export async function handoffMql(ctx: Ctx, leadId: number) {
  const { lead, customer, events } = await loadLead(leadId);
  if (lead.stage === "accepted" || lead.stage === "converted") return;
  const hot = lead.score >= 80 || FAST_TRACK_SOURCES.includes(lead.source);
  const pages = events.filter((e) => e.type === "page_view").slice(-5).map((e) => e.detail.replace(/^\//, ""));
  const summary = `${customer.name}${customer.businessName ? ` (${customer.businessName})` : ""}, ${customer.city}, Segment ${customer.segment}. ${ENQUIRY_TYPES[lead.enquiry]?.label ?? lead.enquiry} via ${lead.source}. Interested in ${PRODUCT_LABELS[lead.productInterest] ?? lead.productInterest}${lead.budget ? `, budget ≈ ₹${lead.budget.toLocaleString("en-IN")}` : ""}.${pages.length ? ` Recently viewed: ${pages.join(", ")}.` : ""}${lead.isExistingCustomer ? " Existing customer — handle as account growth." : ""}`;
  await db
    .update(schema.leads)
    .set({ stage: "mql", handoffPriority: hot ? "Hot · call within 2 h" : "Warm · call within 24 h", handoffSummary: summary })
    .where(eq(schema.leads.id, leadId));
  if (await isEnabled("M4")) {
    await recordRun(ctx, {
      key: "M4",
      customerId: customer.id,
      trigger: "Lead qualified as MQL",
      conditions: [
        { label: "Score ≥ 80 or fast-track source", passed: hot, value: `${lead.score}` },
        { label: "Response SLA", passed: true, value: hot ? "2 hours" : "24 hours" },
      ],
      actions: ["Context summary generated", `Priority: ${hot ? "Hot" : "Warm"}`, "Passed to Sales allocation (S1)"],
      humanStep: "Sales rep accepts or rejects the MQL with a reason",
      outcome: "executed",
    });
  }
  await logActivity(ctx, {
    customerId: customer.id,
    team: "marketing",
    type: "mql",
    title: `Qualified as MQL (score ${lead.score}) — ${hot ? "Hot" : "Warm"}`,
    detail: summary,
    automationKey: "M4",
  });
  await allocateLead(ctx, leadId);
  if (ctx.mode === "onesphere") await recordHandoff(ctx, leadId, hot ? "Hot" : "Warm", pages);
}

/** Part B shared ownership engine: hand-off record with context pack, and exactly one owner (the assigned rep). */
async function recordHandoff(ctx: Ctx, leadId: number, tier: "Hot" | "Warm", pages: string[]) {
  const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, leadId));
  if (!lead?.assignedRepId) return;
  const [rep] = await db.select().from(schema.reps).where(eq(schema.reps.id, lead.assignedRepId));
  const [deal] = await db.select({ id: schema.deals.id }).from(schema.deals).where(eq(schema.deals.leadId, leadId));
  const consent = await db.select().from(schema.consents).where(eq(schema.consents.customerId, lead.customerId));
  const slaHours = handoffSlaHours(tier, lead.isExistingCustomer);
  await createHandoff({
    now: ctx.now,
    customerId: lead.customerId,
    leadId,
    dealId: deal?.id ?? null,
    tier,
    slaHours,
    repId: rep?.id ?? null,
    pack: {
      history: [`${lead.source}: ${ENQUIRY_TYPES[lead.enquiry]?.label ?? lead.enquiry}`],
      pagesViewed: pages,
      downloads: [],
      budget: lead.budget,
      timeline: null,
      scoreReasons: [`Fit ${lead.fitScore} + intent ${lead.intentScore} = ${lead.score}`],
      consent: consent.length ? consent.filter((x) => x.granted).map((x) => `${x.channel} · ${x.purpose}`) : ["CRM marketing-consent flag"],
      preferredChannel: "whatsapp",
    },
  });
  await setOwner(lead.customerId, "sales", rep?.name ?? null);
  resetPolicyCache();
}

/** M5 feedback loop — Sales rejects an MQL with a reason. */
export async function rejectLead(ctx: Ctx, leadId: number, reason: string, by: string) {
  const { lead, customer } = await loadLead(leadId);
  // Loop L1: a rejected MQL keeps its reason and goes back to a nurture track (the contact policy still applies).
  await db.update(schema.leads).set({ stage: "rejected", rejectReason: reason, nurtureTrack: lead.nurtureTrack ?? "Recycled after Sales feedback" }).where(eq(schema.leads.id, leadId));
  const openDeals = await db
    .select()
    .from(schema.deals)
    .where(and(eq(schema.deals.leadId, leadId), inArray(schema.deals.stage, ["contact", "needs"])));
  for (const d of openDeals) {
    await db
      .update(schema.deals)
      .set({ stage: "lost", lostReason: `Rejected MQL: ${reason}`, stageEnteredAt: ctx.now, probability: 0 })
      .where(eq(schema.deals.id, d.id));
  }
  if (ctx.mode === "onesphere") await setOwner(customer.id, "marketing", null); // back to Marketing nurture (L1)
  await logActivity(ctx, { customerId: customer.id, team: "sales", type: "mql_rejected", title: `MQL rejected by ${by}`, detail: reason, automationKey: "M5" });
  await notify(ctx, { team: "marketing", title: "Sales rejected an MQL", body: `${customer.name} (${lead.source}, score ${lead.score}): ${reason}`, severity: "info", link: "/marketing" });
  await recordRun(ctx, {
    key: "M5",
    customerId: customer.id,
    trigger: "Sales rejected an MQL",
    conditions: [{ label: "Reason provided", passed: true, value: reason }],
    actions: ["Lead returned to Marketing with reason", "Back to a nurture track (loop L1)", "Reason added to the scoring feedback report"],
    humanStep: `Rejected by ${by}`,
    outcome: "executed",
  });
}

/** M3 — campaign with personalisation, suppression and frequency cap. */
export async function runCampaign(
  ctx: Ctx,
  input: { name: string; product: string; segments: string[]; message: string; channel: "email" | "whatsapp" },
  dryRun: boolean,
) {
  const recipients = await db.select().from(schema.customers).where(inArray(schema.customers.segment, input.segments as ("A" | "B" | "C" | "D")[]));
  const since = new Date(ctx.now.getTime() - 7 * DAY);
  await flushBatch();
  const recentMarketing = await db
    .select({ customerId: schema.communications.customerId })
    .from(schema.communications)
    .where(
      and(
        gte(schema.communications.createdAt, since),
        inArray(schema.communications.automationKey, ["M2", "M3", "V5"]),
        inArray(schema.communications.status, ["sent", "delivered", "logged"]),
      ),
    );
  const freq = new Map<number, number>();
  for (const r of recentMarketing) freq.set(r.customerId, (freq.get(r.customerId) ?? 0) + 1);

  const plan: { customer: typeof recipients[number]; decision: "send" | "personalise" | "suppress"; reason: string; body: string; blocked?: boolean }[] = [];
  const productLabel = PRODUCT_LABELS[input.product] ?? input.product;
  // Part B: one contact-policy load and one open-ticket count for every recipient.
  const onesphere = ctx.mode === "onesphere" && (await isEnabled("M3"));
  const policy = createPolicyCache(ctx.now);
  if (onesphere) await policy.load(recipients.map((c) => c.id));
  const openTickets = new Map<number, number>();
  if (onesphere && recipients.length) {
    const ot = await db.select({ customerId: schema.tickets.customerId }).from(schema.tickets).where(and(inArray(schema.tickets.customerId, recipients.map((c) => c.id)), inArray(schema.tickets.status, ["open", "in_progress", "escalated"])));
    for (const t of ot) openTickets.set(t.customerId, (openTickets.get(t.customerId) ?? 0) + 1);
  }
  const policyChannel = input.channel === "email" ? "email" : "whatsapp";
  for (const c of recipients) {
    const first = c.name.split(" ")[0];
    if (ctx.mode === "legacy" || !(await isEnabled("M3"))) {
      plan.push({ customer: c, decision: "send", reason: "Broad list", body: input.message });
      continue;
    }
    const f = policy.facts.get(c.id);
    const verdict = f ? decideContact({ customerId: c.id, team: "marketing", channel: policyChannel, purpose: "promotional", dedupeKey: dedupeKeyOf({ subject: input.name, body: input.message, automationKey: "M3" }) }, f, ctx.now) : null;
    if (verdict && !verdict.allow) {
      plan.push({ customer: c, decision: "suppress", reason: `Contact policy: ${verdict.reason}`, body: input.message, blocked: true });
    } else if (!c.consentMarketing) {
      plan.push({ customer: c, decision: "suppress", reason: "No marketing consent", body: input.message });
    } else if (c.serviceHold) {
      plan.push({ customer: c, decision: "suppress", reason: `Service hold: ${c.serviceHoldReason ?? "open complaint"}`, body: input.message });
    } else if (c.churnScore >= 50) {
      plan.push({ customer: c, decision: "suppress", reason: "High churn risk — routed to retention, not promotion", body: input.message });
    } else if ((freq.get(c.id) ?? 0) >= 2) {
      plan.push({ customer: c, decision: "suppress", reason: `Frequency cap: ${freq.get(c.id)} messages in 7 days`, body: input.message });
    } else if ((c.products.includes(input.product) || (input.product === "camera" && c.segment === "C" && c.products.length >= 3)) && !passesHealthGate({ openTickets: openTickets.get(c.id) ?? 0, serviceHold: c.serviceHold, lastCsat: c.lastCsat, lastOfferAt: null, health: c.health, healthStale: c.healthStale }, ctx.now).passed) {
      const g = passesHealthGate({ openTickets: openTickets.get(c.id) ?? 0, serviceHold: c.serviceHold, lastCsat: c.lastCsat, lastOfferAt: null, health: c.health, healthStale: c.healthStale }, ctx.now);
      plan.push({ customer: c, decision: "suppress", reason: `Health gate: ${g.checks.filter((x) => !x.passed).map((x) => x.label).join(" · ")}`, body: input.message });
    } else if (c.products.includes(input.product) || (input.product === "camera" && c.segment === "C" && c.products.length >= 3)) {
      const alt = !c.products.includes("smart_lock") ? "smart_lock" : !c.products.includes("hub") ? "hub" : "care";
      const altLabel = alt === "care" ? "HomeSphere Care" : PRODUCT_LABELS[alt];
      plan.push({
        customer: c,
        decision: "personalise",
        reason: `Already owns ${productLabel} → offered ${altLabel}`,
        body: `Hi ${first}, since you already have ${productLabel.toLowerCase()} from HomeSphere, we thought you'd like to know about ${altLabel} — it works with the devices you already own.`,
      });
    } else {
      plan.push({ customer: c, decision: "send", reason: `Segment ${c.segment} · personalised greeting`, body: `Hi ${first}, ${input.message}` });
    }
  }
  const counts = {
    total: plan.length,
    send: plan.filter((p) => p.decision === "send").length,
    personalise: plan.filter((p) => p.decision === "personalise").length,
    suppress: plan.filter((p) => p.decision === "suppress").length,
  };
  if (dryRun) return { counts, sample: plan.slice(0, 200).map((p) => ({ name: p.customer.name, id: p.customer.id, decision: p.decision, reason: p.reason })) };

  const bulk: (typeof schema.communications.$inferInsert)[] = [];
  const cfg = input.channel === "email" ? await getEmailConfig() : null;
  // Real inboxes always get the campaign; demo customers get at most 3 copies in the demo inbox so a campaign stays fast.
  let demoCopies = 0;
  for (const p of plan) {
    const real = isRealAddress(p.customer.email);
    const deliverable = p.decision !== "suppress" && !!cfg && (real || (!!cfg.demoInbox && demoCopies < 3));
    if (deliverable && !real) demoCopies++;
    if (deliverable) {
      await sendMessage(ctx, { customerId: p.customer.id, channel: "email", subject: input.name, body: p.body, automationKey: "M3" });
    } else {
      bulk.push({
        customerId: p.customer.id,
        channel: input.channel,
        subject: input.name,
        body: p.body,
        purpose: "promotional",
        status: p.blocked ? "blocked" : p.decision === "suppress" ? "suppressed" : input.channel === "whatsapp" ? "delivered" : "logged",
        statusNote: p.decision === "suppress" ? p.reason : input.channel === "whatsapp" ? "WhatsApp simulation (in-app)" : !cfg ? "Email not configured — saved to the in-app outbox" : "Demo address — shown in the in-app outbox only",
        automationKey: "M3",
        sentBy: "Automation",
        mode: ctx.mode,
        createdAt: ctx.now,
      });
    }
  }
  for (let i = 0; i < bulk.length; i += 100) await db.insert(schema.communications).values(bulk.slice(i, i + 100));
  const [camp] = await db
    .insert(schema.campaigns)
    .values({
      name: input.name,
      product: input.product,
      targetSegments: input.segments,
      message: input.message,
      mode: ctx.mode,
      sentCount: counts.send + counts.personalise,
      suppressedCount: counts.suppress,
      personalisedCount: counts.personalise,
      createdAt: ctx.now,
    })
    .returning();
  await recordRun(ctx, {
    key: "M3",
    trigger: `Campaign launched: ${input.name}`,
    conditions:
      ctx.mode === "legacy"
        ? [{ label: "Legacy — no suppression rules", passed: true }]
        : [
            { label: "Consent checked", passed: true },
            { label: "Service holds suppressed", passed: true, value: String(plan.filter((p) => p.reason.startsWith("Service hold")).length) },
            { label: "Owners personalised", passed: true, value: String(counts.personalise) },
            { label: "Frequency cap (2 / 7 days)", passed: true, value: String(plan.filter((p) => p.reason.startsWith("Frequency")).length) },
            { label: "High churn risk diverted", passed: true, value: String(plan.filter((p) => p.reason.startsWith("High churn")).length) },
          ],
    actions: [`Sent ${counts.send}`, `Personalised ${counts.personalise}`, `Suppressed ${counts.suppress}`],
    humanStep: "Marketer previewed the audience split before launch",
    outcome: "executed",
  });
  return { counts, campaignId: camp.id };
}

/** M2 — daily: re-engage dormant leads. */
export async function reengageDormant(ctx: Ctx) {
  if (ctx.mode === "legacy" || !(await isEnabled("M2"))) return 0;
  const cutoff = new Date(ctx.now.getTime() - 45 * DAY);
  const dormant = await db
    .select()
    .from(schema.leads)
    .where(and(eq(schema.leads.stage, "nurture")))
    .orderBy(desc(schema.leads.lastActivityAt));
  let n = 0;
  for (const l of dormant) {
    if (l.lastActivityAt > cutoff) continue;
    if (!(await once(`m2-dormant-${l.id}-${Math.floor(ctx.now.getTime() / (30 * DAY))}`))) continue;
    const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, l.customerId));
    if (!c || !c.consentMarketing) continue;
    await sendMessage(ctx, {
      customerId: c.id,
      channel: "whatsapp",
      body: `Hi ${c.name.split(" ")[0]}, it's been a while! Still thinking about ${(PRODUCT_LABELS[l.productInterest] ?? "home security").toLowerCase()}? Here's what's new this season — and a free 15-minute video consultation if you'd like advice. Reply STOP to opt out.`,
      automationKey: "M2",
    });
    await recordRun(ctx, {
      key: "M2",
      customerId: c.id,
      trigger: "Daily check: dormant lead",
      conditions: [
        { label: "No activity for 45+ days", passed: true, value: `${Math.floor((ctx.now.getTime() - l.lastActivityAt.getTime()) / DAY)} days` },
        { label: "Marketing consent", passed: true },
      ],
      actions: ["Re-engagement WhatsApp sent", "Lead stays in nurture until behaviour changes"],
      outcome: "executed",
    });
    n++;
  }
  return n;
}
