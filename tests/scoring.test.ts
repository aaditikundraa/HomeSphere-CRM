import { describe, expect, it } from "vitest";
import {
  allocateRep,
  churnScore,
  growthOpportunity,
  healthGate,
  nextBestAction,
  scoreLead,
  ticketPriority,
  STAGES,
  contactGuardDecision,
  escalationTarget,
  firstContactStatus,
  recommendBundle,
  surveyRoute,
  winbackRoute,
} from "@/lib/engine/scoring";

const now = new Date("2026-12-03T06:00:00Z");
const ist = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 3, h, m) - 5.5 * 3600_000);

describe("M1 lead scoring", () => {
  it("separates a guide download from a ₹2 lakh consultation", () => {
    const guide = scoreLead({ segment: "A", budget: null, homeOwner: false, propertyType: "Apartment", city: "Delhi NCR", enquiry: "guide_download", source: "Instagram / Facebook" }, []);
    const consult = scoreLead({ segment: "C", budget: 200000, homeOwner: true, propertyType: "Independent villa", city: "Delhi NCR", enquiry: "consultation", source: "Website" }, []);
    expect(guide.band).toBe("nurture");
    expect(consult.band).toBe("mql");
    expect(consult.total).toBeGreaterThan(guide.total + 30);
  });
  it("gives trusted sources a bonus", () => {
    const s = scoreLead({ segment: "B", budget: 40000, homeOwner: true, propertyType: "Apartment", city: "Pune", enquiry: "customer_referral", source: "Customer referral" }, []);
    expect(s.bonus).toBe(20);
    expect(s.band).toBe("mql");
  });
});

describe("V1 ticket priority — the brief's four cases", () => {
  const case1 = ticketPriority({ category: "password", segment: "A", lifetimeValue: 9500, deviceCount: 1, createdAt: ist(11), complaints30: 0, sentiment: "neutral" });
  const case2 = ticketPriority({ category: "camera_offline", segment: "D", lifetimeValue: 185000, deviceCount: 8, createdAt: ist(15), complaints30: 0, sentiment: "neutral" });
  const case3 = ticketPriority({ category: "lock_malfunction", segment: "C", lifetimeValue: 240000, deviceCount: 5, createdAt: ist(22, 30), complaints30: 0, sentiment: "negative" });
  const case4 = ticketPriority({ category: "complaint", segment: "B", lifetimeValue: 48000, deviceCount: 0, createdAt: ist(10), complaints30: 2, sentiment: "very_negative" });
  it("assigns sensible priorities", () => {
    expect(case1.priority).toBe("P4");
    expect(case2.priority).toBe("P2");
    expect(case3.priority).toBe("P1");
    expect(case4.priority).toBe("P1");
    expect(case3.queue).toBe("Emergency field team");
    expect(case4.queue).toBe("Complaints desk");
    expect(case2.queue).toBe("Business desk");
  });
  it("orders the queue by urgency, not arrival", () => {
    const order = [case1, case2, case3, case4].sort((a, b) => b.score - a.score);
    expect(order[0]).toBe(case3);
    expect(order[3]).toBe(case1);
  });
});

