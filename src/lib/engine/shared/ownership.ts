/**
 * Shared engine 3 — Ownership & hand-off.
 * Marketing sets the priority tier and SLA (M4); the S1 allocation engine picks the rep.
 * Exactly one owner (team + person) per customer at any time, stored on the customer.
 */
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { ContextPack } from "@/db/schema";

export type OwnerTeam = "marketing" | "sales" | "service";

/* ───────── M4: priority tier & SLA ───────── */

export function priorityTier(input: { score: number; segment: string; consultationRequest: boolean; fastTrack: boolean }): "Hot" | "Warm" {
  if (input.score >= 80 || input.fastTrack || (input.segment === "C" && input.consultationRequest)) return "Hot";
  return "Warm";
}

export function handoffSlaHours(tier: "Hot" | "Warm", existingCustomer = false) {
  if (existingCustomer) return 4;
  return tier === "Hot" ? 2 : 24;
}

/* ───────── S1: explainable rep match (0–100) ───────── */

export type RepCandidate = {
  id: number;
  name: string;
  city: string;
  role: string;
  expertise: string[];
  conversionRate: number;
  capacity: number;
  openDeals: number;
};

/**
 * expertise (exact 40 · related 30 · none 10) + availability round((100 − capacity used %) / 4)
 * + workload round(20 − 0.25 × open deals) + same city 15 + conversion round(rate × 10)
 */
export function repMatch(rep: RepCandidate, need: { interest: string; related: string[]; city: string }) {
  const parts: string[] = [];
  const exact = rep.expertise.includes(need.interest);
  const related = !exact && rep.expertise.some((e) => need.related.includes(e));
  const exp = exact ? 40 : related ? 30 : 10;
  parts.push(`${exact ? "Specialist" : related ? "Related specialism" : "No specialism"}: ${rep.expertise.join(", ") || "—"} (+${exp})`);
  const used = Math.round((rep.openDeals / Math.max(1, rep.capacity)) * 100);
  const avail = Math.max(0, Math.round((100 - used) / 4));
  parts.push(`${used}% of capacity used (+${avail})`);
  const work = Math.max(0, Math.round(20 - 0.25 * rep.openDeals));
  parts.push(`${rep.openDeals} open deals (+${work})`);
  const city = rep.city === need.city ? 15 : 0;
  parts.push(city ? `Covers ${need.city} (+15)` : `Outside ${need.city} (+0)`);
  const conv = Math.round(rep.conversionRate * 10);
  parts.push(`Conversion ${(rep.conversionRate * 100).toFixed(0)}% (+${conv})`);
  return { score: exp + avail + work + city + conv, parts, capacityUsed: used };
}

/** Field sales below ₹2 lakh, enterprise at or above (same threshold as Part A). */
export function salesChannelFor(value: number): "field" | "enterprise" {
  return value >= 200_000 ? "enterprise" : "field";
}

/* ───────── Writing ownership ───────── */

export async function setOwner(customerId: number, team: OwnerTeam, user: string | null) {
  await db.update(schema.customers).set({ ownerTeam: team, ownerUser: user }).where(eq(schema.customers.id, customerId));
}

export async function createHandoff(input: {
  now: Date;
  customerId: number;
  leadId?: number | null;
  dealId?: number | null;
  tier: "Hot" | "Warm";
  slaHours: number;
  pack: ContextPack;
  repId?: number | null;
  matchScores?: { repId: number; name: string; score: number; parts: string[] }[];
}) {
  const [row] = await db
    .insert(schema.handoffs)
    .values({
      customerId: input.customerId,
      leadId: input.leadId ?? null,
      dealId: input.dealId ?? null,
      priorityTier: input.tier,
      slaHours: input.slaHours,
      slaDueAt: new Date(input.now.getTime() + input.slaHours * 3600_000),
      contextPack: input.pack,
      repId: input.repId ?? null,
      matchScores: input.matchScores ?? [],
      createdAt: input.now,
    })
    .returning();
  return row;
}
