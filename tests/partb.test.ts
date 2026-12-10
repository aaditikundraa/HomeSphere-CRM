import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { db, schema, pool } from "@/db";
import { resetAndSeed } from "@/lib/seed";
import { getCtx } from "@/lib/core";
import { evaluateAll, decideContact, type PolicyFacts, type ContactRequest } from "@/lib/engine/shared/contactPolicy";
import { matchRule, pickSurvivor, resolveConflict, maskMobile, normalizeMobile, mergeCustomers, undoMerge, resolveIdentity, linkIdentifier } from "@/lib/engine/shared/identity";
import { healthScore, passesHealthGate, csatTo5 } from "@/lib/engine/shared/health";
import { resolvePriority, levelFor } from "@/lib/engine/shared/priority";
import { accessTo, ticketView, activityView, holdText, money, MASK } from "@/lib/engine/shared/access";
import { runAll, timeline, fastForwardB, resumeRules } from "@/lib/partb/scenarios";
import { partBMetrics } from "@/lib/partb/metrics";

const now = new Date("2026-12-01T10:00:00Z");
const HOUR = 3600_000;
const DAY = 24 * HOUR;

/* ───────── pure rules ───────── */

describe("Identity match rules", () => {
  const p = (over: Partial<Parameters<typeof matchRule>[0]>) => ({ id: 1, hsId: null, createdAt: now, name: "A", city: "Delhi NCR", mobiles: [], emails: [], ...over });
  it("same verified mobile → automatic merge", () => {
    const m = { value: "+919800004412", verified: true };
    expect(matchRule(p({ mobiles: [m] }), p({ id: 2, mobiles: [m] })).rule).toBe("auto_mobile");
  });
  it("an unverified shared mobile does not auto-merge", () => {
    expect(matchRule(p({ mobiles: [{ value: "+919800004412", verified: true }] }), p({ id: 2, name: "B", mobiles: [{ value: "+919800004412", verified: false }] })).rule).toBe("none");
  });
  it("email-only match → review", () => {
    expect(matchRule(p({ emails: ["x@y.com"] }), p({ id: 2, emails: ["X@y.com"] })).rule).toBe("review_email");
  });
  it("name + city match → review", () => {
    expect(matchRule(p({ name: "Ritu Sharma" }), p({ id: 2, name: "ritu sharma" })).rule).toBe("review_name_city");
  });
  it("oldest HS-ID survives", () => {
    const [s] = pickSurvivor({ id: 9, createdAt: new Date(2026, 0, 1) }, { id: 3, createdAt: new Date(2026, 5, 1) });
    expect(s.id).toBe(9);
  });
  it("conflicts: system of record, then verified, then most recent", () => {
    const v = (value: string, sor: boolean, verified: boolean, d: number) => ({ value, systemOfRecord: sor, verified, updatedAt: new Date(d), source: value });
    expect(resolveConflict([v("new", false, false, 3), v("sor", true, false, 1)])?.value).toBe("sor");
    expect(resolveConflict([v("new", false, false, 3), v("ver", false, true, 1)])?.value).toBe("ver");
    expect(resolveConflict([v("old", false, false, 1), v("new", false, false, 3)])?.value).toBe("new");
  });
  it("mobiles normalise to E.164 and mask", () => {
    expect(normalizeMobile("98000 04412")).toBe("+919800004412");
    expect(maskMobile("+919800004412")).toBe("+91 98xxx 4412");
  });
});