describe("S1 allocation", () => {
  const reps = [
    { id: 1, name: "Next-available field", role: "field" as const, city: "Bengaluru", expertise: ["camera"], conversionRate: 0.2, capacity: 60, maxDealValue: 150000, openLoad: 5 },
    { id: 2, name: "Enterprise expert", role: "enterprise" as const, city: "Bengaluru", expertise: ["business_security"], conversionRate: 0.38, capacity: 40, maxDealValue: 600000, openLoad: 10 },
    { id: 3, name: "Enterprise busy", role: "enterprise" as const, city: "Bengaluru", expertise: [], conversionRate: 0.3, capacity: 40, maxDealValue: 600000, openLoad: 39 },
  ];
  it("routes a ₹3 L business deal to the suitable enterprise rep", () => {
    const r = allocateRep({ segment: "D", value: 300000, city: "Bengaluru", interest: "business_security" }, reps)!;
    expect(r.rep.id).toBe(2);
    expect(r.role).toBe("enterprise");
  });
  it("sends the ₹3 L restaurant deal to the enterprise rep with restaurant experience", () => {
    const withIndustries = [
      ...reps.map((r) => ({ ...r, industries: r.id === 2 ? ["office", "warehouse"] : [] })),
      { id: 4, name: "Enterprise restaurants", role: "enterprise" as const, city: "Bengaluru", expertise: ["business_security"], industries: ["restaurant", "retail"], conversionRate: 0.34, capacity: 40, maxDealValue: 600000, openLoad: 12 },
    ];
    const r = allocateRep({ segment: "D", value: 300000, city: "Bengaluru", interest: "business_security", propertyType: "Restaurant" }, withIndustries)!;
    expect(r.rep.id).toBe(4);
    expect(r.ranking[0].parts.join(" ")).toContain("Industry experience match: restaurant (+20)");
    expect(r.ranking[0].score).toBeLessThanOrEqual(100);
  });
  it("routes residential societies to enterprise reps", () => {
    const r = allocateRep({ segment: "B", value: 1800000, city: "Bengaluru", interest: "camera", propertyType: "Residential society" }, reps)!;
    expect(r.role).toBe("enterprise");
  });
});

describe("S5 next-best action", () => {
  const base = { value: 250000, segment: "D", stageEnteredAt: now, lastContactAt: now, quoteSentAt: null, quoteExpiresAt: null, decisionMakers: [] as string[], consultantId: null, siteVisitAt: null, discountPct: 0, serviceHold: false };
  it("holds selling during a service hold", () => {
    expect(nextBestAction({ ...base, stage: "proposal", serviceHold: true }, now)?.code).toBe("hold");
  });
  it("asks for the decision maker on business deals", () => {
    expect(nextBestAction({ ...base, stage: "needs" }, now)?.code).toBe("decision_maker");
  });
  it("reminds about expiring quotes", () => {
    const q = { ...base, segment: "B", stage: "proposal" as const, quoteSentAt: new Date(now.getTime() - 12 * 86400000), quoteExpiresAt: new Date(now.getTime() + 86400000) };
    expect(nextBestAction(q, now)?.code).toBe("expiring");
  });
});

describe("V5 churn & growth", () => {
  it("flags all eight disengagement indicators", () => {
    const c = churnScore({ appUsageChange: -60, deviceUsageChange: -50, techComplaints60: 2, lastCsat: 2, careStatus: "expired", offerNonResponses: 3, negativeSentimentRecent: true, devicesRemoved: 1 });
    expect(c.reasons).toHaveLength(8);
    expect(c.level).toBe("high");
  });
  it("offers a smart lock to a happy camera-only customer", () => {
    const g = { segment: "B", products: ["camera", "doorbell"], careStatus: "active", warrantyEndDate: null, careRenewalDate: null, openTickets: 0, serviceHold: false, lastCsat: 5, lastOfferAt: null, churnLevel: "low" };
    expect(growthOpportunity(g, now)?.code).toBe("smart_lock");
    expect(healthGate(g, now).passed).toBe(true);
  });
  it("blocks offers while a complaint is open", () => {
    const g = { segment: "B", products: ["camera"], careStatus: "active", warrantyEndDate: null, careRenewalDate: null, openTickets: 1, serviceHold: true, lastCsat: 2, lastOfferAt: null, churnLevel: "low" };
    expect(healthGate(g, now).passed).toBe(false);
  });
});

