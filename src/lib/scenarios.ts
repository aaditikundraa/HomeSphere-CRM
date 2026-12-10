import { db, schema } from "@/db";
import { and, desc, eq } from "drizzle-orm";
import { Ctx, flushBatch, getCtx, withBatch } from "./core";
import {
  answerSurvey,
  appointmentMissed,
  completeAppointment,
  createEnquiry,
  createTicket,
  deviceOffline,
  fastForward,
  fastForwardHours,
  lifecycleDaily,
  lowBattery,
  newBranch,
  resolveTicket,
  runCampaign,
  runDaily,
  societyBulkQuote,
  socialMention,
  trackBehaviour,
} from "./engine";

export type ScenarioResult = { message: string; link?: string };

async function customerByName(name: string) {
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.name, name)).orderBy(schema.customers.id).limit(1);
  if (!c) throw new Error(`Demo customer "${name}" not found — reset demo data first.`);
  return c;
}

function istAt(base: Date, hh: number, mm: number) {
  // Same calendar day (IST) as base, at hh:mm IST
  const ist = new Date(base.getTime() + 5.5 * 3600_000);
  let d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), hh, mm) - 5.5 * 3600_000);
  if (d.getTime() > base.getTime()) d = new Date(d.getTime() - 86_400_000); // most recent occurrence
  return d;
}

const uniq = () => Math.floor(Date.now() / 1000) % 100000;

export type Scenario = {
  id: string;
  team: "marketing" | "sales" | "service" | "cross";
  title: string;
  brief: string;
  automations: string[];
  run: (ctx: Ctx) => Promise<ScenarioResult>;
};

