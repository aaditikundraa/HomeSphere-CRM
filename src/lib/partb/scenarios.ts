/**
 * Part B scenarios A and B — replayed step by step on the real shared engines.
 * Each scenario resets only its own records (customers.partb_key LIKE 'scenario-a%' / 'scenario-b%').
 * Every step writes one partb_steps row: event, analytics, rule (Part A code), decision, hand-off,
 * CRM fields updated, and messages sent / blocked with the policy's reasons.
 */
import { and, desc, eq, inArray, like, or } from "drizzle-orm";
import { db, pool, schema } from "@/db";
import type { TimelineMsg } from "@/db/schema";
import { getCtx, logActivity, notify, recordRun, requestApproval, sendMessage, setSetting, type Ctx } from "@/lib/core";
import { teamOfAutomation } from "@/lib/engine/scoring";
import { createTicket } from "@/lib/engine/service";
import { createPolicyCache, dedupeKeyOf, evaluateAll, purposeFor, type PolicyTeam, type Purpose } from "@/lib/engine/shared/contactPolicy";
import { healthInputFrom, healthScore, passesHealthGate } from "@/lib/engine/shared/health";
import { writeHealth } from "@/lib/engine/shared/dataSources";
import { hsIdFor, linkIdentifier, maskMobile, resolveIdentity } from "@/lib/engine/shared/identity";
import { createHandoff, handoffSlaHours, priorityTier, repMatch, salesChannelFor, setOwner } from "@/lib/engine/shared/ownership";
import { recordSourceEvent } from "@/lib/engine/shared/dataSources";
import { DAY, PARTB_REPS, SCENARIO_A as A, SCENARIO_B as B } from "./fixtures";

export type ScenarioKey = "A" | "B";
const HOUR = 3600_000;
const MIN = 60_000;

/** IST wall-clock time on the scenario's day `day` (1-based), as a UTC Date. */
function ist(base: Date, day: number, hh: number, mm: number) {
  return new Date(base.getTime() + (day - 1) * DAY + (hh * 60 + mm) * MIN);
}

/** Scenario day 1 starts at IST midnight so the last live step lands yesterday evening. */
function baseFor(s: ScenarioKey, now: Date) {
  const istMidnight = Math.floor((now.getTime() + 330 * MIN) / DAY) * DAY - 330 * MIN;
  const daysBack = s === "A" ? 8 : 1; // A: day 8 = yesterday · B: day 1 = yesterday
  return new Date(istMidnight - daysBack * DAY);
}

type StepOut = {
  title: string;
  event: string;
  analytics?: string;
  rule?: string;
  codes?: string[];
  decision?: string;
  handoff?: string;
  crmUpdates?: string[];
  sent?: TimelineMsg[];
  blocked?: TimelineMsg[];
};
type Step = { when: (base: Date) => Date; run: (ctx: Ctx, base: Date) => Promise<StepOut> };

/* ───────── messages through the real contact policy ───────── */

type Msg = { customerId: number; channel: "email" | "whatsapp"; body: string; subject?: string; automationKey: string; sentBy?: string; purpose?: Purpose; kind?: string; label?: string };

/** Sends through core.sendMessage (which applies the contact policy) and reports every rule a blocked message broke. */
async function send(ctx: Ctx, m: Msg, out: { sent: TimelineMsg[]; blocked: TimelineMsg[] }) {
  const purpose = m.purpose ?? purposeFor(m.automationKey, m.kind);
  const cache = createPolicyCache(ctx.now);
  await cache.load([m.customerId]);
  const facts = cache.facts.get(m.customerId);
  const team = teamOfAutomation(m.automationKey, m.sentBy) as PolicyTeam;
  const all = facts ? evaluateAll({ customerId: m.customerId, team, channel: m.channel, purpose, dedupeKey: dedupeKeyOf(m), sender: m.sentBy ?? "Automation" }, facts, ctx.now) : [];
  const row = await sendMessage(ctx, { ...m, purpose });
  const text = `${m.label ? `${m.label}: ` : ""}${m.subject ? `${m.subject} — ` : ""}${m.body}`;
  if (row?.status === "blocked") out.blocked.push({ channel: m.channel, purpose, text, reason: all.map((d) => d.reason).join(" · ") || row.statusNote || "blocked" });
  else out.sent.push({ channel: m.channel, purpose, text, reason: row?.statusNote ?? undefined });
  return row;
}

/* ───────── reset (only this scenario's records) ───────── */

async function wipe(s: ScenarioKey) {
  const key = s === "A" ? "scenario-a%" : "scenario-b%";
  const cs = await db.select({ id: schema.customers.id }).from(schema.customers).where(like(schema.customers.partbKey, key));
  const ids = cs.map((c) => c.id);
  if (ids.length) {
    const list = ids.join(",");
    await pool.query(`delete from stakeholders where deal_id in (select id from deals where customer_id in (${list}))`).catch(() => undefined);
    for (const t of ["leads", "deals", "tickets", "devices", "appointments", "communications", "activities", "automation_runs", "approvals", "identities", "consents", "handoffs", "health_scores", "priority_log", "source_events", "score_overrides", "web_events", "chat_messages"])
      await pool.query(`delete from "${t}" where customer_id in (${list})`);
    await pool.query(`delete from merge_log where survivor_id in (${list}) or absorbed_id in (${list})`);
    await pool.query(`delete from merge_reviews where survivor_id in (${list}) or candidate_id in (${list})`);
    await db.delete(schema.customers).where(inArray(schema.customers.id, ids));
  }
  if (s === "B") await db.delete(schema.campaigns).where(eq(schema.campaigns.name, B.campaign.name));
  await db.delete(schema.partbSteps).where(eq(schema.partbSteps.scenario, s));
}

async function insertCustomer(v: typeof schema.customers.$inferInsert) {
  const [c] = await db.insert(schema.customers).values(v).returning();
  await db.update(schema.customers).set({ hsId: hsIdFor(c.id) }).where(eq(schema.customers.id, c.id));
  return { ...c, hsId: hsIdFor(c.id) };
}

async function seedA(base: Date) {
  const created = new Date(base.getTime() - A.lead.createdDaysAgo * DAY);
  const lead = await insertCustomer({
    name: A.lead.name, email: A.lead.workEmail, phone: A.lead.mobile, city: "Delhi NCR", segment: "B", propertyType: "Apartment (owner)",
    status: "prospect", consentMarketing: false, partbKey: "scenario-a-lead", createdAt: created,
  });
  await db.insert(schema.leads).values({
    customerId: lead.id, ref: A.lead.ref, source: A.lead.source, productInterest: A.lead.interest, enquiry: "brochure",
    fitScore: 20, intentScore: 18, score: A.lead.score, stage: A.lead.stage, nurtureTrack: "Smart locks", createdAt: created, lastActivityAt: new Date(created.getTime() + 2 * DAY),
  });
  await db.insert(schema.identities).values([
    { customerId: lead.id, kind: "mobile", value: A.lead.mobile, verified: true, source: "WhatsApp updates opt-in", createdAt: created },
    { customerId: lead.id, kind: "email", value: A.lead.workEmail, verified: false, source: "Smart-lock ad form", createdAt: created },
  ]);
  await db.insert(schema.consents).values([
    { customerId: lead.id, channel: "whatsapp", purpose: "transactional", granted: true, changedBy: "Smart-lock ad form", reason: "Customer requested: WhatsApp updates", updatedAt: created },
    { customerId: lead.id, channel: "whatsapp", purpose: "service", granted: true, changedBy: "Smart-lock ad form", reason: "Customer requested: WhatsApp updates", updatedAt: created },
    { customerId: lead.id, channel: "whatsapp", purpose: "promotional", granted: false, changedBy: "Smart-lock ad form", reason: "Customer requested: updates only, no promotions", updatedAt: created },
  ]);
  const visitor = await insertCustomer({
    name: `Anonymous visitor (${A.visitor.cookie})`, email: "", phone: "", city: A.visitor.city, segment: "A", propertyType: "Unknown",
    status: "prospect", consentMarketing: false, partbKey: "scenario-a-visitor", createdAt: ist(base, 1, 21, 5),
  });
  await db.insert(schema.identities).values({ customerId: visitor.id, kind: "cookie", value: A.visitor.cookie, verified: false, source: "Website", createdAt: visitor.createdAt });
}