describe("Upgrade — entitlement, stages, stakeholders, guard, surveys", () => {
  it("an AMC restaurant with a camera outage gets ≤ 4 h SLA and +15 points", () => {
    const base = { category: "camera_offline", segment: "D", lifetimeValue: 185000, deviceCount: 8, createdAt: now, complaints30: 0, sentiment: "neutral" as const };
    const none = ticketPriority(base);
    const amc = ticketPriority({ ...base, entitlement: "amc" });
    const care = ticketPriority({ ...base, entitlement: "care" });
    expect(amc.slaHours).toBeLessThanOrEqual(4);
    expect(amc.score).toBeGreaterThanOrEqual(none.score + 15 - 1);
    expect(amc.reasons.join(" ")).toMatch(/AMC/);
    expect(care.reasons.join(" ")).toMatch(/Care: priority support \(\+10\)/);
  });

  it("has exactly 7 working stages including product recommendation", () => {
    const working = STAGES.filter((s) => s !== "lost");
    expect(working).toEqual(["contact", "needs", "recommendation", "site_visit", "proposal", "negotiation", "won"]);
  });

  it("recommends a bundle with reasons, and AMC for Segment D", () => {
    const r = recommendBundle({ segment: "D", interest: "business_security", owned: [], propertyType: "Restaurant", value: 300000, flats: null });
    expect(r.why.length).toBeGreaterThan(0);
    expect(r.amc).toBe(true);
    expect(r.amcFee).toBe(36000);
  });

  it("uses the stakeholder map for the decision-maker rule", () => {
    const deal = { value: 250000, segment: "D", stage: "proposal" as const, stageEnteredAt: now, lastContactAt: now, quoteSentAt: now, quoteExpiresAt: new Date(now.getTime() + 10 * 86400000), decisionMakers: [] as string[], consultantId: 1, siteVisitAt: now, discountPct: 0, serviceHold: false };
    expect(nextBestAction({ ...deal, stakeholders: 0, decisionMakerContacted: false }, now)?.code).toBe("decision_maker");
    expect(nextBestAction({ ...deal, stakeholders: 2, decisionMakerContacted: true, decisionMakers: ["Ritu (owner)"] }, now)?.code).not.toBe("decision_maker");
  });

  it("first contact: alert at the deadline, reassign at twice the deadline", () => {
    const createdAt = new Date(now.getTime() - 3 * 3600_000);
    const firstContactDueAt = new Date(createdAt.getTime() + 2 * 3600_000);
    expect(firstContactStatus({ createdAt, firstContactDueAt, firstContactAt: null }, now)).toBe("alert");
    expect(firstContactStatus({ createdAt, firstContactDueAt, firstContactAt: null }, new Date(createdAt.getTime() + 4 * 3600_000))).toBe("reassign");
    expect(firstContactStatus({ createdAt, firstContactDueAt, firstContactAt: now }, now)).toBe("contacted");
  });

  it("escalation matrix: 75% → agent, breach → L2, 2× → L3", () => {
    const createdAt = new Date(now.getTime() - 10 * 3600_000);
    const at = (f: number) => escalationTarget({ createdAt, slaDueAt: new Date(createdAt.getTime() + 4 * 3600_000), status: "open" }, new Date(createdAt.getTime() + f * 4 * 3600_000)).level;
    expect(at(0.5)).toBe(0);
    expect(at(0.8)).toBe(1);
    expect(at(1.1)).toBe(2);
    expect(at(2.1)).toBe(3);
  });

  it("global contact guard defers when another team contacted today", () => {
    const g = contactGuardDecision({ recent: [{ team: "service", at: new Date(now.getTime() - 3600_000) }], serviceVisitToday: false }, now);
    expect(g.defer).toBe(true);
    expect(g.reason).toBe("Deferred: contacted by Service today");
    expect(contactGuardDecision({ recent: [], serviceVisitToday: false }, now).defer).toBe(false);
  });

  it("routes detractors and promoters", () => {
    // CSAT is on the 5-point scale (Part B); NPS stays 0–10.
    expect(surveyRoute(2, null)).toBe("detractor");
    expect(surveyRoute(4, 4)).toBe("detractor");
    expect(surveyRoute(5, 9)).toBe("promoter");
    expect(surveyRoute(3, 8)).toBe("passive");
  });

  it("win-back: never on hold; A/B offer, C/D approval", () => {
    const exp = new Date(now.getTime() - 10 * 86400000);
    expect(winbackRoute({ careStatus: "expired", careRenewalDate: exp, segment: "B", serviceHold: false }, now).route).toBe("offer");
    expect(winbackRoute({ careStatus: "expired", careRenewalDate: exp, segment: "D", serviceHold: false }, now).route).toBe("approval");
    expect(winbackRoute({ careStatus: "expired", careRenewalDate: exp, segment: "B", serviceHold: true }, now).eligible).toBe(false);
  });
});
