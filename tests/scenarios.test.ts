import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, schema, pool } from "@/db";
import { and, eq } from "drizzle-orm";
import { resetAndSeed } from "@/lib/seed";
import { SCENARIOS, runScenario } from "@/lib/scenarios";
import { COVERAGE } from "@/lib/coverage";
import { existsSync } from "node:fs";
import path from "node:path";
import { getCtx, setSetting } from "@/lib/core";
import { changeStage, createEnquiry, createTicket, fastForwardHours } from "@/lib/engine";

const byName = async (n: string) => (await db.select().from(schema.customers).where(eq(schema.customers.name, n)).orderBy(schema.customers.id))[0];

describe("All demo scenarios — One HomeSphere mode", () => {
  beforeAll(async () => {
    await resetAndSeed({ includeUsers: true });
  });

  for (const s of SCENARIOS) {
    it(`runs: ${s.title}`, async () => {
      const r = await runScenario(s.id);
      expect(r.message.length).toBeGreaterThan(10);
    });
  }

  it("Case 3 is P1 to the emergency team; Case 1 is P4", async () => {
    const meera = await byName("Meera Iyer");
    const amit = await byName("Amit Shah");
    const [t3] = await db.select().from(schema.tickets).where(eq(schema.tickets.customerId, meera.id));
    const t1 = (await db.select().from(schema.tickets).where(eq(schema.tickets.customerId, amit.id))).find((t) => t.category === "password");
    expect(t3.priority).toBe("P1");
    expect(t1?.priority).toBe("P4");
  });

  it("Pooja's 3rd missed installation became an escalated complaint", async () => {
    const pooja = await byName("Pooja Nair");
    const tix = await db.select().from(schema.tickets).where(eq(schema.tickets.customerId, pooja.id));
    expect(tix.some((t) => t.status === "escalated")).toBe(true);
  });

  it("complaint → hold → campaign suppressed & deal paused → resolve → hold lifted", async () => {
    await runScenario("complaint-renewal");
    let s = await byName("Sumidha Kapoor");
    expect(s.serviceHold).toBe(true);
    const [deal] = await db.select().from(schema.deals).where(eq(schema.deals.customerId, s.id));
    expect(deal.nextBestAction).toMatch(/Pause selling/);
    await runScenario("campaign");
    const comms = await db.select().from(schema.communications).where(eq(schema.communications.customerId, s.id));
    expect(comms.some((c) => (c.status === "suppressed" || c.status === "blocked") && c.automationKey === "M3")).toBe(true);
    await runScenario("resolve-sumidha");
    s = await byName("Sumidha Kapoor");
    expect(s.serviceHold).toBe(false);
  });

  it("Existing customer was not duplicated", async () => {
    const rows = await db.select().from(schema.customers).where(eq(schema.customers.name, "Rakesh Agarwal"));
    expect(rows).toHaveLength(1);
  });

  it("approvals were created for human steps", async () => {
    const a = await db.select().from(schema.approvals);
    const kinds = new Set(a.map((x) => x.kind));
    expect(kinds.has("allocation")).toBe(true);
    expect(kinds.has("escalation_call")).toBe(true);
  });
});

describe("Sales & Service upgrade", () => {
  beforeAll(async () => {
    await resetAndSeed({ includeUsers: true });
  });

  it("Sumidha's new complaint is her 4th, and the 360 counts it", async () => {
    await runScenario("complaint-renewal");
    const s = await byName("Sumidha Kapoor");
    const complaints = (await db.select().from(schema.tickets).where(eq(schema.tickets.customerId, s.id))).filter((t) => t.category === "complaint");
    expect(complaints).toHaveLength(4);
    expect(s.lifetimeValue).toBe(250000);
    expect(s.referralsCount).toBe(3);
  });

  it("a missed first contact reassigns the deal and notifies the manager", async () => {
    const ctx = await getCtx();
    const r = await createEnquiry(ctx, { name: "Tarun Bhalla", email: "tarun.fc@example.com", phone: "+919811100001", city: "Delhi NCR", segment: "C", propertyType: "Villa", homeOwner: true, source: "Website", enquiry: "consultation", productInterest: "camera", budget: 180000 });
    const [d0] = await db.select().from(schema.deals).where(eq(schema.deals.customerId, r.customerId));
    expect(d0?.firstContactDueAt).toBeTruthy();
    const slaH = (d0.firstContactDueAt!.getTime() - d0.createdAt.getTime()) / 3600_000;
    await fastForwardHours(slaH * 2 + 1);
    const [d1] = await db.select().from(schema.deals).where(eq(schema.deals.id, d0.id));
    expect(d1.repId).not.toBe(d0.repId);
    const acts = await db.select().from(schema.activities).where(eq(schema.activities.customerId, r.customerId));
    expect(acts.some((a) => a.detail === "Reassigned: no first contact within SLA")).toBe(true);
  });

  it("an SLA breach escalates to L2 and then L3 after fast-forward", async () => {
    const ctx = await getCtx();
    const meera = await byName("Meera Iyer");
    const t = await createTicket(ctx, { customerId: meera.id, channel: "Phone", category: "all_cameras_offline", subject: "Shop cameras all offline", description: "All cameras offline since morning" });
    await fastForwardHours((t.slaHours ?? 4) + 0.5);
    let [x] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, t.id));
    expect(x.escalationLevel).toBe(2);
    expect(x.status).toBe("escalated");
    await fastForwardHours((t.slaHours ?? 4) + 0.5);
    [x] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, t.id));
    expect(x.escalationLevel).toBe(3);
    const ap = await db.select().from(schema.approvals).where(and(eq(schema.approvals.kind, "sla_breach_review"), eq(schema.approvals.refId, t.id)));
    expect(ap).toHaveLength(1);
  });

  it("a won Segment D deal sets AMC and creates a handover pack", async () => {
    const ctx = await getCtx();
    const [d] = (await db.select().from(schema.deals)).filter((x) => x.amcIncluded && x.stage !== "won" && x.stage !== "lost");
    expect(d).toBeTruthy();
    await changeStage(ctx, d.id, "won", "Test");
    const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
    expect(c.entitlement).toBe("amc");
    const [appt] = await db.select().from(schema.appointments).where(and(eq(schema.appointments.dealId, d.id), eq(schema.appointments.type, "installation")));
    expect(appt.handover?.bundle).toBeTruthy();
    expect(appt.handover?.promises.join(" ")).toMatch(/AMC/);
  });
});