async function seedB(base: Date) {
  const t0 = ist(base, 1, 20, 0);
  const c = await insertCustomer({
    name: B.name, email: B.email, phone: B.mobile, city: B.city, segment: B.segment, propertyType: "Villa (owner)", status: "customer",
    lifetimeValue: B.lifetimeValue, referralsCount: B.referrals, products: ["smart_lock", "camera", "hub", "video_doorbell"], careStatus: "active",
    careRenewalDate: new Date(t0.getTime() + B.careRenewalInDays * DAY), entitlement: "care", appUsageChange: B.appUsageChange, lastCsat: B.lastCsat,
    valueTier: B.valueTier, consentMarketing: true, ownerTeam: "sales", ownerUser: B.accountOwner, partbKey: "scenario-b", createdAt: new Date(t0.getTime() - 420 * DAY),
  });
  await db.insert(schema.identities).values([
    { customerId: c.id, kind: "mobile", value: B.mobile, verified: true, source: "Installation OTP", createdAt: c.createdAt },
    { customerId: c.id, kind: "email", value: B.email, verified: true, source: "Billing", createdAt: c.createdAt },
  ]);
  await db.insert(schema.consents).values(
    (["service", "transactional", "promotional"] as const).flatMap((purpose) => [
      { customerId: c.id, channel: "whatsapp" as const, purpose, granted: true, changedBy: "Onboarding", reason: "Customer requested at onboarding", updatedAt: c.createdAt },
      { customerId: c.id, channel: "email" as const, purpose, granted: true, changedBy: "Onboarding", reason: "Customer requested at onboarding", updatedAt: c.createdAt },
    ]),
  );
  await db.insert(schema.devices).values([
    { customerId: c.id, type: "smart_lock", location: "Entrance door", status: "online", lastSeenAt: t0 },
    { customerId: c.id, type: "camera", location: "Gate", status: "online", lastSeenAt: t0 },
    { customerId: c.id, type: "hub", location: "Living room", status: "online", lastSeenAt: t0 },
  ]);
  for (const d of B.priorComplaintsDaysAgo) {
    const at = new Date(t0.getTime() - d * DAY);
    await db.insert(schema.tickets).values({
      customerId: c.id, channel: "phone", category: d === 6 ? "app_issue" : "installation", subject: d === 6 ? "App keeps logging me out" : "Doorbell chime not working after visit",
      description: "Customer unhappy — second visit needed.", priority: "P3", status: "resolved", sentiment: "negative", isComplaint: true, queue: "Complaints desk",
      csat: d === 6 ? B.lastCsat : 3, mode: "onesphere", createdAt: at, resolvedAt: new Date(at.getTime() + DAY),
    });
  }
  await db.insert(schema.deals).values({
    customerId: c.id, title: B.crossSell.title, value: B.crossSell.value, stage: "needs", stageEnteredAt: new Date(t0.getTime() - 4 * DAY), createdAt: new Date(t0.getTime() - 5 * DAY),
  });
  await db.insert(schema.campaigns).values({
    name: B.campaign.name, product: B.campaign.product, targetSegments: ["B", "C"], message: "Evening scenes: set the mood with HomeSphere smart lighting — 15% off this week.", mode: "onesphere", createdAt: t0,
  });
  const h = await refreshHealth(t0, c.id);
  await setSetting("partb_B_health0", String(h.score));
  await setSetting("partb_B_ticket", "");
}

/** Recomputes the shared health score for one customer (daily batch in production). */
async function refreshHealth(now: Date, customerId: number) {
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, customerId));
  const [tickets, devices] = await Promise.all([
    db.select().from(schema.tickets).where(eq(schema.tickets.customerId, customerId)),
    db.select().from(schema.devices).where(eq(schema.devices.customerId, customerId)),
  ]);
  const h = healthScore(healthInputFrom(c, tickets, devices, now), now);
  await writeHealth(now, [{ id: customerId, score: h.score, reasons: h.reasons, stale: h.stale, changed: true }]);
  return h;
}

/* ───────── lookups ───────── */

async function readSetting(key: string) {
  const [r] = await db.select().from(schema.settings).where(eq(schema.settings.key, key));
  return r?.value ?? "";
}

/** The one ticket Scenario B is about: the id step 1 created, read back by id in every later step. */
async function ticketB() {
  const id = Number(await readSetting("partb_B_ticket"));
  if (!id) throw new Error("Run step 1 of Scenario B first (the lock-failure ticket does not exist yet).");
  const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, id));
  if (!t) throw new Error(`Scenario B ticket #${id} not found — press Run Scenario B to start again.`);
  return t;
}

async function byKey(key: string) {
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.partbKey, key));
  return c;
}
/** The live Scenario A person (the survivor once merged). */
async function personA() {
  const lead = await byKey("scenario-a-lead");
  return lead;
}
async function partbReps() {
  return db.select().from(schema.reps).where(eq(schema.reps.pool, "partb"));
}

/* ───────── Scenario A ───────── */

