/**
 * The fixed workload used by "Compare before vs after". It is run once in legacy mode and once in
 * One HomeSphere mode on freshly reset data, so every difference in the metrics comes from the mode.
 *
 * Human behaviour is simulated with the same capacity in both modes (labelled as an assumption on
 * the Metrics page): reps make 8 first calls per working session, agents handle 2 tickets per hour.
 * One HomeSphere only changes the ORDER of work (SLA / priority order) and what the automations do.
 */
import { db, schema } from "@/db";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { Ctx, flushBatch, getCtx } from "./core";
import {
  appointmentMissed,
  changeStage,
  chatTurn,
  createEnquiry,
  createTicket,
  decideApproval,
  decideNba,
  deviceOffline,
  fastForward,
  fastForwardHours,
  logContact,
  rejectLead,
  resolveTicket,
  runCampaign,
  sendQuote,
  type EnquiryInput,
} from "./engine";

type Prospect = Omit<EnquiryInput, "email" | "phone"> & { slug: string };

const PROSPECTS: Prospect[] = [
  { slug: "arjun-k", name: "Arjun Kulkarni", city: "Pune", segment: "C", propertyType: "Villa", homeOwner: true, source: "Architect / interior designer", enquiry: "partner_referral", productInterest: "smart_lock", budget: 220000, partnerName: "Studio Verve" },
  { slug: "nisha-r", name: "Nisha Rao", city: "Bengaluru", segment: "B", propertyType: "Apartment", homeOwner: true, source: "Website", enquiry: "quote", productInterest: "camera", budget: 45000 },
  { slug: "dr-mehta", name: "Dr. Kavita Mehta", businessName: "Mehta Dental Clinic", city: "Mumbai", segment: "D", propertyType: "Clinic", homeOwner: false, source: "Business prospect list", enquiry: "business_quote", productInterest: "business_security", budget: 260000 },
  { slug: "rohit-s", name: "Rohit Saxena", city: "Delhi NCR", segment: "A", propertyType: "Apartment", homeOwner: false, source: "Instagram / Facebook", enquiry: "ad_click", productInterest: "camera", budget: null },
  { slug: "ananya-b", name: "Ananya Bose", city: "Kolkata", segment: "A", propertyType: "Apartment", homeOwner: false, source: "Website", enquiry: "guide_download", productInterest: "doorbell", budget: null },
  { slug: "spice-hub", name: "Imran Sheikh", businessName: "Spice Hub Restaurant", city: "Bengaluru", segment: "D", propertyType: "Restaurant", homeOwner: false, source: "Business prospect list", enquiry: "business_quote", productInterest: "business_security", budget: 300000 },
  { slug: "meena-j", name: "Meena Jain", city: "Hyderabad", segment: "C", propertyType: "Villa", homeOwner: true, source: "Exhibition / society event", enquiry: "consultation", productInterest: "hub", budget: 180000 },
  { slug: "vikram-p", name: "Vikram Pillai", city: "Chennai", segment: "B", propertyType: "Apartment", homeOwner: true, source: "Google search ad", enquiry: "quote", productInterest: "smart_lock", budget: 38000 },
  { slug: "sara-k", name: "Sara Khan", city: "Mumbai", segment: "A", propertyType: "Apartment", homeOwner: false, source: "Online marketplace", enquiry: "marketplace", productInterest: "camera", budget: null },
  { slug: "quickmart", name: "Rajiv Bansal", businessName: "QuickMart Express", city: "Delhi NCR", segment: "D", propertyType: "Retail store", homeOwner: false, source: "Inbound phone", enquiry: "business_quote", productInterest: "business_security", budget: 240000 },
  { slug: "pooja-m", name: "Pooja Malhotra", city: "Delhi NCR", segment: "B", propertyType: "Independent house", homeOwner: true, source: "Customer referral", enquiry: "quote", productInterest: "camera", budget: 52000 },
  { slug: "kiran-d", name: "Kiran Das", city: "Kolkata", segment: "A", propertyType: "Apartment", homeOwner: false, source: "Instagram / Facebook", enquiry: "ad_click", productInterest: "doorbell", budget: null },
  { slug: "harsh-v", name: "Harsh Verma", city: "Pune", segment: "C", propertyType: "Villa", homeOwner: true, source: "Website", enquiry: "consultation", productInterest: "lighting", budget: 160000 },
  { slug: "techpark", name: "Lata Menon", businessName: "TechPark Co-working", city: "Bengaluru", segment: "D", propertyType: "Office", homeOwner: false, source: "Business prospect list", enquiry: "business_quote", productInterest: "business_security", budget: 280000 },
  { slug: "deepa-n", name: "Deepa Nair", city: "Chennai", segment: "B", propertyType: "Apartment", homeOwner: true, source: "Comparison website", enquiry: "website_form", productInterest: "camera", budget: 40000 },
  { slug: "amar-g", name: "Amar Gupta", city: "Hyderabad", segment: "A", propertyType: "Apartment", homeOwner: false, source: "Website", enquiry: "guide_download", productInterest: "camera", budget: null },
];