describe("Lifecycle", () => {
  beforeAll(async () => {
    await resetAndSeed({ includeUsers: true });
  });
  it("Vivek's win-back is blocked by the health gate", async () => {
    const r = await runScenario("vivek-winback");
    expect(r.message).toMatch(/health gate failed/);
    const v = await byName("Vivek Bansal");
    const comms = await db.select().from(schema.communications).where(eq(schema.communications.customerId, v.id));
    expect(comms.some((c) => c.kind === "offer" && c.subject?.includes("1 month free"))).toBe(false);
  });
  it("Pooja's onboarding sends the setup video and queues an onboarding call", async () => {
    await runScenario("pooja-onboarding");
    const p = await byName("Pooja Nair");
    const comms = await db.select().from(schema.communications).where(eq(schema.communications.customerId, p.id));
    expect(comms.some((c) => c.kind === "onboarding" && c.body.includes("setup-video"))).toBe(true);
    const ap = await db.select().from(schema.approvals).where(and(eq(schema.approvals.kind, "onboarding_call"), eq(schema.approvals.customerId, p.id)));
    expect(ap).toHaveLength(1);
  });
  it("a detractor gets a callback; low battery books a visit, not a ticket", async () => {
    await runScenario("survey-detractor");
    expect((await db.select().from(schema.approvals).where(eq(schema.approvals.kind, "detractor_callback"))).length).toBeGreaterThan(0);
    const meera = await byName("Meera Iyer");
    const before = (await db.select().from(schema.tickets).where(eq(schema.tickets.customerId, meera.id))).length;
    await runScenario("low-battery");
    const after = (await db.select().from(schema.tickets).where(eq(schema.tickets.customerId, meera.id))).length;
    expect(after).toBe(before);
    const visits = await db.select().from(schema.appointments).where(and(eq(schema.appointments.customerId, meera.id), eq(schema.appointments.type, "preventive")));
    expect(visits.length).toBeGreaterThan(0);
  });
});

describe("Brief coverage", () => {
  const ids = new Set(SCENARIOS.map((s) => s.id));
  const routeExists = (link: string) => {
    const parts = link.split("?")[0].split("/").filter(Boolean);
    const base = path.join(process.cwd(), "src/app/(app)");
    const candidates = [path.join(base, ...parts, "page.tsx"), path.join(process.cwd(), "src/app", ...parts, "page.tsx")];
    // dynamic segment, e.g. /automations/V1 → /automations/[key]
    if (parts.length) candidates.push(path.join(base, ...parts.slice(0, -1), "[key]", "page.tsx"), path.join(base, ...parts.slice(0, -1), "[id]", "page.tsx"));
    if (!parts.length) candidates.push(path.join(base, "page.tsx"));
    return candidates.some((c) => existsSync(c));
  };
  for (const sec of COVERAGE)
    for (const row of sec.items) {
      if (row.scenario) it(`scenario exists: ${row.scenario}`, () => expect(ids.has(row.scenario!)).toBe(true));
      if (row.link) it(`route exists: ${row.link}`, () => expect(routeExists(row.link!)).toBe(true));
    }
});

describe("Compare before vs after", () => {
  it("runs both passes in under 60 s and One HomeSphere improves the headline KPIs", async () => {
    const { runComparison } = await import("@/lib/metrics");
    const t0 = Date.now();
    const r = await runComparison();
    expect(Date.now() - t0).toBeLessThan(60_000);
    expect(r.legacy.leads).toBeGreaterThan(0);
    expect(r.onesphere.medianFirstContactH!).toBeLessThan(r.legacy.medianFirstContactH!);
    expect(r.onesphere.duplicates48h).toBeLessThan(r.legacy.duplicates48h);
    expect(r.onesphere.chatsContained).toBeGreaterThan(r.legacy.chatsContained);
    expect(r.onesphere.quotesNoFollowUp).toBeLessThan(r.legacy.quotesNoFollowUp);
    expect(r.onesphere.slaMet.P1.met / Math.max(1, r.onesphere.slaMet.P1.total)).toBeGreaterThan(r.legacy.slaMet.P1.met / Math.max(1, r.legacy.slaMet.P1.total));
  }, 90_000);
});

describe("Legacy mode — before One HomeSphere", () => {
  beforeAll(async () => {
    await resetAndSeed({ includeUsers: true });
    await setSetting("mode", "legacy");
  });
  for (const s of SCENARIOS) {
    it(`runs (legacy): ${s.title}`, async () => {
      const r = await runScenario(s.id);
      expect(r.message.length).toBeGreaterThan(5);
    });
  }
  it("legacy queue gives everything the same priority", async () => {
    const meera = await byName("Meera Iyer");
    const [t3] = await db.select().from(schema.tickets).where(eq(schema.tickets.customerId, meera.id));
    expect(t3.priority).toBe("P3");
  });
});

afterAll(async () => {
  await resetAndSeed({ includeUsers: true });
  await pool.end();
});