const STEPS_A: Step[] = [
  {
    when: (b) => ist(b, 6, 21, 30),
    run: async (ctx) => {
      const v = await byKey("scenario-a-visitor");
      const pages = [["/products/smart_lock", 1, 21, 5], ["/products/camera", 3, 22, 10], ["/products/smart_lock", 6, 21, 30]] as const;
      for (const [page, day, hh, mm] of pages) {
        const at = ist(baseFor("A", ctx.now), day, hh, mm);
        await db.insert(schema.webEvents).values({ customerId: v.id, type: "page_view", detail: page, createdAt: at });
        await recordSourceEvent(at, "web", A.visitor.cookie, "page_view", v.id);
      }
      return {
        title: "Days 1–6 · three visits on a cookie",
        event: `Anonymous Delhi NCR visitor (cookie ${A.visitor.cookie}) views the smart-lock page, the camera page, then the smart-lock page again.`,
        analytics: "Cookie profile: 3 visits · interest smart lock + camera · city Delhi NCR (IP). No identity yet.",
        rule: "M2 behaviour tracking — stored on the cookie profile",
        codes: ["M2"],
        decision: "Anonymous: nothing can be sent. Keep building the profile.",
        crmUpdates: ["web_events × 3 on the cookie profile", "source_events: web × 3"],
      };
    },
  },
  {
    when: (b) => ist(b, 7, 18, 5),
    run: async (ctx) => {
      const v = await byKey("scenario-a-visitor");
      await db.update(schema.customers).set({ name: "Karan (guide form)", email: A.visitor.personalEmail }).where(eq(schema.customers.id, v.id));
      await linkIdentifier(ctx, v.id, "email", A.visitor.personalEmail, { source: "Security guide form" });
      await db.insert(schema.webEvents).values({ customerId: v.id, type: "download", detail: "Home security guide (PDF)", createdAt: ctx.now });
      await db.insert(schema.leads).values({ customerId: v.id, source: "Website guide download", productInterest: "smart_lock", enquiry: "brochure", fitScore: 15, intentScore: 20, score: 35, stage: "new", createdAt: ctx.now, lastActivityAt: ctx.now });
      await recordSourceEvent(ctx.now, "web", A.visitor.cookie, "download", v.id);
      const res = await resolveIdentity(ctx, v.id);
      const out = { sent: [] as TimelineMsg[], blocked: [] as TimelineMsg[] };
      await send(ctx, { customerId: v.id, channel: "email", subject: "Your HomeSphere home security guide", body: "Here is the guide you asked for.", automationKey: "M1", purpose: "transactional", label: "Guide delivery" }, out);
      await send(ctx, { customerId: v.id, channel: "email", subject: "15% off smart locks this week", body: "Upgrade your front door today.", automationKey: "M2", purpose: "promotional", label: "Nurture promo" }, out);
      return {
        title: "Day 7 · security guide with a personal email",
        event: `The visitor downloads the security guide and types a personal email (${A.visitor.personalEmail}).`,
        analytics: `New lead created and linked to cookie ${A.visitor.cookie}. Identity check: ${res.merged.length || res.queued.length ? "match found" : "no verified mobile yet — the work email on L-2318 is different, so no match"}.`,
        rule: "M1 lead capture · contact policy (consent per channel × purpose)",
        codes: ["M1", "M2"],
        decision: "Guide = transactional → sent. Promotional email → blocked: no promotional consent on email.",
        crmUpdates: ["Lead (new) on the cookie profile", "identities: email → cookie profile", "communications: 1 sent, 1 blocked"],
        ...out,
      };
    },
  },
  {
    when: (b) => ist(b, 8, 19, 40),
    run: async (ctx) => {
      const v = await byKey("scenario-a-visitor");
      await linkIdentifier(ctx, v.id, "session_token", A.visitor.sessionToken, { source: "“Book consultation” button → WhatsApp" });
      await linkIdentifier(ctx, v.id, "mobile", A.lead.mobile, { verified: true, source: "WhatsApp (verified sender)" });
      await db.update(schema.customers).set({ phone: A.lead.mobile }).where(eq(schema.customers.id, v.id));
      await db.insert(schema.communications).values({ customerId: v.id, channel: "whatsapp", direction: "inbound", body: A.message, status: "delivered", purpose: "service", createdAt: ctx.now });
      await recordSourceEvent(ctx.now, "whatsapp", maskMobile(A.lead.mobile), "message", v.id);
      return {
        title: "Day 8, 19:40 · “Book consultation” on WhatsApp",
        event: `The visitor taps “Book consultation” on the guide page. WhatsApp opens carrying session token ${A.visitor.sessionToken}. Message: “${A.message}”.`,
        analytics: "Mobile verified (WhatsApp sender). Extracted: whole-home · budget ₹1.8 lakh · buying in 4 weeks · consultation request.",
        rule: "Identity engine — session token links cookie + personal email to the verified mobile",
        codes: ["M1"],
        decision: "Run identity resolution on the verified mobile.",
        crmUpdates: [`identities: session token ${A.visitor.sessionToken}`, `identities: mobile ${A.lead.mobileDisplay} (verified)`, "inbound WhatsApp message stored"],
      };
    },
  },
  {
    when: (b) => ist(b, 8, 19, 41),
    run: async (ctx) => {
      const v = await byKey("scenario-a-visitor");
      const res = await resolveIdentity(ctx, v.id);
      const p = await personA();
      const leads = await db.select().from(schema.leads).where(eq(schema.leads.customerId, p.id));
      const old = leads.find((l) => l.ref === A.lead.ref);
      const emails = (await db.select().from(schema.identities).where(and(eq(schema.identities.customerId, p.id), eq(schema.identities.kind, "email")))).map((i) => i.value);
      return {
        title: "Identity resolution · automatic merge",
        event: `The verified mobile ${A.lead.mobileDisplay} matches existing lead ${A.lead.ref} (created 3 months ago from a smart-lock ad).`,
        analytics: res.merged.length ? res.merged.map((m) => m.evidence).join(" · ") : "No automatic match",
        rule: "Same verified mobile → automatic merge; oldest HS-ID survives (fallback without the token: email-only match → merge review)",
        codes: ["M1"],
        decision: `One person: ${p.hsId}, keeping both emails (${emails.join(", ")}). ${A.lead.ref} closes as “${old?.stage ?? "—"}”.`,
        crmUpdates: [`customers: ${p.hsId} survives; cookie profile absorbed`, `emails kept: ${emails.length}`, `lead ${A.lead.ref} → merged`, "merge_log entry (can be undone)"],
      };
    },
  },
  {
    when: (b) => ist(b, 8, 19, 42),
    run: async (ctx) => {
      const p = await personA();
      const [lead] = await db.select().from(schema.leads).where(and(eq(schema.leads.customerId, p.id), inArray(schema.leads.stage, ["new", "nurture", "mql"]))).orderBy(desc(schema.leads.createdAt));
      const fit = A.fit.reduce((n, x) => n + x.pts, 0);
      const intent = A.intent.reduce((n, x) => n + x.pts, 0);
      const score = fit + intent;
      const tier = priorityTier({ score, segment: "C", consultationRequest: true, fastTrack: false });
      const sla = handoffSlaHours(tier);
      await db.update(schema.leads).set({ fitScore: fit, intentScore: intent, score, stage: "mql", budget: A.budget, productInterest: "whole_home", enquiry: "consultation", lastActivityAt: ctx.now }).where(eq(schema.leads.id, lead.id));
      await db.update(schema.customers).set({ segment: "C" }).where(eq(schema.customers.id, p.id));
      await recordRun(ctx, {
        key: "M1", customerId: p.id, trigger: "Consultation request on WhatsApp",
        conditions: [...A.fit.map((f) => ({ label: `Fit: ${f.label}`, passed: true, value: `+${f.pts}` })), ...A.intent.map((f) => ({ label: `Intent: ${f.label}`, passed: true, value: `+${f.pts}` }))],
        actions: [`Score ${score} (fit ${fit} + intent ${intent}) → MQL`, `M4: ${tier}, ${sla}-hour SLA`], outcome: "executed",
      });
      return {
        title: `M1 re-score → ${score} · M4 ${tier}, ${sla}-hour SLA`,
        event: "Merged history re-scored.",
        analytics: `Fit ${fit} (${A.fit.map((f) => f.label).join(", ")}) + Intent ${intent} (${A.intent.map((f) => f.label).join(", ")}) = ${score}.`,
        rule: "M1 scoring · M4 hand-off priority & SLA",
        codes: ["M1", "M4"],
        decision: `Consultation request → MQL. Segment C → ${tier}, ${sla}-hour SLA.`,
        crmUpdates: [`lead: fit ${fit}, intent ${intent}, score ${score}, stage MQL`, "budget ₹1,80,000 · interest whole-home", "segment → C (Premium Home)"],
      };
    },
  },
  {
    when: (b) => ist(b, 8, 19, 43),
    run: async (ctx) => {
      const p = await personA();
      const [lead] = await db.select().from(schema.leads).where(and(eq(schema.leads.customerId, p.id), eq(schema.leads.stage, "mql")));
      await db.update(schema.leads).set({ nurtureTrack: null }).where(eq(schema.leads.id, lead.id));
      await db.insert(schema.deals).values({ customerId: p.id, leadId: lead.id, title: "Whole-home automation — Karan Sethi", value: A.budget, stage: "contact", stageEnteredAt: ctx.now, createdAt: ctx.now });
      await setOwner(p.id, "sales", null);
      await logActivity(ctx, { customerId: p.id, team: "marketing", type: "nurture_stopped", title: "Nurture track stopped — ownership moved to Sales", detail: "Single-owner rule: Marketing nurture is blocked while Sales owns an open opportunity.", automationKey: "M4" });
      return {
        title: "Contact policy · nurture stops, Sales owns",
        event: "MQL accepted into the Sales pipeline.",
        analytics: "Open opportunity created for ₹1.8 lakh.",
        rule: "Contact policy — single owner (rule 3)",
        codes: ["M2", "M4"],
        decision: "Smart-lock nurture track stops. Ownership: Marketing → Sales.",
        crmUpdates: ["lead: nurture track cleared", "deal opened (stage: contact)", "customer owner → Sales"],
      };
    },
  },
  {
    when: (b) => ist(b, 8, 19, 44),
    run: async (ctx) => {
      const p = await personA();
      const reps = await partbReps();
      const need = { interest: "whole_home", related: ["smart_lock", "camera"], city: "Delhi NCR" };
      const scored = reps.map((r) => ({ r, m: repMatch({ id: r.id, name: r.name, city: r.city, role: r.role, expertise: r.expertise, conversionRate: r.conversionRate, capacity: r.capacity, openDeals: r.openDealsSnapshot ?? 0 }, need) })).sort((a, b) => b.m.score - a.m.score);
      const win = scored[0];
      const channel = salesChannelFor(A.budget);
      const [deal] = await db.select().from(schema.deals).where(eq(schema.deals.customerId, p.id));
      await db.update(schema.deals).set({ repId: win.r.id }).where(eq(schema.deals.id, deal.id));
      await db.update(schema.leads).set({ assignedRepId: win.r.id }).where(and(eq(schema.leads.customerId, p.id), eq(schema.leads.stage, "mql")));
      await setOwner(p.id, "sales", win.r.name);
      await recordRun(ctx, { key: "S1", customerId: p.id, trigger: "Hot MQL in Delhi NCR", conditions: scored.map((x) => ({ label: `${x.r.name} — ${PARTB_REPS.find((f) => f.name === x.r.name)?.specialism ?? ""}`, passed: x === win, value: String(x.m.score) })), actions: [`Assigned to ${win.r.name}`, `${channel} sales (₹1.8 L < ₹2 L)`], outcome: "executed" });
      return {
        title: `S1 allocation · ${scored.map((x) => `${x.r.name} ${x.m.score}`).join(" vs ")} → ${win.r.name}`,
        event: "Two Delhi NCR field reps compared.",
        analytics: scored.map((x) => `${x.r.name}: ${x.m.parts.join(" · ")} = ${x.m.score}`).join("\n"),
        rule: "S1 smart allocation — expertise, capacity, workload, city, conversion",
        codes: ["S1"],
        decision: `${win.r.name} wins (${win.m.score}). ₹1.8 L < ₹2 L → ${channel} sales, not enterprise.`,
        crmUpdates: [`deal rep → ${win.r.name}`, `customer owner → Sales · ${win.r.name}`],
      };
    },
  },
  {
    when: (b) => ist(b, 8, 19, 45),
    run: async (ctx) => {
      const p = await personA();
      const reps = await partbReps();
      const [lead] = await db.select().from(schema.leads).where(and(eq(schema.leads.customerId, p.id), eq(schema.leads.stage, "mql")));
      const [deal] = await db.select().from(schema.deals).where(eq(schema.deals.customerId, p.id));
      const rep = reps.find((r) => r.id === deal.repId)!;
      const need = { interest: "whole_home", related: ["smart_lock", "camera"], city: "Delhi NCR" };
      const views = await db.select().from(schema.webEvents).where(eq(schema.webEvents.customerId, p.id));
      const h = await createHandoff({
        now: ctx.now, customerId: p.id, leadId: lead.id, dealId: deal.id, tier: "Hot", slaHours: handoffSlaHours("Hot"), repId: rep.id,
        matchScores: reps.map((r) => { const m = repMatch({ id: r.id, name: r.name, city: r.city, role: r.role, expertise: r.expertise, conversionRate: r.conversionRate, capacity: r.capacity, openDeals: r.openDealsSnapshot ?? 0 }, need); return { repId: r.id, name: r.name, score: m.score, parts: m.parts }; }),
        pack: {
          history: [`${A.lead.ref}: smart-lock ad, 3 months ago (merged)`, "Security guide download (day 7)", `WhatsApp: “${A.message}”`],
          pagesViewed: views.filter((e) => e.type === "page_view").map((e) => e.detail),
          downloads: views.filter((e) => e.type === "download").map((e) => e.detail),
          budget: A.budget,
          timeline: A.timeline,
          scoreReasons: [...A.fit, ...A.intent].map((x) => `${x.label} (+${x.pts})`),
          consent: ["WhatsApp: updates & service ✓", "WhatsApp promotional ✗", "Email promotional ✗ (none recorded)"],
          preferredChannel: "whatsapp",
        },
      });
      return {
        title: `Hand-off to ${rep.name} with the context pack`,
        event: `${rep.name} receives the hand-off — Hot, confirm by ${new Date(h.slaDueAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}.`,
        analytics: "Context pack: merged history, pages viewed, download, budget, timeline, score reasons, consent flags, preferred channel (WhatsApp).",
        rule: "Ownership engine — one owner, hand-off record with SLA",
        codes: ["M4", "S1"],
        decision: `${rep.name} owns the customer. No one else contacts them.`,
        handoff: `Marketing → Sales · ${rep.name} · Hot · 2-hour SLA`,
        crmUpdates: ["handoffs: tier Hot, SLA due, context pack, match scores"],
      };
    },
  },
  {
    when: (b) => ist(b, 8, 19, 46),
    run: async (ctx, base) => {
      const p = await personA();
      const at = ist(base, 10, 11, 0);
      await db.insert(schema.appointments).values({ customerId: p.id, type: "site_visit", technician: "Arjun + technical consultant", scheduledAt: at, createdAt: ctx.now });
      await logActivity(ctx, { customerId: p.id, team: "sales", type: "consultant", title: "Technical consultant added to the site visit", detail: "Segment C (Premium Home) → whole-home design needs a consultant.", automationKey: "S2" });
      return {
        title: "S2 · technical consultant joins the site visit",
        event: "Segment C whole-home enquiry.",
        analytics: "Premium Home + whole-home automation → consultant required.",
        rule: "S2 site assessment & proposal",
        codes: ["S2"],
        decision: "Site visit within 3 days, with a technical consultant.",
        crmUpdates: [`appointment: site visit ${at.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" })} 11:00 · Arjun + consultant`],
      };
    },
  },
  {
    when: (b) => ist(b, 8, 19, 50),
    run: async (ctx) => {
      const p = await personA();
      const out = { sent: [] as TimelineMsg[], blocked: [] as TimelineMsg[] };
      await send(ctx, { customerId: p.id, channel: "whatsapp", body: `Hi Karan, I'm Arjun, your HomeSphere whole-home specialist. Which time suits you for a call: ${A.callSlots.join(", ")}?`, automationKey: "S1", sentBy: "Arjun", purpose: "transactional", label: "Customer notice (M4)" }, out);
      await db.update(schema.handoffs).set({ confirmedAt: ctx.now }).where(eq(schema.handoffs.customerId, p.id));
      return {
        title: "Customer notice on WhatsApp · Arjun confirms within SLA",
        event: "Arjun confirms the hand-off 8 minutes after assignment.",
        analytics: "Consent: WhatsApp transactional ✓ · owner = Arjun ✓ · no duplicate.",
        rule: "Contact policy → allowed (transactional, owner sending)",
        codes: ["M4", "S1"],
        decision: "Send one WhatsApp naming Arjun with three call slots.",
        crmUpdates: ["handoff confirmed (inside the 2-hour SLA)", "communications: 1 sent"],
        ...out,
      };
    },
  },
  {
    when: (b) => ist(b, 8, 20, 5),
    run: async (ctx) => {
      const p = await personA();
      const out = { sent: [] as TimelineMsg[], blocked: [] as TimelineMsg[] };
      await send(ctx, { customerId: p.id, channel: "whatsapp", body: "Weekend offer: 20% off smart cameras!", automationKey: "M3", label: "Promotional WhatsApp (M3)" }, out);
      await send(ctx, { customerId: p.id, channel: "email", subject: "Smart-home deals for you", body: "See this month's offers.", automationKey: "M3", label: "Promotional email (M3)" }, out);
      await send(ctx, { customerId: p.id, channel: "whatsapp", body: "Hi, Priya from HomeSphere — following up on your smart-lock interest.", automationKey: "S3", sentBy: "Priya", purpose: "transactional", label: "Second rep (Priya)" }, out);
      await send(ctx, { customerId: p.id, channel: "email", subject: "Smart-lock tips #4", body: "Five ways a smart lock keeps your family safe.", automationKey: "M2", label: "Old nurture message (M2)" }, out);
      await send(ctx, { customerId: p.id, channel: "whatsapp", body: `Hi Karan, I'm Arjun, your HomeSphere whole-home specialist. Which time suits you for a call: ${A.callSlots.join(", ")}?`, automationKey: "S1", sentBy: "Arjun", purpose: "transactional", label: "Repeat of the notice" }, out);
      return {
        title: `Blocked and logged · ${out.blocked.length} messages not sent`,
        event: "Other automations and a second rep try to reach Karan the same evening.",
        analytics: "Each attempt runs canContact(): consent → hold → single owner → weekly cap → 48-hour duplicate.",
        rule: "Contact policy — every outbound path",
        codes: ["M2", "M3", "S3"],
        decision: "None of these reach the customer. Each is logged with its reason.",
        crmUpdates: [`communications: ${out.blocked.length} × status “blocked” with reasons`],
        ...out,
      };
    },
  },
];