/** People who send the same enquiry again within hours (form re-submitted, then a call). */
const REPEATS = ["nisha-r", "vikram-p", "deepa-n"];
/** Existing customers who enquire again (One HomeSphere recognises them). */
const RETURNING = ["Rakesh Agarwal", "Meera Iyer", "Amit Shah"];
const JUNK = new Set(["ad_click", "guide_download", "marketplace"]);

const contact = (p: Prospect, i: number): EnquiryInput => ({ ...p, email: `${p.slug}.cmp@example.com`, phone: `+9190000${String(10000 + i)}` });

async function myDeals() {
  return db.select().from(schema.deals).where(and(isNull(schema.deals.firstContactAt)));
}

/** Reps make `capacity` first calls; One HomeSphere works in SLA order, legacy in arrival order. */
async function repSession(ctx: Ctx, capacity: number) {
  const open = (await myDeals()).filter((d) => d.mode === ctx.mode && d.stage !== "won" && d.stage !== "lost");
  const order = ctx.mode === "onesphere" ? open.sort((a, b) => (a.firstContactDueAt?.getTime() ?? Infinity) - (b.firstContactDueAt?.getTime() ?? Infinity)) : open.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const leadIds = order.map((d) => d.leadId).filter(Boolean) as number[];
  const leads = leadIds.length ? await db.select().from(schema.leads).where(inArray(schema.leads.id, leadIds)) : [];
  for (const d of order.slice(0, capacity)) {
    await logContact(ctx, d.id, "First call (simulated rep)", "Simulated rep");
    const lead = leads.find((l) => l.id === d.leadId);
    if (lead && JUNK.has(lead.enquiry)) {
      await rejectLead(ctx, lead.id, "Not a buyer — browsing only", "Simulated rep");
      await changeStage(ctx, d.id, "lost", "Simulated rep", "No response");
    } else if (d.stage === "contact") {
      await changeStage(ctx, d.id, "needs", "Simulated rep");
    }
  }
}

/** Agents handle `capacity` tickets an hour; One HomeSphere works by priority score, legacy by arrival. */
async function agentHour(ctx: Ctx, capacity: number) {
  const open = (await db.select().from(schema.tickets).where(inArray(schema.tickets.status, ["open", "in_progress", "escalated"]))).filter((t) => t.mode === ctx.mode && !t.isComplaint);
  const order = ctx.mode === "onesphere" ? open.sort((a, b) => b.priorityScore - a.priorityScore || a.createdAt.getTime() - b.createdAt.getTime()) : open.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  for (const t of order.slice(0, capacity)) {
    if (!t.firstResponseAt) await db.update(schema.tickets).set({ firstResponseAt: ctx.now }).where(eq(schema.tickets.id, t.id));
    await resolveTicket(ctx, t.id, null, "Fixed (simulated agent)", "Simulated agent");
  }
}