export const SCENARIOS: Scenario[] = [
  {
    id: "guide-vs-consult",
    team: "marketing",
    title: "Guide download vs ₹2 lakh consultation",
    brief: "§3 — every lead is treated similarly",
    automations: ["M1", "M2", "M4", "S1"],
    run: async (ctx) => {
      const n = uniq();
      await createEnquiry(ctx, { name: "Rahul Khanna", email: `rahul.khanna.${n}@example.com`, phone: `+91900${n}1`, city: "Delhi NCR", segment: "A", propertyType: "Apartment", homeOwner: false, source: "Instagram / Facebook", enquiry: "guide_download", productInterest: "camera", budget: null });
      const r = await createEnquiry(ctx, { name: "Anjali Sethi", email: `anjali.sethi.${n}@example.com`, phone: `+91900${n}2`, city: "Delhi NCR", segment: "C", propertyType: "Independent villa", homeOwner: true, source: "Website", enquiry: "consultation", productInterest: "whole_home", budget: 200000 });
      await trackBehaviour(ctx, r.customerId, "page_view", "/pricing/whole_home", 2);
      return { message: "Rahul (guide download) went into the Security-starter nurture track. Anjali (₹2 L consultation) scored as a Hot MQL and was routed to a field rep with a 2-hour SLA.", link: "/marketing" };
    },
  },
  {
    id: "smartlock-browser",
    team: "marketing",
    title: "Visitor keeps viewing smart-lock pages",
    brief: "§4 — smart-lock visitor still gets camera ads",
    automations: ["M1", "M2", "M4"],
    run: async (ctx) => {
      const n = uniq();
      const r = await createEnquiry(ctx, { name: "Kunal Arora", email: `kunal.arora.${n}@example.com`, phone: `+91901${n}`, city: "Mumbai", segment: "B", propertyType: "Apartment", homeOwner: true, source: "Instagram / Facebook", enquiry: "ad_click", productInterest: "camera", budget: null });
      await trackBehaviour(ctx, r.customerId, "page_view", "/products/smart_lock", 4);
      await trackBehaviour(ctx, r.customerId, "page_view", "/pricing/smart_lock", 3);
      await trackBehaviour(ctx, r.customerId, "email_open", "Smart lock guide", 2);
      return { message: "Kunal started on camera ads → nurture track switched to Smart lock → after pricing views and email opens his score crossed 60 and he was handed to Sales.", link: `/customers/${r.customerId}` };
    },
  },
  {
    id: "existing-customer",
    team: "marketing",
    title: "Existing camera customer asks about smart locks",
    brief: "§1 — non-linear journey",
    automations: ["M1", "S1"],
    run: async (ctx) => {
      const c = await customerByName("Rakesh Agarwal");
      await createEnquiry(ctx, { name: c.name, email: c.email, phone: c.phone, city: c.city, segment: c.segment, propertyType: c.propertyType, homeOwner: c.homeOwner, source: "Website", enquiry: "website_form", productInterest: "smart_lock", budget: 15000 });
      return { message: "Rakesh was recognised as an existing customer (no duplicate record) and routed straight to his account owner.", link: `/customers/${c.id}` };
    },
  },
  {
    id: "architect",
    team: "marketing",
    title: "Architect refers a ₹2.5 lakh villa project",
    brief: "§3 — architects & interior designers",
    automations: ["MP", "M1", "M4", "S1"],
    run: async (ctx) => {
      const n = uniq();
      const r = await createEnquiry(ctx, { name: "Rhea Kapoor", email: `rhea.kapoor.${n}@example.com`, phone: `+91902${n}`, city: "Delhi NCR", segment: "C", propertyType: "Independent villa", homeOwner: true, source: "Architect / interior designer", enquiry: "partner_referral", productInterest: "whole_home", budget: 250000, partnerName: "Studio Anagram Architects" });
      return { message: "Partner lead fast-tracked (+20), handed off as Hot, routed by expertise — and because it's ≥ ₹2 L the sales manager must confirm the allocation.", link: `/customers/${r.customerId}` };
    },
  },
  {
    id: "exhibition",
    team: "marketing",
    title: "Lead captured at a housing-society event",
    brief: "§3 — exhibitions and society events",
    automations: ["MP", "M1"],
    run: async (ctx) => {
      const n = uniq();
      const r = await createEnquiry(ctx, { name: "Manoj Tiwari", email: `manoj.tiwari.${n}@example.com`, phone: `+91903${n}`, city: "Pune", segment: "B", propertyType: "Apartment", homeOwner: true, source: "Exhibition / society event", enquiry: "event_scan", productInterest: "doorbell", budget: 35000 });
      return { message: "Same-day WhatsApp thank-you with the brochure, trusted-source bonus applied.", link: `/customers/${r.customerId}` };
    },
  },
  {
    id: "campaign",
    team: "marketing",
    title: "Launch 'Festive Security Sale' camera campaign",
    brief: "§4 — campaign relevance · §9 aggressive cross-selling",
    automations: ["M3"],
    run: async (ctx) => {
      const res = await runCampaign(ctx, { name: "Festive Security Sale", product: "camera", segments: ["A", "B", "C"], message: "our Festive Security Sale is on — up to 20% off HomeSphere cameras and doorbells this week only.", channel: "email" }, false);
      return { message: `Campaign launched (${ctx.mode === "legacy" ? "legacy: broad list" : "One HomeSphere rules"}): ${res.counts.send} sent, ${res.counts.personalise} personalised for owners, ${res.counts.suppress} suppressed.`, link: "/marketing/campaigns" };
    },
  },
  {
    id: "business-3l",
    team: "sales",
    title: "₹3 lakh small-business security enquiry",
    brief: "§6 — ₹3 L deal to the next available rep",
    automations: ["M1", "M4", "S1", "S5"],
    run: async (ctx) => {
      const n = uniq();
      const r = await createEnquiry(ctx, { name: "Nitin Arora", businessName: "Café Mocha (3 outlets)", email: `nitin.arora.${n}@example.com`, phone: `+91904${n}`, city: "Bengaluru", segment: "D", propertyType: "Restaurant", homeOwner: false, source: "Business prospect list", enquiry: "business_quote", productInterest: "business_security", budget: 300000 });
      return { message: ctx.mode === "legacy" ? "Legacy: assigned to whichever Bengaluru rep was next in rotation." : "Routed to the enterprise rep with business-security expertise and capacity — awaiting sales-manager confirmation (≥ ₹2 L).", link: `/customers/${r.customerId}` };
    },
  },
  {
    id: "case-1",
    team: "service",
    title: "Case 1 — How do I change my app password?",
    brief: "§8 Case 1",
    automations: ["V1"],
    run: async (ctx) => {
      const c = await customerByName("Amit Shah");
      const t = await createTicket(ctx, { customerId: c.id, channel: "App", category: "password", subject: "How do I change my password?", description: "I want to change the password in the mobile app." });
      return { message: `Ticket #${t.id} → ${t.priority} (${t.queue}).`, link: `/service/tickets/${t.id}` };
    },
  },
  {
    id: "case-2",
    team: "service",
    title: "Case 2 — Restaurant: 1 of 6 cameras offline",
    brief: "§8 Case 2",
    automations: ["V1"],
    run: async (ctx) => {
      const c = await customerByName("Farhan Qureshi");
      const t = await createTicket(ctx, { customerId: c.id, channel: "Phone", category: "camera_offline", subject: "Dining hall camera temporarily offline", description: "One of our six cameras (dining hall) is showing offline since this afternoon." });
      return { message: `Ticket #${t.id} → ${t.priority} (${t.queue}).`, link: `/service/tickets/${t.id}` };
    },
  },
  {
    id: "case-3",
    team: "service",
    title: "Case 3 — Premium main-door lock dead at 10:30 pm",
    brief: "§8 Case 3",
    automations: ["V1", "V4"],
    run: async (ctx) => {
      const c = await customerByName("Meera Iyer");
      const t = await createTicket(ctx, { customerId: c.id, channel: "Phone", category: "lock_malfunction", subject: "Main entrance smart lock completely stopped working", description: "The smart lock on our main entrance has completely stopped working. We can't lock the door for the night.", createdAt: istAt(ctx.now, 22, 30) });
      return { message: `Ticket #${t.id} → ${t.priority} (${t.queue}).`, link: `/service/tickets/${t.id}` };
    },
  },
  {
    id: "case-4",
    team: "service",
    title: "Case 4 — Installation team misses a 3rd time",
    brief: "§8 Case 4",
    automations: ["V3", "V1", "V4"],
    run: async (ctx) => {
      const c = await customerByName("Pooja Nair");
      const [a] = await db.select().from(schema.appointments).where(and(eq(schema.appointments.customerId, c.id), eq(schema.appointments.status, "scheduled")));
      if (a) await appointmentMissed(ctx, a.id);
      else
        await createTicket(ctx, { customerId: c.id, channel: "Phone", category: "complaint", subject: "Installation team failed to arrive — third time this month", description: "This is the third time this month the installation team did not arrive at the agreed time. Unacceptable." });
      return { message: ctx.mode === "legacy" ? "Legacy: the miss is only logged — nothing happens until Pooja complains again." : "3rd missed visit → apology + priority slot → complaint ticket → escalated to a senior manager, service hold ON.", link: `/customers/${c.id}` };
    },
  },
  {
    id: "all-cases",
    team: "service",
    title: "Run Cases 1–4 together (watch the queue reorder)",
    brief: "§8 — processed by arrival time",
    automations: ["V1", "V3", "V4"],
    run: async (ctx) => {
      for (const id of ["case-1", "case-2", "case-3", "case-4"]) await SCENARIOS.find((s) => s.id === id)!.run(ctx);
      return { message: ctx.mode === "legacy" ? "Legacy: all four tickets sit in one queue in arrival order (P3)." : "All four cases created — the queue now orders them by urgency and relationship, not arrival time.", link: "/service" };
    },
  },
  {
    id: "telemetry",
    team: "service",
    title: "Camera goes offline (device telemetry)",
    brief: "§7 — camera offline · proactive service",
    automations: ["V1"],
    run: async (ctx) => {
      const c = await customerByName("Arjun Mehta");
      const [d] = await db.select().from(schema.devices).where(and(eq(schema.devices.customerId, c.id), eq(schema.devices.type, "Security camera")));
      const t = await deviceOffline(ctx, d.id);
      return { message: t ? `Proactive ticket #${t.id} opened and Arjun was messaged before he noticed.` : "Legacy: nobody knows until Arjun calls.", link: `/customers/${c.id}` };
    },
  },
  {
    id: "complaint-renewal",
    team: "cross",
    title: "Brief §8 example: Sumidha's 4th complaint (₹2.5 L, 3 referrals, renewal in 10 days, active cross-sell)",
    brief: "§1 complaint + renewal · §1 unhappy high-value customer targeted",
    automations: ["V1", "V4", "V5", "M3", "S5"],
    run: async (ctx) => {
      const c = await customerByName("Sumidha Kapoor");
      await createTicket(ctx, { customerId: c.id, channel: "Email", category: "complaint", subject: "Doorbell and garden camera failing again — fed up", description: "This is unacceptable. The garden camera and doorbell keep failing and the technician visit last week fixed nothing. I'm fed up and considering posting a review." });
      return { message: ctx.mode === "legacy" ? "Legacy: complaint queued as one more ticket — nobody sees it is her 4th; marketing and sales carry on as usual." : "Her 4th complaint in 4 months — escalated to a senior manager. Service hold ON: renewal reminder held, campaigns suppressed and Isha's smart-lock deal paused.", link: `/customers/${c.id}` };
    },
  },
  {
    id: "resolve-sumidha",
    team: "cross",
    title: "Resolve Sumidha's complaint (CSAT 5/5)",
    brief: "§1 — recovery, then renewal",
    automations: ["V4", "V5", "MP"],
    run: async (ctx) => {
      const c = await customerByName("Sumidha Kapoor");
      const open = await db.select().from(schema.tickets).where(and(eq(schema.tickets.customerId, c.id)));
      const pending = open.filter((t) => t.status !== "resolved");
      if (!pending.length) return { message: "Sumidha has no open tickets — run the complaint scenario first.", link: `/customers/${c.id}` };
      for (const t of pending) await resolveTicket(ctx, t.id, 9, "Replaced doorbell and garden camera; senior manager followed up.", "Demo");
      return { message: "Hold lifted → renewal released with a free month → selling resumes → referral invitation sent (CSAT 5/5).", link: `/customers/${c.id}` };
    },
  },
  {
    id: "social",
    team: "service",
    title: "Negative post on social media",
    brief: "§8 — reviews before managers know",
    automations: ["V4"],
    run: async (ctx) => {
      const c = await customerByName("Vivek Bansal");
      await socialMention(ctx, c.id, "@HomeSphere my cameras have been offline for days, worst service ever. Never again. #HomeSphere");
      return { message: ctx.mode === "legacy" ? "Legacy: nobody in service sees the post." : "Post detected → complaint ticket → senior manager alerted within minutes, service hold ON.", link: `/customers/${c.id}` };
    },
  },
  {
    id: "referral",
    team: "marketing",
    title: "Happy customer (CSAT 5/5) refers a friend",
    brief: "§1 — satisfied customer refers a friend",
    automations: ["MP", "M1", "S1"],
    run: async (ctx) => {
      const c = await customerByName("Neha Joshi");
      const t = await createTicket(ctx, { customerId: c.id, channel: "App", category: "cloud_storage", subject: "How long are recordings stored?", description: "Quick question about cloud storage." });
      await resolveTicket(ctx, t.id, 10, "Explained Care cloud storage.", "Demo");
      const n = uniq();
      const r = await createEnquiry(ctx, { name: "Rohan Joshi", email: `rohan.joshi.${n}@example.com`, phone: `+91905${n}`, city: "Pune", segment: "B", propertyType: "Apartment", homeOwner: true, source: "Customer referral", enquiry: "customer_referral", productInterest: "smart_lock", budget: 40000, referredById: c.id });
      return { message: "Neha got a referral invitation after CSAT 5/5; her friend Rohan enquired through her link, was fast-tracked, and Neha was thanked.", link: `/customers/${r.customerId}` };
    },
  },
  {
    id: "new-branch",
    team: "sales",
    title: "Restaurant client opens a new branch",
    brief: "§9 — small business opening another branch",
    automations: ["V5", "S1"],
    run: async (ctx) => {
      const c = await customerByName("Farhan Qureshi");
      await newBranch(ctx, c.id, "Indiranagar, Bengaluru");
      return { message: "New-branch signal from the service visit became a ₹2.2 L sales opportunity for the existing account owner.", link: `/customers/${c.id}` };
    },
  },
  {
    id: "society-bulk",
    team: "sales",
    title: "Residential society: 120-flat bulk quote",
    brief: "§3 — society events · bulk quote, enterprise routing, AMC",
    automations: ["S1", "S2", "S4"],
    run: async (ctx) => {
      const c = await customerByName("Col. Anil Deshpande");
      let [d] = await db.select().from(schema.deals).where(eq(schema.deals.customerId, c.id));
      if (!d) {
        const r = await createEnquiry(ctx, { name: c.name, businessName: c.businessName ?? undefined, email: c.email, phone: c.phone, city: c.city, segment: c.segment, propertyType: c.propertyType, homeOwner: true, source: "Exhibition / society event", enquiry: "business_quote", productInterest: "camera", budget: 2000000 });
        [d] = await db.select().from(schema.deals).where(eq(schema.deals.customerId, r.customerId));
      }
      if (!d) return { message: "Legacy: the enquiry is waiting in a shared inbox — no opportunity yet.", link: `/customers/${c.id}` };
      if (ctx.mode === "legacy") return { message: "Legacy: assigned by rotation; the rep prices 120 flats by hand in a spreadsheet.", link: `/sales/deals/${d.id}` };
      const q = await societyBulkQuote(ctx, d.id, c.flats ?? 120, 18000, "Demo");
      return { message: `Routed to an enterprise rep. Bulk quote ${c.flats ?? 120} flats × ₹18,000 → ${q.discountPct}% volume discount, no approval needed; AMC added.`, link: `/sales/deals/${d.id}` };
    },
  },
  {
    id: "pooja-onboarding",
    team: "service",
    title: "Pooja's installation is completed → onboarding journey (fast-forward 7 days)",
    brief: "§5 — onboarding: day 3 app check, day 7 devices check, day 30 survey",
    automations: ["V3", "V5"],
    run: async (ctx) => {
      const c = await customerByName("Pooja Nair");
      const appts = await db.select().from(schema.appointments).where(and(eq(schema.appointments.customerId, c.id), eq(schema.appointments.type, "installation"))).orderBy(desc(schema.appointments.scheduledAt));
      const a = appts.find((x) => x.status === "scheduled") ?? appts[0];
      if (!a) return { message: "Pooja has no installation booked — reset demo data first.", link: `/customers/${c.id}` };
      await completeAppointment(ctx, a.id, "Demo");
      await fastForward(3);
      await fastForward(4);
      return { message: ctx.mode === "legacy" ? "Legacy: installation closed; a week later nobody has checked whether Pooja uses the system." : "Installed → day 3: app not set up, setup video sent → day 7: devices not in use, onboarding call queued for approval. Day 30 survey is scheduled.", link: `/customers/${c.id}` };
    },
  },
  {
    id: "vivek-winback",
    team: "service",
    title: "Vivek's Care expired 20 days ago — win-back blocked by the health gate",
    brief: "§5 — win-back only for healthy customers",
    automations: ["V5"],
    run: async (ctx) => {
      const c = await customerByName("Vivek Bansal");
      await lifecycleDaily(ctx);
      await flushBatch();
      const run = (await db.select().from(schema.automationRuns).where(and(eq(schema.automationRuns.customerId, c.id), eq(schema.automationRuns.automationKey, "V5"))).orderBy(desc(schema.automationRuns.id))).find((r) => r.triggerEvent.includes("win-back"));
      if (ctx.mode === "legacy") return { message: "Legacy: no win-back process — a generic 'renew and save 10%' email goes to everyone, unhappy or not.", link: `/customers/${c.id}` };
      const [now] = await db.select().from(schema.customers).where(eq(schema.customers.id, c.id));
      if (now.serviceHold) return { message: "Win-back NOT sent to Vivek — he is on a service hold (open complaint). Win-back never runs during a hold.", link: `/customers/${c.id}` };
      const failed = run?.outcome === "suppressed" ? run.conditions.filter((x) => !x.passed).map((x) => x.label) : [];
      return { message: failed.length ? `Win-back NOT sent to Vivek — health gate failed: ${failed.join(" · ")}. Fix the service experience first.` : "Win-back checked for Vivek — see the automation log for the decision.", link: `/customers/${c.id}` };
    },
  },
  {
    id: "low-battery",
    team: "service",
    title: "Smart-lock battery at 15% (Meera, Care customer)",
    brief: "§5 — proactive care, not a fault ticket",
    automations: ["V1", "V3"],
    run: async (ctx) => {
      const c = await customerByName("Meera Iyer");
      const [d] = await db.select().from(schema.devices).where(and(eq(schema.devices.customerId, c.id), eq(schema.devices.type, "Smart lock")));
      const a = await lowBattery(ctx, d.id);
      return { message: a ? "Battery replacement visit booked under Care, and Meera told before the lock fails — no fault ticket." : "Legacy: nobody watches battery telemetry — the lock dies and Meera calls in.", link: `/customers/${c.id}` };
    },
  },
  {
    id: "survey-detractor",
    team: "service",
    title: "Customer answers the survey with CSAT 2/5 / NPS 3 (detractor)",
    brief: "§5 — satisfaction loop",
    automations: ["V4", "V5", "MP"],
    run: async (ctx) => {
      const c = await customerByName("Amit Shah");
      const route = await answerSurvey(ctx, { customerId: c.id, csat: 2, nps: 3 }, "Demo");
      return { message: ctx.mode === "legacy" ? "Legacy: the score lands in a spreadsheet — no callback." : `Routed as ${route}: callback task for the team lead, churn re-scored.`, link: `/customers/${c.id}` };
    },
  },
  {
    id: "daily",
    team: "cross",
    title: "Run today's automations (churn, renewals, offers, follow-ups)",
    brief: "§9 retention & development · §6 follow-up",
    automations: ["S3", "S4", "M2", "V5", "V3"],
    run: async (ctx) => {
      const r = await runDaily(ctx);
      return { message: `Daily run complete: ${r.reminders} sales reminders, ${r.dormant} dormant leads re-engaged, ${r.atRisk} customers at high churn risk, ${r.offers} health-checked offers.`, link: "/automations/log" };
    },
  },
  {
    id: "ff-2h",
    team: "cross",
    title: "Fast-forward 2 hours",
    brief: "SLA escalation matrix · speed-to-lead",
    automations: ["V4", "S1"],
    run: async () => {
      const r = await fastForwardHours(2);
      return { message: `Clock moved 2 hours ahead. ${r.escalated} ticket(s) moved up the escalation matrix.`, link: "/service" };
    },
  },
  {
    id: "ff-3",
    team: "cross",
    title: "Fast-forward 3 days",
    brief: "Quote follow-ups, reminders",
    automations: ["S3", "S4", "V3"],
    run: async () => {
      const r = await fastForward(3);
      return { message: `Clock moved 3 days ahead. ${r.reminders} follow-ups sent, ${r.atRisk} churn risks, ${r.offers} offers.`, link: "/automations/log" };
    },
  },
  {
    id: "ff-7",
    team: "cross",
    title: "Fast-forward 7 days",
    brief: "Stalled deals, renewals, warranty → Care",
    automations: ["S3", "S4", "M2", "V5"],
    run: async () => {
      const r = await fastForward(7);
      return { message: `Clock moved 7 days ahead. ${r.reminders} follow-ups, ${r.dormant} re-engaged, ${r.atRisk} churn risks, ${r.offers} offers.`, link: "/automations/log" };
    },
  },
];

export async function runScenario(id: string): Promise<ScenarioResult> {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) throw new Error("Unknown scenario");
  const ctx = await getCtx();
  return withBatch(() => s.run(ctx));
}