/* ───────── Scenario B ───────── */

async function ritu() {
  return byKey("scenario-b");
}

const STEPS_B: Step[] = [
  {
    when: (b) => ist(b, 1, 20, 15),
    run: async (ctx) => {
      const c = await ritu();
      const t = await createTicket(ctx, { customerId: c.id, channel: "whatsapp", category: "lock_malfunction", subject: "Entrance smart lock not working", description: "The entrance smart lock is not working and I can't lock the door. This is the third time this month — completely unacceptable.", source: "chatbot", sentiment: "very_negative" });
      await setSetting("partb_B_ticket", String(t.id));
      await recordSourceEvent(ctx.now, "service", `ticket #${t.id}`, "ticket_update", c.id);
      return {
        title: `20:15 · lock failure → ${t.priority}, 15-minute SLA`,
        event: "Ritu reports on WhatsApp that the entrance smart lock is not working — her 3rd complaint in 30 days.",
        analytics: `Security-critical category · after hours (20:15) · Segment C · sentiment ${t.sentiment.replace("_", " ")} · complaints in 30 days: 3.`,
        rule: "V1 omnichannel intake & priority routing",
        codes: ["V1"],
        decision: `${t.priority} · named on-call engineer (${B.engineer}) · first response within 15 minutes.`,
        crmUpdates: [`ticket #${t.id}: ${t.priority} · first response due 20:30 · fix SLA ${t.slaHours} h`, `owner: ${B.engineer}`],
      };
    },
  },
  {
    when: (b) => ist(b, 1, 20, 15),
    run: async () => {
      const [c, t, h0] = await Promise.all([ritu(), ticketB(), readSetting("partb_B_health0")]);
      const health = Number(h0) || c.health;
      if (!c.serviceHold) throw new Error(`V4 did not put Ritu on hold for ticket #${t.id} — press Run Scenario B to start again.`);
      return {
        title: "V4 escalation · service hold ON",
        event: `Risk check on ticket #${t.id}.`,
        analytics: `Negative sentiment (${t.sentiment.replace("_", " ")}) + 3 complaints in 30 days + LTV ₹2.5 lakh (≥ ₹1 lakh) · health ${health}/100 · value tier ${c.valueTier}.`,
        rule: "V4 risk escalation & cross-team service hold",
        codes: ["V4"],
        decision: "Service hold ON + senior service manager alerted",
        crmUpdates: [`ticket #${t.id}: escalated`, `customer: service hold ON — ${c.serviceHoldReason}`, "notification + approval: senior manager call"],
      };
    },
  },
  {
    when: (b) => ist(b, 1, 20, 16),
    run: async (ctx) => {
      const c = await ritu();
      const out = { sent: [] as TimelineMsg[], blocked: [] as TimelineMsg[] };
      await send(ctx, { customerId: c.id, channel: "whatsapp", body: "Evening scenes: set the mood with HomeSphere smart lighting — 15% off this week.", automationKey: "M3", label: `Tomorrow 10:00 campaign “${B.campaign.name}” (M3)` }, out);
      await send(ctx, { customerId: c.id, channel: "whatsapp", body: "Your HomeSphere Care renews in 10 days — renew now to stay covered.", automationKey: "V5", kind: "renewal", label: "Care renewal reminder (V5)" }, out);
      const [deal] = await db.select().from(schema.deals).where(eq(schema.deals.customerId, c.id));
      await notify(ctx, { team: "sales", title: `Service hold: ${c.name} — no selling`, body: `${B.accountOwner}: P1 lock failure, 3rd complaint. Cross-sell paused. Join the renewal call later.`, severity: "warning", link: `/customers/${c.id}` });
      await logActivity(ctx, { customerId: c.id, team: "sales", type: "owner_notified", title: `Account owner ${B.accountOwner} informed — no selling`, detail: "Joins the renewal call once the fix is confirmed.", automationKey: "V4" });
      await logActivity(ctx, { customerId: c.id, team: "marketing", type: "campaign_exclusion", title: `Removed from “${B.campaign.name}” (tomorrow 10:00)`, detail: "Reason: service hold. Marketing manager to confirm the exclusion.", automationKey: "M3" });
      const [pl] = await db.select().from(schema.priorityLog).where(eq(schema.priorityLog.customerId, c.id)).orderBy(desc(schema.priorityLog.id)).limit(1);
      return {
        title: "The hold acts immediately",
        event: "Everything else scheduled for Ritu is checked against the hold.",
        analytics: pl ? `Priority resolver: ${pl.reason}` : "Priority resolver: Safety outranks Sales and Marketing.",
        rule: "Contact policy (hold) · priority resolver · S5 · V5",
        codes: ["M3", "S5", "V5", "V4"],
        decision: `Campaign blocked (service hold) · cross-sell “${deal?.holdStatus ?? "on hold – service"}” · renewal reminder held · Care cover extended 30 days · account owner told: no selling.`,
        crmUpdates: [`deal: ${deal?.holdStatus ?? "—"}`, `Care renews ${c.careRenewalDate?.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })} (extended 30 days)`, "priority_log: Safety wins"],
        ...out,
      };
    },
  },
  {
    when: (b) => ist(b, 1, 20, 17),
    run: async (ctx) => {
      const c = await ritu();
      const t = await ticketB();
      const out = { sent: [] as TimelineMsg[], blocked: [] as TimelineMsg[] };
      await send(ctx, { customerId: c.id, channel: "whatsapp", body: `Hi Ritu, we're on it — ticket #${t.id}. ${B.engineer} will call you within 15 minutes. Meanwhile your door can be locked with the manual key: insert it under the keypad cover and turn clockwise.`, automationKey: "V1", purpose: "service", label: "Service message" }, out);
      return {
        title: "WhatsApp to Ritu · service purpose, allowed",
        event: "Acknowledgement with what happens next.",
        analytics: "Hold allows service messages only.",
        rule: "Contact policy → allowed (service)",
        codes: ["V1"],
        decision: "Ticket number, engineer's name, safe manual-key steps, call within 15 minutes.",
        crmUpdates: ["communications: 1 sent (service)"],
        ...out,
      };
    },
  },
  {
    when: (b) => ist(b, 1, 20, 28),
    run: async (ctx, base) => {
      const c = await ritu();
      const t = await ticketB();
      await db.update(schema.tickets).set({ firstResponseAt: ctx.now, status: "in_progress" }).where(eq(schema.tickets.id, t.id));
      const visit = ist(base, 1, 22, 0);
      await db.insert(schema.appointments).values({ customerId: c.id, type: "repair", technician: "Emergency technician (on call)", scheduledAt: visit, createdAt: ctx.now });
      await logActivity(ctx, { customerId: c.id, team: "service", type: "call", title: `${B.engineer} called — remote reset failed`, detail: "Lock firmware unresponsive. Emergency technician booked for 22:00 tonight.", automationKey: "V1" });
      return {
        title: "20:28 · engineer calls, remote reset fails",
        event: `${B.engineer} calls 13 minutes after the report (inside the 15-minute SLA).`,
        analytics: "Remote reset attempted — lock unresponsive.",
        rule: "V1 P1 handling · V3 field visit",
        codes: ["V1", "V3"],
        decision: "Emergency technician tonight at 22:00.",
        crmUpdates: [`ticket #${t.id}: first response 20:28, in progress`, "appointment: emergency repair 22:00"],
      };
    },
  },
  {
    when: (b) => ist(b, 1, 21, 10),
    run: async (ctx) => {
      const c = await ritu();
      await notify(ctx, { team: "manager", title: `Senior manager call: ${c.name}`, body: "P1 lock failure, 3rd complaint in 30 days, ₹2.5 L spend, Care renews in 10 days. Full history on the record.", severity: "critical", link: `/customers/${c.id}` });
      await logActivity(ctx, { customerId: c.id, team: "service", type: "call", title: `${B.seniorManager} (senior service manager) called Ritu personally`, detail: "Apologised, confirmed tonight's technician, owns the recovery from here.", automationKey: "V4" });
      return {
        title: "21:10 · senior service manager calls personally",
        event: `${B.seniorManager} is alerted with the full history within the hour.`,
        analytics: "Customer 360: ₹2.5 L spend · 3 referrals · 3rd complaint · renewal in 10 days · open cross-sell (paused).",
        rule: "V4 escalation — senior owner for high-value recovery",
        codes: ["V4"],
        decision: `${B.seniorManager} owns the recovery, approves goodwill, and decides when to lift the hold.`,
        crmUpdates: ["activity: senior manager call", "notification to the manager"],
      };
    },
  },
  {
    when: (b) => ist(b, 1, 21, 11),
    run: async () => {
      const t = await ticketB();
      const created = t.createdAt.getTime();
      const sla = 15 * MIN; // P1 first-response SLA
      const fmt = (ms: number) => new Date(ms).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
      const responded = t.firstResponseAt?.getTime() ?? Infinity;
      const ladder = [
        { at: created + 0.75 * sla, who: "75% of SLA → agent alerted" },
        { at: created + sla, who: "SLA breach → team lead" },
        { at: created + 2 * sla, who: "2× SLA → manager" },
      ];
      return {
        title: "Escalation ladder",
        event: "Timers on the P1 ticket.",
        analytics: ladder.map((l) => `${fmt(l.at)} ${l.who} — ${l.at < responded ? "fired" : "not needed (answered at " + fmt(responded) + ")"}`).join("\n"),
        rule: "V4 escalation matrix: 75% → agent · breach → lead · 2× → manager",
        codes: ["V4"],
        decision: "First response at 20:28 beat the breach; only the 75% agent alert fired.",
        crmUpdates: ["ticket escalation timers recorded"],
      };
    },
  },
  {
    when: (b) => ist(b, 2, 11, 30),
    run: async (ctx) => {
      const c = await ritu();
      const t = await ticketB();
      await db.update(schema.tickets).set({ status: "resolved", resolvedAt: ctx.now, surveySentAt: ctx.now }).where(eq(schema.tickets.id, t.id));
      await logActivity(ctx, { customerId: c.id, team: "service", type: "root_cause", title: "Lock replaced — root cause logged", detail: "Root cause: faulty motor board in batch LK-2207. Batch flagged for preventive checks.", automationKey: "V3" });
      await requestApproval(ctx, { key: "V4", customerId: c.id, team: "manager", kind: "goodwill", refId: t.id, title: `Goodwill for ${c.name}: Care extended 3 months free`, detail: "P1 lock failure, 3rd complaint in 30 days. Recovery approved by the senior service manager.", recommendation: "Approve — extend HomeSphere Care by 3 months at no cost." });
      const out = { sent: [] as TimelineMsg[], blocked: [] as TimelineMsg[] };
      await send(ctx, { customerId: c.id, channel: "whatsapp", body: `Hi Ritu, your new lock is fitted. How did we do? Reply 1–5 (ticket #${t.id}).`, automationKey: "V4", purpose: "service", label: "CSAT survey" }, out);
      return {
        title: "Next day · lock replaced, goodwill approval, CSAT survey",
        event: "Technician replaces the lock; root cause logged.",
        analytics: "Fix confirmed. Hold stays on until the senior manager lifts it.",
        rule: "V3 field visit · V4 recovery · survey loop",
        codes: ["V3", "V4"],
        decision: `${B.seniorManager} approves Care +3 months free (in Approvals). CSAT survey sent.`,
        crmUpdates: [`ticket #${t.id}: resolved, survey sent`, "approval: goodwill Care +3 months", "activity: root cause"],
        ...out,
      };
    },
  },
];