describe("Contact policy — every branch", () => {
  const facts = (over: Partial<PolicyFacts> = {}): PolicyFacts => ({ consent: () => true, serviceHold: false, holdReason: null, ownerTeam: null, ownerUser: null, salesOwnsOpenOpportunity: false, recent: [], ...over });
  const req = (over: Partial<ContactRequest> = {}): ContactRequest => ({ customerId: 1, team: "marketing", channel: "email", purpose: "promotional", ...over });
  it("allows when everything is fine", () => expect(decideContact(req(), facts(), now).allow).toBe(true));
  it("missing consent denies promotional", () => expect(decideContact(req(), facts({ consent: () => undefined }), now).rule).toBe("consent"));
  it("missing consent does not block transactional", () => expect(decideContact(req({ purpose: "transactional" }), facts({ consent: () => undefined }), now).allow).toBe(true));
  it("withdrawn consent blocks transactional", () => expect(decideContact(req({ purpose: "transactional" }), facts({ consent: () => false }), now).rule).toBe("consent"));
  it("service hold blocks everything except service", () => {
    expect(decideContact(req(), facts({ serviceHold: true }), now).rule).toBe("hold");
    expect(decideContact(req({ team: "sales", purpose: "transactional" }), facts({ serviceHold: true }), now).rule).toBe("hold");
    expect(decideContact(req({ team: "service", purpose: "service", channel: "whatsapp" }), facts({ serviceHold: true }), now).allow).toBe(true);
  });
  it("single owner: Sales owns an open opportunity → Marketing nurture blocked", () => expect(decideContact(req(), facts({ salesOwnsOpenOpportunity: true, ownerTeam: "sales", ownerUser: "Arjun" }), now).rule).toBe("owner"));
  it("single owner: a second rep may not contact", () => {
    const d = decideContact(req({ team: "sales", purpose: "transactional", sender: "Priya" }), facts({ ownerTeam: "sales", ownerUser: "Arjun" }), now);
    expect(d.rule).toBe("owner");
    expect(decideContact(req({ team: "sales", purpose: "transactional", sender: "Arjun" }), facts({ ownerTeam: "sales", ownerUser: "Arjun" }), now).allow).toBe(true);
  });
  it("weekly cap of 2 promotional touches", () => {
    const recent = [1, 2].map((d) => ({ at: new Date(now.getTime() - d * DAY), purpose: "promotional" as const, dedupeKey: `k${d}`, team: "marketing" }));
    expect(decideContact(req(), facts({ recent }), now).rule).toBe("cap");
    expect(decideContact(req(), facts({ recent: recent.slice(0, 1) }), now).allow).toBe(true);
  });
  it("48-hour duplicate rule", () => {
    const recent = [{ at: new Date(now.getTime() - 20 * HOUR), purpose: "transactional" as const, dedupeKey: "same", team: "sales" }];
    expect(decideContact(req({ purpose: "transactional", dedupeKey: "same" }), facts({ recent }), now).rule).toBe("duplicate");
    const old = [{ ...recent[0], at: new Date(now.getTime() - 50 * HOUR) }];
    expect(decideContact(req({ purpose: "transactional", dedupeKey: "same" }), facts({ recent: old }), now).allow).toBe(true);
  });
  it("checks run in order and evaluateAll lists every failure", () => {
    const all = evaluateAll(req(), facts({ consent: () => undefined, serviceHold: true }), now);
    expect(all.map((d) => d.rule)).toEqual(["consent", "hold"]);
  });
});

describe("Health score & gate", () => {
  const ok = { openTickets: 0, serviceHold: false, lastCsat: 5, lastOfferAt: null, health: 80 };
  it("passes only when every condition holds", () => {
    expect(passesHealthGate(ok, now).passed).toBe(true);
    expect(passesHealthGate({ ...ok, openTickets: 1 }, now).passed).toBe(false);
    expect(passesHealthGate({ ...ok, serviceHold: true }, now).passed).toBe(false);
    expect(passesHealthGate({ ...ok, lastCsat: 3 }, now).passed).toBe(false);
    expect(passesHealthGate({ ...ok, lastOfferAt: new Date(now.getTime() - 5 * DAY) }, now).passed).toBe(false);
    expect(passesHealthGate({ ...ok, health: 59 }, now).passed).toBe(false);
    expect(passesHealthGate({ ...ok, healthStale: true }, now).passed).toBe(false);
  });
  it("CSAT is standardised to 5 points", () => {
    expect(csatTo5(8, 10)).toBe(4);
    expect(csatTo5(4)).toBe(4);
  });
  it("telemetry silent > 7 days marks the score stale", () => {
    const h = healthScore({ appUsageChange: 0, deviceUsageChange: 0, complaints30: 0, lastCsat: 5, careStatus: "active", careRenewalDate: null, offerNonResponses: 0, negativeSentimentRecent: false, devicesRemoved: 0, telemetryLastSeenAt: new Date(now.getTime() - 8 * DAY) }, now);
    expect(h.stale).toBe(true);
    expect(h.score).toBe(100);
  });
});

describe("Priority resolver", () => {
  it("Safety → Service recovery → Retention → Sales → Marketing", () => {
    const r = resolvePriority([
      { key: "M3", level: levelFor("M3"), action: "campaign" },
      { key: "S5", level: levelFor("S5"), action: "cross-sell" },
      { key: "V1", level: levelFor("V1", { securityCritical: true }), action: "P1" },
      { key: "V5", level: levelFor("V5"), action: "renewal" },
    ]);
    expect(r.winner.key).toBe("V1");
    expect(r.winner.level).toBe("safety");
    expect(r.reason).toMatch(/outranks/);
    expect(resolvePriority([{ key: "M2", level: "marketing", action: "a" }, { key: "S3", level: "sales", action: "b" }]).winner.key).toBe("S3");
  });
});

