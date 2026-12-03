import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, schema, pool } from "@/db";
import { eq } from "drizzle-orm";
import { resetAndSeed } from "@/lib/seed";
import { SCENARIOS, runScenario } from "@/lib/scenarios";
import { setSetting } from "@/lib/core";

const byName = async (n: string) => (await db.select().from(schema.customers).where(eq(schema.customers.name, n)))[0];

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
    expect(comms.some((c) => c.status === "suppressed" && c.automationKey === "M3")).toBe(true);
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