const STEPS: Record<ScenarioKey, Step[]> = { A: STEPS_A, B: STEPS_B };
export const STEP_COUNT: Record<ScenarioKey, number> = { A: STEPS_A.length, B: STEPS_B.length };

/* ───────── public API ───────── */

async function partbCtx(now: Date): Promise<Ctx> {
  const ctx = await getCtx();
  return { ...ctx, mode: "onesphere", partB: true, now };
}

export async function scenarioState(s: ScenarioKey) {
  const rows = await db.select().from(schema.settings).where(inArray(schema.settings.key, [`partb_${s}_step`, `partb_${s}_base`, `partb_${s}_ff`]));
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { done: Number(m[`partb_${s}_step`] ?? 0) || 0, base: m[`partb_${s}_base`] ? new Date(m[`partb_${s}_base`]) : null, ff: m[`partb_${s}_ff`] ? (JSON.parse(m[`partb_${s}_ff`]) as FastForward) : null, total: STEP_COUNT[s] };
}

/* A double-click (or a retried request on a slow connection) must never run a step twice.
   Each scenario takes a 2-minute lease in the settings table: an atomic upsert that only
   succeeds when no other request holds an unexpired lease. */
const LEASE_MS = 120_000;
async function withLock<T>(s: ScenarioKey, fn: () => Promise<T>): Promise<T> {
  const key = `partb_${s}_lock`;
  const now = new Date();
  const { rows } = await pool.query(
    `insert into settings (key, value) values ($1, $2)
     on conflict (key) do update set value = excluded.value where settings.value < $3
     returning key`,
    [key, new Date(now.getTime() + LEASE_MS).toISOString(), now.toISOString()],
  );
  if (!rows.length) throw new Error(`Scenario ${s} is already running — wait a moment and refresh.`);
  try {
    return await fn();
  } finally {
    await pool.query("update settings set value = '' where key = $1", [key]);
  }
}