export async function runComparisonPass() {
  let ctx = await getCtx();
  const base = await db.select().from(schema.customers).where(eq(schema.customers.status, "customer")).orderBy(asc(schema.customers.id));
  const byName = (n: string) => base.find((c) => c.name === n)!;

  // ── Day 0, morning: enquiries arrive
  for (const [i, p] of PROSPECTS.entries()) await createEnquiry(ctx, contact(p, i));
  for (const slug of REPEATS) {
    const i = PROSPECTS.findIndex((p) => p.slug === slug);
    await createEnquiry(ctx, { ...contact(PROSPECTS[i], i), source: "Inbound phone", enquiry: "phone_call" });
  }
  for (const n of RETURNING) {
    const c = byName(n);
    if (c) await createEnquiry(ctx, { name: c.name, email: c.email, phone: c.phone, city: c.city, segment: c.segment, propertyType: c.propertyType, homeOwner: c.homeOwner, businessName: c.businessName, source: "Website", enquiry: "quote", productInterest: c.products.includes("smart_lock") ? "hub" : "smart_lock", budget: null });
  }
  // Human steps the automations ask for: the marketer reviews borderline leads, the manager confirms big allocations.
  await flushBatch();
  const pending = await db.select().from(schema.approvals).where(and(eq(schema.approvals.status, "pending"), inArray(schema.approvals.kind, ["lead_borderline", "allocation"])));
  for (const a of pending) await decideApproval(ctx, a.id, true, "Confirmed", "Simulated manager");

  // ── Service demand on existing customers
  const devices = await db.select().from(schema.devices).where(eq(schema.devices.status, "online"));
  const withDevices = base.filter((c) => devices.some((d) => d.customerId === c.id) && c.segment !== "D" && !c.serviceHold).slice(0, 14);
  const farhan = byName("Farhan Qureshi");
  const vivek = byName("Vivek Bansal");
  const demand: { c: (typeof base)[number]; category: string; channel: string; subject: string; description: string }[] = [
    { c: withDevices[0], category: "password", channel: "App", subject: "Forgot my password", description: "Can't log in to the app." },
    { c: withDevices[1], category: "camera_offline", channel: "Phone", subject: "Garden camera offline", description: "Camera shows offline since yesterday." },
    { c: withDevices[2], category: "billing", channel: "Email", subject: "Invoice copy", description: "Please send last invoice." },
    { c: withDevices[3], category: "wifi", channel: "App", subject: "Doorbell not connecting", description: "Doorbell lost Wi-Fi after router change." },
    { c: farhan, category: "all_cameras_offline", channel: "Phone", subject: "All restaurant cameras down", description: "Every camera in the restaurant is offline during dinner service." },
    { c: withDevices[4], category: "lock_malfunction", channel: "Phone", subject: "Front door lock jammed", description: "Lock is not opening, we are locked out." },
    { c: withDevices[5], category: "cloud_storage", channel: "Email", subject: "Recordings missing", description: "Cannot see last week's recordings." },
    { c: withDevices[6], category: "camera_offline", channel: "WhatsApp", subject: "Camera offline again", description: "Second time this month, disappointed." },
    { c: withDevices[7], category: "password", channel: "App", subject: "Reset password", description: "OTP not received." },
    { c: withDevices[8], category: "lock_malfunction", channel: "Phone", subject: "Smart lock keypad dead", description: "Keypad unresponsive." },
    { c: vivek, category: "complaint", channel: "Email", subject: "Third time the doorbell has failed — fed up", description: "This is the third time. Unacceptable, I want a refund and will post a review." },
    { c: withDevices[9], category: "installation_status", channel: "App", subject: "When is my installation?", description: "Need the date." },
  ];
  for (const d of demand) if (d.c) await createTicket(ctx, { customerId: d.c.id, channel: d.channel, category: d.category, subject: d.subject, description: d.description });
  // Telemetry: three devices drop offline (One HomeSphere opens proactive tickets)
  for (const c of withDevices.slice(10, 13)) {
    const dev = devices.find((d) => d.customerId === c.id);
    if (dev) await deviceOffline(ctx, dev.id);
  }
  // Chat: the same eight conversations in both modes
  const chats = ["I forgot my password", "When is my installation?", "Question about my bill and subscription", "Camera not connecting to wifi", "Where are my cloud recordings?", "I want to talk to an agent", "My smart lock is not opening, locked out", "Worst service ever, fed up"];
  for (const [i, msg] of chats.entries()) {
    const c = withDevices[i % withDevices.length];
    if (c) await chatTurn(ctx, c.id, `cmp-${ctx.mode}-${i}`, msg);
  }
  // Field visits: three installation slots missed by the technician
  for (const c of withDevices.slice(11, 14)) {
    const [a] = await db.insert(schema.appointments).values({ customerId: c.id, type: "installation", technician: "Imran Khan", scheduledAt: new Date(ctx.now.getTime() - 3600_000), mode: ctx.mode, createdAt: ctx.now }).returning();
    await appointmentMissed(ctx, a.id);
  }
  // Marketing: the same campaign (Vivek's complaint is open — One HomeSphere holds his messages)
  await runCampaign(ctx, { name: "Smart-lock upgrade (comparison)", product: "smart_lock", segments: ["A", "B", "C"], message: "Upgrade to keyless entry with the HomeSphere smart lock — works with your cameras in one app.", channel: "email" }, false);

  // ── Hour by hour: agents work the queue, reps make first calls
  for (let h = 0; h < 8; h++) {
    await agentHour(ctx, 2);
    if (h === 1) await repSession(ctx, 8);
    await fastForwardHours(1);
    ctx = await getCtx();
  }
  // Next morning (~day 1): second calling session and quotes for qualified deals
  await fastForwardHours(12);
  ctx = await getCtx();
  await repSession(ctx, 8);
  await agentHour(ctx, 4);
  const quotable = (await db.select().from(schema.deals)).filter((d) => d.mode === ctx.mode && d.firstContactAt && d.stage !== "won" && d.stage !== "lost").slice(0, 6);
  for (const d of quotable) await sendQuote(ctx, d.id, "Simulated rep");
  // One HomeSphere: reps act on recommendations (half accepted, half overridden)
  if (ctx.mode === "onesphere") {
    const recs = (await db.select().from(schema.deals)).filter((d) => d.mode === "onesphere" && d.nextBestAction && d.nbaStatus === "suggested");
    for (const [i, d] of recs.slice(0, 6).entries()) await decideNba(ctx, d.id, i % 3 !== 2, i % 3 === 2 ? "Customer asked to wait" : "", "Simulated rep");
  }

  // ── Following days: calling continues; the daily run handles cadence, churn and renewals
  for (let day = 2; day <= 8; day++) {
    await fastForward(1);
    ctx = await getCtx();
    if (day <= 4) await repSession(ctx, 8);
  }
}