describe("Role-based masking", () => {
  const t = { subject: "Lock jammed", description: "Customer furious, gave case notes" };
  it("Marketing sees no case notes or subject; Sales sees subject but not notes; Service sees all", () => {
    expect(ticketView(t, "marketing")).toEqual({ subject: "Service interaction", description: MASK });
    expect(ticketView(t, "sales")).toEqual({ subject: "Lock jammed", description: MASK });
    expect(ticketView(t, "service")).toEqual(t);
    expect(ticketView(t, "manager")).toEqual(t);
  });
  it("service activity detail is masked outside Service", () => {
    const a = { team: "service", title: "Ticket note", detail: "private" };
    expect(activityView(a, "marketing").detail).toBe("");
    expect(activityView(a, "sales").detail).toBe(MASK);
    expect(activityView({ ...a, team: "sales" }, "marketing").detail).toBe("private");
  });
  it("spend is masked for Marketing; hold reason category for Sales", () => {
    expect(money("marketing", 250000, String)).toBe(MASK);
    expect(money("sales", 250000, String)).toBe("250000");
    expect(holdText("marketing", true, "P1 smart lock")).toBe("Service hold ON");
    expect(holdText("sales", true, "P1 smart lock")).toBe("Service hold ON — Security incident");
  });
  it("data-group access table matches the brief", () => {
    expect(accessTo("marketing", "service")).toBe("hidden");
    expect(accessTo("service", "service")).toBe("full");
  });
});

/* ───────── against the database ───────── */