/** Resets only this scenario's demo records and seeds the "before" state from the deck. */
export function resetScenario(s: ScenarioKey) {
  return withLock(s, () => doReset(s));
}

async function doReset(s: ScenarioKey) {
  const ctx = await getCtx();
  const base = baseFor(s, ctx.now);
  await wipe(s);
  if (s === "A") await seedA(base);
  else await seedB(base);
  await setSetting(`partb_${s}_step`, "0");
  await setSetting(`partb_${s}_base`, base.toISOString());
  await setSetting(`partb_${s}_ff`, "");
  return base;
}

/** Runs the next step; returns false when the scenario is complete. */
export function nextStep(s: ScenarioKey) {
  return withLock(s, () => doNext(s));
}

async function doNext(s: ScenarioKey) {
  let st = await scenarioState(s);
  if (!st.base || !(await byKey(s === "A" ? "scenario-a-lead" : "scenario-b"))) {
    await doReset(s);
    st = await scenarioState(s);
  }
  if (st.done >= st.total) return false;
  const step = STEPS[s][st.done];
  const at = step.when(st.base!);
  const out = await step.run(await partbCtx(at), st.base!);
  // The unique (scenario, step) index makes a repeated insert a no-op rather than a second copy.
  await db.insert(schema.partbSteps).values({
    scenario: s, step: st.done + 1, at, title: out.title, event: out.event, analytics: out.analytics ?? "", rule: out.rule ?? "", codes: out.codes ?? [],
    decision: out.decision ?? "", handoff: out.handoff ?? "", crmUpdates: out.crmUpdates ?? [], sent: out.sent ?? [], blocked: out.blocked ?? [], createdAt: new Date(),
  }).onConflictDoNothing();
  await setSetting(`partb_${s}_step`, String(st.done + 1));
  return true;
}

/** Resets and replays every step in one server request, under one lock. */
export function runAll(s: ScenarioKey) {
  return withLock(s, async () => {
    await doReset(s);
    while (await doNext(s));
  });
}

export async function timeline(s: ScenarioKey) {
  const rows = await db.select().from(schema.partbSteps).where(eq(schema.partbSteps.scenario, s)).orderBy(schema.partbSteps.step, schema.partbSteps.id);
  // One card per step, even if an older database still holds a duplicate row.
  return rows.filter((r, i) => i === 0 || rows[i - 1].step !== r.step);
}

/* ───────── Scenario B: resume rules & fast-forward ───────── */

export type ResumeRow = { item: string; rule: string; status: "resumes" | "blocked" | "waiting" | "offered"; detail: string };
export type FastForward = { csat: number; health: number; rows: ResumeRow[] };

/** Live status of each paused item (shown before and after the fast-forward). */
export async function resumeRules(at?: Date): Promise<ResumeRow[]> {
  const c = await ritu();
  if (!c) return [];
  const st = await scenarioState("B");
  const now = at ?? (st.base ? new Date(st.base.getTime() + (st.ff ? 15 : 1) * DAY + 12 * HOUR) : new Date());
  const tickets = await db.select().from(schema.tickets).where(eq(schema.tickets.customerId, c.id));
  const open = tickets.filter((t) => ["open", "in_progress", "escalated"].includes(t.status)).length;
  const lastComplaint = Math.max(0, ...tickets.filter((t) => t.isComplaint).map((t) => t.createdAt.getTime()));
  const quiet = (now.getTime() - lastComplaint) / DAY >= 14;
  const gate = passesHealthGate({ openTickets: open, serviceHold: c.serviceHold, lastCsat: c.lastCsat, lastOfferAt: null, health: c.health, healthStale: c.healthStale }, now);
  const conds = [
    { ok: !c.serviceHold, label: "hold lifted" },
    { ok: (c.lastCsat ?? 0) >= 4, label: `post-fix CSAT ≥ 4/5 (now ${c.lastCsat ?? "—"})` },
    { ok: quiet, label: "14 days with no new complaint" },
    { ok: (c.health ?? 0) >= 60, label: `health ≥ 60 (now ${c.health ?? "—"})` },
  ];
  const failing = conds.filter((x) => !x.ok).map((x) => x.label);
  const passes = failing.length === 0 && gate.passed;
  const [approval] = await db.select().from(schema.approvals).where(and(eq(schema.approvals.customerId, c.id), eq(schema.approvals.kind, "cross_sell_resume")));
  const [goodwill] = await db.select().from(schema.approvals).where(and(eq(schema.approvals.customerId, c.id), eq(schema.approvals.kind, "goodwill")));
  const fixed = tickets.some((t) => t.category === "lock_malfunction" && t.status === "resolved");
  return [
    { item: `Smart-lighting offer (“${B.campaign.name}”)`, rule: "Hold lifted + post-fix CSAT ≥ 4/5 + 14 days without a new complaint + health ≥ 60", status: passes ? "resumes" : "blocked", detail: passes ? "All conditions met — included in the next send." : `Still blocked: ${failing.join(", ") || gate.checks.filter((x) => !x.passed).map((x) => x.label).join(", ")}` },
    { item: `Cross-sell (${B.crossSell.title})`, rule: "Same gate + account owner approval", status: !passes ? "blocked" : approval?.status === "approved" ? "resumes" : "waiting", detail: !passes ? `Still blocked: ${failing.join(", ")}` : approval?.status === "approved" ? `Gate passed and ${B.accountOwner} (account owner) approved — opportunity active again.` : `Gate passed — waiting for ${B.accountOwner}'s approval (in Approvals).` },
    { item: "Care renewal", rule: "After the fix is confirmed, the senior manager offers renewal with the goodwill extension", status: fixed ? "offered" : "waiting", detail: fixed ? `Fix confirmed — ${B.seniorManager} offers renewal with Care +3 months free${goodwill ? ` (approval ${goodwill.status})` : ""}.` : "Waiting for the fix." },
    { item: "Referral ask", rule: "Only once she scores as a promoter again (CSAT ≥ 4/5)", status: (c.lastCsat ?? 0) >= 4 && !c.serviceHold ? "resumes" : "blocked", detail: (c.lastCsat ?? 0) >= 4 ? (c.serviceHold ? "Promoter, but the hold is still on." : "Promoter again — referral ask allowed.") : `CSAT ${c.lastCsat ?? "—"}/5 — not a promoter.` },
  ];
}