describe("Part 2 against the database", () => {
  beforeAll(async () => {
    await resetAndSeed({ includeUsers: true });
  });
  afterAll(async () => {
    await pool.end();
  });

  const cust = async (name: string, phone: string, email: string, createdAt: Date) =>
    (await db.insert(schema.customers).values({ name, phone, email, city: "Pune", segment: "A", propertyType: "apartment", createdAt }).returning())[0];

  it("same verified mobile merges automatically; undo restores both", async () => {
    const ctx = { ...(await getCtx()), mode: "onesphere" as const, partB: true };
    const a = await cust("Test One", "+919811100001", "one@example.com", new Date(Date.now() - 30 * DAY));
    const b = await cust("Test One B", "+919811100001", "two@example.com", new Date());
    await linkIdentifier(ctx, a.id, "mobile", "+919811100001", { verified: true, source: "test" });
    await linkIdentifier(ctx, b.id, "mobile", "+919811100001", { verified: true, source: "test" });
    const r = await resolveIdentity(ctx, b.id, "test");
    expect(r.merged).toHaveLength(1);
    expect(r.merged[0].survivorId).toBe(a.id);
    const [absorbed] = await db.select().from(schema.customers).where(eq(schema.customers.id, b.id));
    expect(absorbed.mergedIntoId).toBe(a.id);
    await undoMerge(ctx, r.merged[0].logId, "test");
    const [back] = await db.select().from(schema.customers).where(eq(schema.customers.id, b.id));
    expect(back.mergedIntoId).toBeNull();
  });

  it("email-only match goes to the merge-review queue", async () => {
    const ctx = { ...(await getCtx()), mode: "onesphere" as const, partB: true };
    const a = await cust("Email Twin", "", "twin@example.com", new Date(Date.now() - 10 * DAY));
    const b = await cust("Email Twin 2", "", "twin@example.com", new Date());
    await linkIdentifier(ctx, a.id, "email", "twin@example.com", { source: "test" });
    await linkIdentifier(ctx, b.id, "email", "twin@example.com", { source: "test" });
    const r = await resolveIdentity(ctx, b.id, "test");
    expect(r.merged).toHaveLength(0);
    expect(r.queued.length).toBeGreaterThan(0);
    void mergeCustomers;
  });

  it("Scenario A: 85 · Hot 2 h · Arjun 84 vs Priya 61 · L-2318 merged · promos blocked", async () => {
    await runAll("A");
    const rows = await timeline("A");
    expect(rows).toHaveLength(11);
    const lead = (await db.select().from(schema.leads).where(eq(schema.leads.ref, "L-2318")))[0];
    expect(lead.stage).toBe("merged");
    const people = await db.select().from(schema.customers).where(like(schema.customers.partbKey, "scenario-a%"));
    const survivor = people.find((p) => !p.mergedIntoId)!;
    const [live] = await db.select().from(schema.leads).where(and(eq(schema.leads.customerId, survivor.id), eq(schema.leads.stage, "mql")));
    expect(live?.fitScore).toBe(40);
    expect(live?.intentScore).toBe(45);
    expect(live?.score).toBe(85);
    const [h] = await db.select().from(schema.handoffs).where(eq(schema.handoffs.customerId, survivor.id));
    expect(h.priorityTier).toBe("Hot");
    expect(h.slaHours).toBe(2);
    const scores = Object.fromEntries(h.matchScores.map((m) => [m.name.split(" ")[0], m.score]));
    expect(scores.Arjun).toBe(84);
    expect(scores.Priya).toBe(61);
    expect(survivor.ownerTeam).toBe("sales");
    expect(survivor.ownerUser).toMatch(/Arjun/);
    const ids = await db.select().from(schema.identities).where(and(eq(schema.identities.customerId, survivor.id), eq(schema.identities.kind, "email")));
    expect(ids.length).toBeGreaterThanOrEqual(2);
    const blocked = rows.flatMap((r) => r.blocked);
    expect(blocked.length).toBeGreaterThanOrEqual(4);
    const reasons = blocked.map((b) => b.reason).join(" | ");
    expect(reasons).toMatch(/consent/i);
    expect(reasons).toMatch(/second rep/i);
    expect(reasons).toMatch(/Duplicate/);
    expect(reasons).toMatch(/nurture/i);
  });

  it("Scenario B: health 22 · P1 · hold blocks campaign, cross-sell and renewal", async () => {
    await runAll("B");
    const rows = await timeline("B");
    expect(rows).toHaveLength(8);
    const [c] = await db.select().from(schema.customers).where(eq(schema.customers.partbKey, "scenario-b"));
    const [first] = await db.select().from(schema.healthScores).where(eq(schema.healthScores.customerId, c.id)).orderBy(schema.healthScores.id).limit(1);
    expect(first.score).toBe(22);
    expect(c.serviceHold).toBe(true);
    const tix = await db.select().from(schema.tickets).where(eq(schema.tickets.customerId, c.id));
    const lock = tix.find((t) => t.category === "lock_malfunction")!;
    expect(lock.priority).toBe("P1");
    const [deal] = await db.select().from(schema.deals).where(eq(schema.deals.customerId, c.id));
    expect(deal.holdStatus).toMatch(/on hold/i);
    const reasons = rows.flatMap((r) => r.blocked).map((b) => `${b.text} ${b.reason}`).join(" | ");
    expect(reasons).toMatch(/Service hold/);
    const resume = await resumeRules();
    expect(resume.find((r) => r.item.startsWith("Smart"))?.status).toBe("blocked");
    expect(resume.find((r) => r.item.startsWith("Cross"))?.status).toBe("blocked");

    // Step 2: hold ON, the deck's decision text, health 22 and the real ticket id.
    expect(rows[1].title).toBe("V4 escalation · service hold ON");
    expect(rows[1].decision).toBe("Service hold ON + senior service manager alerted");
    expect(rows[1].analytics).toMatch(/health 22\/100/);
    expect(rows[1].analytics + rows[1].crmUpdates.join(" ")).not.toMatch(/undefined|null\/100/);
    // One ticket number in every step.
    const ids = new Set(rows.flatMap((r) => [r.title, r.event, r.analytics, r.decision, ...r.crmUpdates, ...r.sent.map((m) => m.text), ...r.blocked.map((m) => m.text)]).join(" ").match(/#\d+/g));
    expect([...ids]).toEqual([`#${lock.id}`]);
    // Step 3: campaign and renewal reminder both blocked for the hold (hold is checked before single owner).
    const step3 = rows[2].blocked;
    const campaign = step3.find((m) => /smart lighting/i.test(m.text))!;
    const renewal = step3.find((m) => /renews/i.test(m.text))!;
    expect(campaign.reason).toMatch(/^Service hold/);
    expect(renewal.reason).toMatch(/^Service hold/);
    expect(rows[2].sent).toHaveLength(0);
    const comms = await db.select().from(schema.communications).where(eq(schema.communications.customerId, c.id));
    expect(comms.some((m) => m.status === "blocked" && /renews/i.test(m.body) && /^Service hold/.test(m.statusNote ?? ""))).toBe(true);
    expect(comms.some((m) => m.status !== "blocked" && m.status !== "suppressed" && /renews/i.test(m.body))).toBe(false);
    // Care cover extended 30 days during the hold.
    const care = await db.select().from(schema.activities).where(and(eq(schema.activities.customerId, c.id), eq(schema.activities.type, "care_extended")));
    expect(care).toHaveLength(1);
    // Step 5: the engineer answered inside the 15-minute SLA.
    const [lockNow] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, lock.id));
    expect(lockNow.firstResponseAt!.getTime() - lockNow.createdAt.getTime()).toBeLessThanOrEqual(15 * 60_000);
  });

  it("Part 2 V4 rule holds even when the AI calls the sentiment only 'negative'", async () => {
    const { createTicket } = await import("@/lib/engine/service");
    await runAll("B");
    const [c] = await db.select().from(schema.customers).where(eq(schema.customers.partbKey, "scenario-b"));
    await db.update(schema.customers).set({ serviceHold: false, serviceHoldReason: null }).where(eq(schema.customers.id, c.id));
    const ctx = { ...(await getCtx()), mode: "onesphere" as const, partB: true };
    await createTicket(ctx, { customerId: c.id, channel: "whatsapp", category: "lock_malfunction", subject: "Lock again", description: "Lock stopped again.", sentiment: "negative" });
    const [after] = await db.select().from(schema.customers).where(eq(schema.customers.id, c.id));
    expect(after.serviceHold).toBe(true);
  });

  it("a double-click cannot run a step twice", async () => {
    const { resetScenario, nextStep } = await import("@/lib/partb/scenarios");
    await resetScenario("A");
    const res = await Promise.allSettled([nextStep("A"), nextStep("A"), nextStep("A")]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rows = await timeline("A");
    expect(rows.map((r) => r.step)).toEqual([1]);
    await runAll("A");
    const all = await db.select().from(schema.partbSteps).where(eq(schema.partbSteps.scenario, "A"));
    expect(all.map((r) => r.step).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    const titles = all.sort((a, b) => a.step - b.step).map((r) => r.title);
    expect(titles.filter((t) => /M1 re-score/.test(t))).toHaveLength(1);
    expect(titles[8]).toMatch(/S2/);
    expect(titles[9]).toMatch(/Arjun/);
    expect(titles[10]).toMatch(/Blocked/);
  });

  it("Scenario B fast-forward: CSAT 2 stays blocked, CSAT 4 and 5 resume offer and cross-sell", async () => {
    await runAll("B");
    const low = await fastForwardB(2, "test");
    expect(low.rows[0].status).toBe("blocked");
    await runAll("B");
    const high = await fastForwardB(5, "test");
    expect(high.health).toBeGreaterThanOrEqual(60);
    expect(high.rows[0].status).toBe("resumes");
    expect(high.rows[1].status).toBe("resumes");
    expect(high.rows[3].status).toBe("resumes");
    await runAll("B");
    const four = await fastForwardB(4, "test");
    expect(four.health).toBeGreaterThanOrEqual(60);
    expect(four.rows[0].status).toBe("resumes");
    expect(four.rows[1].status).toBe("resumes");
  });

  it("Part 2 metrics reflect the scenarios", async () => {
    const m = await partBMetrics();
    expect(m.merged).toBeGreaterThan(0);
    expect(m.dupRateAfter).toBeLessThan(m.dupRateBefore);
    expect(m.blockedTotal).toBeGreaterThan(0);
    expect(m.blocked.find((b) => b.key === "hold")!.n).toBeGreaterThan(0);
    expect(m.gate.scored).toBeGreaterThan(0);
    expect(m.gate.pass).toBeGreaterThan(0);
  });

  it("P1 response metric counts only answered P1 tickets; Scenario B's P1 is inside 15 minutes", async () => {
    await pool.query("delete from tickets where priority = 'P1'");
    await runAll("B");
    const m = await partBMetrics();
    expect(m.holdResponse.n).toBe(1);
    expect(m.holdResponse.withinSla).toBe(1);
    expect(m.holdResponse.avgMin).toBeLessThanOrEqual(15);
  });

  it("Compare before vs after keeps the slide 2 numbers", async () => {
    const { runComparison } = await import("@/lib/metrics");
    const r = await runComparison();
    const pct = (a: number, b: number) => Math.round((a / b) * 100);
    expect(pct(r.legacy.sentToSales, r.legacy.leads)).toBe(100);
    expect(pct(r.onesphere.sentToSales, r.onesphere.leads)).toBe(64);
    expect(pct(r.legacy.bigDealsEnterprise, r.legacy.bigDeals)).toBe(20);
    expect(pct(r.onesphere.bigDealsEnterprise, r.onesphere.bigDeals)).toBe(100);
    expect(Math.round(r.legacy.completeness * 100)).toBe(89);
    expect(Math.round(r.onesphere.completeness * 100)).toBe(100);
  });
});