/** Fast-forward 14 days after the fix with the CSAT the class chooses; shows each paused item resuming or staying blocked. */
export function fastForwardB(csat: number, by: string) {
  return withLock("B", () => doFastForwardB(csat, by));
}

async function doFastForwardB(csat: number, by: string) {
  if (!Number.isInteger(csat) || csat < 1 || csat > 5) throw new Error("CSAT must be 1–5.");
  const st = await scenarioState("B");
  if (st.done < st.total) throw new Error("Run Scenario B to the end first.");
  const c = await ritu();
  const now = new Date(st.base!.getTime() + 15 * DAY + 12 * HOUR);
  const ctx = await partbCtx(now);
  const t = await ticketB();
  // The answer to the survey, and usage recovering (or not) over the fortnight.
  const usage = csat >= 4 ? -5 : csat === 3 ? -25 : -40;
  await db.update(schema.tickets).set({ csat }).where(eq(schema.tickets.id, t.id));
  // Goodwill approved by the senior manager: Care +3 months on top of the 30-day hold extension.
  await db.update(schema.approvals).set({ status: "approved", decidedBy: B.seniorManager, decidedAt: now }).where(and(eq(schema.approvals.customerId, c.id), eq(schema.approvals.kind, "goodwill"), eq(schema.approvals.status, "pending")));
  const renewal = new Date((c.careRenewalDate ?? now).getTime() + 90 * DAY);
  await db.update(schema.customers).set({ lastCsat: csat, appUsageChange: usage, careRenewalDate: renewal, serviceHold: false, serviceHoldReason: null }).where(eq(schema.customers.id, c.id));
  await db.update(schema.deals).set({ holdStatus: null }).where(eq(schema.deals.customerId, c.id));
  // Devices keep reporting through the fortnight (telemetry stays fresh).
  await db.update(schema.devices).set({ lastSeenAt: now }).where(eq(schema.devices.customerId, c.id));
  await logActivity(ctx, { customerId: c.id, team: "service", type: "hold_lifted", title: `Service hold lifted by ${B.seniorManager}`, detail: `Fix confirmed 14 days ago; post-fix CSAT ${csat}/5.`, automationKey: "V4" });
  const h = await refreshHealth(now, c.id);
  // Cross-sell needs the account owner's yes once the gate passes.
  const rows0 = await resumeRules(now);
  if (rows0[1].status === "waiting") {
    const [exists] = await db.select().from(schema.approvals).where(and(eq(schema.approvals.customerId, c.id), eq(schema.approvals.kind, "cross_sell_resume")));
    if (!exists) await requestApproval(ctx, { key: "S5", customerId: c.id, team: "sales", kind: "cross_sell_resume", title: `Resume cross-sell for ${c.name}?`, detail: `Health ${h.score}/100, CSAT ${csat}/5, 14 days without a complaint, hold lifted.`, recommendation: `${B.accountOwner}: approve to reopen the smart-lighting opportunity.` });
    // Within the 14 days the account owner reviews the gate result and approves (the human checkpoint).
    await db.update(schema.approvals).set({ status: "approved", decidedBy: `${B.accountOwner} (account owner)`, decidedAt: now }).where(and(eq(schema.approvals.customerId, c.id), eq(schema.approvals.kind, "cross_sell_resume"), eq(schema.approvals.status, "pending")));
    await db.update(schema.deals).set({ holdStatus: null }).where(eq(schema.deals.customerId, c.id));
  }
  const rows = await resumeRules(now);
  for (const r of rows) await recordRun(ctx, { key: r.item.startsWith("Smart") ? "M3" : r.item.startsWith("Cross") ? "S5" : r.item.startsWith("Care") ? "V5" : "V4", customerId: c.id, trigger: "Fast-forward 14 days after the fix", conditions: [{ label: r.rule, passed: r.status === "resumes" || r.status === "offered", value: r.status }], actions: [r.detail], outcome: r.status === "resumes" || r.status === "offered" ? "executed" : "suppressed" });
  const ff: FastForward = { csat, health: h.score, rows };
  await setSetting("partb_B_ff", JSON.stringify(ff));
  await db.delete(schema.partbSteps).where(and(eq(schema.partbSteps.scenario, "B"), eq(schema.partbSteps.step, STEP_COUNT.B + 1)));
  await db.insert(schema.partbSteps).values({
    scenario: "B", step: STEP_COUNT.B + 1, at: now, title: `+14 days · post-fix CSAT ${csat}/5 → health ${h.score}`, event: `${by} fast-forwards 14 days. Ritu answered the survey with ${csat}/5; app usage ${usage}% vs before.`,
    analytics: `Health ${h.score}/100 — ${h.reasons.join(" · ") || "no penalties"}`, rule: "Resume rules (health gate + hold + CSAT + quiet period)", codes: ["V5", "M3", "S5"],
    decision: rows.map((r) => `${r.item}: ${r.status}`).join(" · "), crmUpdates: ["hold lifted by the senior manager", "Care +3 months goodwill applied", `CSAT ${csat}/5`, `health ${h.score}`], sent: [], blocked: [], createdAt: new Date(),
  });
  return ff;
}

/** Customers in each scenario, for links from the page. */
export async function scenarioPeople() {
  const rows = await db.select({ id: schema.customers.id, key: schema.customers.partbKey, hsId: schema.customers.hsId, name: schema.customers.name, mergedIntoId: schema.customers.mergedIntoId }).from(schema.customers).where(or(like(schema.customers.partbKey, "scenario-a%"), eq(schema.customers.partbKey, "scenario-b")));
  return rows;
}
