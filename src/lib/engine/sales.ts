import { db, schema } from "@/db";
import { passesHealthGate } from "./shared/health";
import { and, eq, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import { Ctx, ContactGuard, DAY, inr, isEnabled, loadContactGuard, logActivity, notify, once, recordRun, requestApproval, sendMessage } from "../core";
import { draftProposal } from "../ai";
import {
  PRODUCT_LABELS,
  RepInfo,
  STAGE_LABEL,
  Stage,
  allocateRep,
  amcAnnualFee,
  estimateDealValue,
  firstContactSlaHours,
  firstContactStatus,
  industryFor,
  isSociety,
  isStalled,
  nextBestAction,
  recommendBundle,
  societyQuote,
  winProbability,
} from "./scoring";
import { scheduleInstallation } from "./service";
import type { HandoverPack } from "@/db/schema";

type DealRow = typeof schema.deals.$inferSelect;
type CustomerRow = typeof schema.customers.$inferSelect;
type StakeholderRow = typeof schema.stakeholders.$inferSelect;

/** Deal + customer + stakeholder map → the input the pure S4/S5 rules need. */
export function dealInput(d: DealRow, c: CustomerRow, sh: StakeholderRow[]) {
  return {
    ...d,
    stage: d.stage as Stage,
    segment: c.segment,
    serviceHold: c.serviceHold,
    propertyType: c.propertyType,
    stakeholders: sh.length,
    decisionMakerContacted: sh.some((x) => x.influence === "decision_maker" && x.contacted),
    decisionMakers: [...d.decisionMakers, ...sh.filter((x) => x.influence === "decision_maker").map((x) => x.name)],
  };
}

export async function repsWithLoad(): Promise<RepInfo[]> {
  // Part B's two scenario reps (pool "partb") only take Part B leads.
  const reps = await db.select().from(schema.reps).where(eq(schema.reps.pool, "core"));
  const loads = await db
    .select({ repId: schema.deals.repId, n: sql<number>`count(*)::int` })
    .from(schema.deals)
    .where(notInArray(schema.deals.stage, ["won", "lost"]))
    .groupBy(schema.deals.repId);
  const m = new Map(loads.map((l) => [l.repId, Number(l.n)]));
  return reps.map((r) => ({ ...r, openLoad: m.get(r.id) ?? 0 }));
}

async function createDeal(ctx: Ctx, leadId: number, repId: number) {
  const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, leadId));
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, lead.customerId));
  const value = estimateDealValue(c.segment, lead.budget);
  const rec = recommendBundle({ segment: c.segment, interest: lead.productInterest, owned: c.products, propertyType: c.propertyType, value, flats: c.flats });
  const slaHours = firstContactSlaHours(lead);
  const [deal] = await db
    .insert(schema.deals)
    .values({
      customerId: c.id,
      leadId,
      repId,
      title: `${PRODUCT_LABELS[lead.productInterest] ?? "Smart home"} — ${c.businessName ?? c.name}`,
      value,
      stage: "contact",
      stageEnteredAt: ctx.now,
      expectedClose: new Date(ctx.now.getTime() + (c.segment === "A" ? 10 : c.segment === "B" ? 21 : 45) * DAY),
      recommendedBundle: rec.bundle,
      bundleWhy: rec.why,
      amcIncluded: rec.amc,
      firstContactDueAt: ctx.mode === "onesphere" ? new Date(ctx.now.getTime() + slaHours * 3600_000) : null,
      mode: ctx.mode,
      createdAt: ctx.now,
    })
    .returning();
  if (!c.accountOwnerId) await db.update(schema.customers).set({ accountOwnerId: repId }).where(eq(schema.customers.id, c.id));
  await refreshDeal(ctx, deal.id);
  return deal;
}

/** Legacy: round-robin by city. */
export async function legacyAssign(ctx: Ctx, leadId: number) {
  const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, leadId));
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, lead.customerId));
  const reps = (await repsWithLoad()).filter((r) => r.role !== "consultant");
  const pool = reps.filter((r) => r.city === c.city);
  const list = pool.length ? pool : reps;
  const rep = list[leadId % list.length];
  await db.update(schema.leads).set({ assignedRepId: rep.id }).where(eq(schema.leads.id, leadId));
  await createDeal(ctx, leadId, rep.id);
  await recordRun(ctx, {
    key: "S1",
    customerId: c.id,
    trigger: "New lead",
    conditions: [{ label: "Legacy — next available rep in the city", passed: true, value: c.city }],
    actions: [`Assigned to ${rep.name} (${rep.role})`],
    outcome: "executed",
  });
  await notify(ctx, { team: "sales", title: "New lead assigned", body: `${c.name} → ${rep.name}`, link: "/sales" });
}

/** S1 — smart allocation. */
export async function allocateLead(ctx: Ctx, leadId: number, excludeRepId?: number) {
  const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, leadId));
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, lead.customerId));
  if (!(await isEnabled("S1"))) return legacyAssign(ctx, leadId);
  const reps = (await repsWithLoad()).filter((r) => r.id !== excludeRepId);
  const value = estimateDealValue(c.segment, lead.budget);

  let rep: RepInfo | undefined;
  let why: string[] = [];
  let conditions: { label: string; passed: boolean; value?: string }[] = [];
  const owner = c.accountOwnerId ? reps.find((r) => r.id === c.accountOwnerId && r.role !== "consultant") : undefined;
  if (lead.isExistingCustomer && owner) {
    rep = owner;
    why = [`Existing customer → account owner ${owner.name}`];
    conditions = [{ label: "Existing customer with account owner", passed: true, value: owner.name }];
  } else {
    const res = allocateRep({ segment: c.segment, value, city: c.city, interest: lead.productInterest, propertyType: c.propertyType }, reps);
    if (!res) return;
    rep = res.rep;
    why = res.ranking.slice(0, 3).map((r) => `${r.rep.name}: ${r.score} pts (${r.parts.join(", ")})`);
    conditions = [
      { label: "Existing customer with account owner", passed: false },
      { label: "Required role", passed: true, value: res.role === "inside" ? "Inside sales" : res.role === "field" ? "Field sales" : "Enterprise sales" },
      { label: "City", passed: true, value: c.city },
      { label: "Industry experience", passed: (res.rep.industries ?? []).includes(industryFor(c.propertyType)), value: industryFor(c.propertyType) },
      { label: "Best match score", passed: true, value: `${res.ranking[0].score} pts` },
    ];
  }
  const needsApproval = value >= 200000;
  conditions.push({ label: "Opportunity ≥ ₹2 lakh → manager approval", passed: needsApproval, value: inr(value) });
  const slaHours = firstContactSlaHours(lead);
  conditions.push({ label: "First-contact SLA", passed: true, value: `${slaHours} h (${lead.isExistingCustomer ? "existing customer" : lead.handoffPriority?.startsWith("Hot") ? "Hot" : "Warm"})` });

  await db.update(schema.leads).set({ assignedRepId: rep.id }).where(eq(schema.leads.id, leadId));
  const deal = await createDeal(ctx, leadId, rep.id);
  await recordRun(ctx, {
    key: "S1",
    customerId: c.id,
    trigger: "MQL handed to Sales",
    conditions,
    actions: [`Assigned to ${rep.name}`, `Opportunity #${deal.id} created (${inr(value)})`, `First contact due within ${slaHours} h — reassigned automatically at ${slaHours * 2} h`, ...why],
    humanStep: needsApproval ? "Sales manager approves allocation" : "Sales manager can reassign at any time",
    outcome: needsApproval ? "pending_approval" : "executed",
  });
  await logActivity(ctx, { customerId: c.id, team: "sales", type: "allocation", title: `Assigned to ${rep.name}`, detail: why[0] ?? "", automationKey: "S1" });
  await notify(ctx, {
    team: "sales",
    title: `${lead.handoffPriority?.startsWith("Hot") ? "🔥 Hot lead" : "New lead"}: ${c.businessName ?? c.name}`,
    body: `${inr(value)} · assigned to ${rep.name}. ${lead.handoffPriority ?? ""}`,
    severity: lead.handoffPriority?.startsWith("Hot") ? "warning" : "info",
    link: `/sales/deals/${deal.id}`,
  });
  if (needsApproval) {
    await requestApproval(ctx, {
      key: "S1",
      customerId: c.id,
      team: "sales",
      kind: "allocation",
      refId: deal.id,
      title: `Confirm allocation: ${c.businessName ?? c.name} (${inr(value)})`,
      detail: why.join("\n"),
      recommendation: `Assign to ${rep.name}. Approve, or override to reassign to the next-best rep.`,
    });
  }
}

/** S4 + S5 — recompute probability, stalled flag and next-best action. */
export async function refreshDeal(ctx: Ctx, dealId: number) {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  if (!d) return;
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
  const sh = await db.select().from(schema.stakeholders).where(eq(schema.stakeholders.dealId, dealId));
  await refreshDealWith(ctx, d, c, sh);
}

/** Same as refreshDeal, with rows already loaded (bulk runs); writes only when something changed. */
const CONTACT_NBA = new Set(["follow_up", "expiring", "financing", "revised_proposal", "needs_call", "decision_maker", "send_proposal"]);

export async function refreshDealWith(ctx: Ctx, d: DealRow, c: CustomerRow, sh: StakeholderRow[], guard?: ContactGuard) {
  const input = dealInput(d, c, sh);
  const probability = ctx.mode === "onesphere" && (await isEnabled("S4")) ? winProbability(input, ctx.now) : d.probability;
  const stalled = isStalled(input, ctx.now);
  let nba = d.nextBestAction;
  let nbaReason = d.nbaReason;
  let nbaStatus = d.nbaStatus;
  if (ctx.mode === "onesphere" && (await isEnabled("S5"))) {
    const n = nextBestAction(input, ctx.now);
    const g = n && guard && CONTACT_NBA.has(n.code) ? guard(c.id) : null;
    const action = g?.defer ? `Wait until tomorrow, then: ${n!.action}` : n?.action ?? null;
    if (action !== d.nextBestAction) {
      nba = action;
      nbaReason = g?.defer ? `${g.reason}. ${n!.reason}` : n?.reason ?? null;
      nbaStatus = n ? "suggested" : null;
      if (g?.defer) await logActivity(ctx, { customerId: c.id, team: "sales", type: "suppressed", title: g.reason, detail: `S5 recommendation held for a day: ${n!.action}`, automationKey: "S5" });
    }
  } else {
    nba = null;
    nbaReason = null;
    nbaStatus = null;
  }
  if (probability === d.probability && stalled === d.stalled && nba === d.nextBestAction && nbaReason === d.nbaReason && nbaStatus === d.nbaStatus) return;
  await db.update(schema.deals).set({ probability, stalled, nextBestAction: nba, nbaReason, nbaStatus }).where(eq(schema.deals.id, d.id));
}

async function bookConsultant(ctx: Ctx, dealId: number, reason: string) {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
  if (d.consultantId && d.siteVisitAt) return;
  const consultants = await db.select().from(schema.reps).where(eq(schema.reps.role, "consultant"));
  const consultant = consultants.find((r) => r.city === c.city) ?? consultants[0];
  if (!consultant) return;
  const when = new Date(ctx.now.getTime() + 2 * DAY);
  when.setUTCHours(5, 30, 0, 0); // 11:00 IST
  await db.update(schema.deals).set({ consultantId: consultant.id, siteVisitAt: when }).where(eq(schema.deals.id, dealId));
  await db.insert(schema.appointments).values({ customerId: c.id, dealId, type: "site_visit", technician: consultant.name, scheduledAt: when, createdAt: ctx.now });
  await sendMessage(ctx, {
    customerId: c.id,
    channel: "email",
    subject: "Your HomeSphere site assessment is booked",
    body: `Your site assessment is confirmed for ${when.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" })} at 11:00 am.\n\nOur technical consultant ${consultant.name} will walk through your ${c.businessName ? "premises" : "home"}, check entry points, Wi-Fi coverage and wiring, and design a solution with you. It takes about 45 minutes and there is no obligation.`,
    automationKey: "S2",
  });
  await logActivity(ctx, { customerId: c.id, team: "sales", type: "site_visit", title: `Site assessment booked with ${consultant.name}`, detail: reason, automationKey: "S2" });
  await recordRun(ctx, {
    key: "S2",
    customerId: c.id,
    trigger: "Opportunity reached need assessment",
    conditions: [
      { label: "Segment C / D or value ≥ ₹50,000", passed: true, value: `Segment ${c.segment} · ${inr(d.value)}` },
      { label: "Consultant available in city", passed: consultant.city === c.city, value: consultant.name },
    ],
    actions: ["Technical consultant booked", "Confirmation email sent", `Bundle recommended: ${d.recommendedBundle}`],
    humanStep: "Rep reviews the proposal before it is sent",
    outcome: "executed",
  });
}

export async function changeStage(ctx: Ctx, dealId: number, stage: Stage, by: string, lostReason?: string) {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  if (!d) throw new Error("Deal not found");
  if (stage === "lost" && !lostReason?.trim()) throw new Error("A lost reason is required");
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
  await db
    .update(schema.deals)
    .set({ stage, stageEnteredAt: ctx.now, lastContactAt: ctx.now, lostReason: stage === "lost" ? lostReason! : d.lostReason })
    .where(eq(schema.deals.id, dealId));
  if (d.leadId && stage !== "contact" && stage !== "lost") {
    await db.update(schema.leads).set({ stage: stage === "won" ? "converted" : "accepted" }).where(eq(schema.leads.id, d.leadId));
  }
  await logActivity(ctx, {
    customerId: c.id,
    team: "sales",
    type: "stage",
    title: `Opportunity moved to ${STAGE_LABEL[stage]}`,
    detail: `${d.title} · by ${by}${lostReason ? ` · reason: ${lostReason}` : ""}`,
    automationKey: "S4",
  });

  if (stage === "recommendation") await recommendForDeal(ctx, dealId);
  if (ctx.mode === "onesphere" && (await isEnabled("S2")) && (stage === "needs" || stage === "recommendation" || stage === "site_visit") && (c.segment === "C" || c.segment === "D" || d.value >= 50000 || isSociety(c.propertyType))) {
    await bookConsultant(ctx, dealId, "Auto-booked by S2");
  }
  if (stage !== "contact" && stage !== "lost" && !d.firstContactAt) await db.update(schema.deals).set({ firstContactAt: ctx.now }).where(eq(schema.deals.id, dealId));
  if (stage === "won") await onWon(ctx, dealId, by);
  await refreshDeal(ctx, dealId);
}

/** S2 — the "Product recommendation" stage: a bundle matched to segment, products owned and needs, with its reasons. */
export async function recommendForDeal(ctx: Ctx, dealId: number) {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
  const [lead] = d.leadId ? await db.select().from(schema.leads).where(eq(schema.leads.id, d.leadId)) : [];
  if (ctx.mode === "legacy" || !(await isEnabled("S2"))) {
    await recordRun(ctx, { key: "S2", customerId: c.id, trigger: "Deal reached product recommendation", conditions: [{ label: "Legacy — rep picks products from the price list", passed: true }], actions: ["No structured recommendation"], outcome: "skipped" });
    return;
  }
  const rec = recommendBundle({ segment: c.segment, interest: lead?.productInterest ?? "camera", owned: c.products, propertyType: c.propertyType, value: d.value, flats: d.societyFlats ?? c.flats });
  await db.update(schema.deals).set({ recommendedBundle: rec.bundle, bundleWhy: rec.why, amcIncluded: rec.amc }).where(eq(schema.deals.id, dealId));
  await logActivity(ctx, { customerId: c.id, team: "sales", type: "recommendation", title: `Recommended: ${rec.bundle}`, detail: rec.why.join("\n"), automationKey: "S2" });
  await recordRun(ctx, {
    key: "S2",
    customerId: c.id,
    trigger: "Deal reached product recommendation",
    conditions: [
      { label: "Segment", passed: true, value: c.segment },
      { label: "Products already owned", passed: c.products.length > 0, value: c.products.join(", ") || "none" },
      { label: "Business / society → maintenance contract", passed: rec.amc, value: rec.amcFee ? `${inr(rec.amcFee)}/year` : "—" },
    ],
    actions: [`Bundle: ${rec.bundle}`, ...rec.why],
    humanStep: "Rep reviews the bundle with the customer before the proposal",
    outcome: "executed",
  });
}

async function onWon(ctx: Ctx, dealId: number, by = "Sales") {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
  const amc = ctx.mode === "onesphere" && (c.segment === "D" || isSociety(c.propertyType));
  const [lead] = d.leadId ? await db.select().from(schema.leads).where(eq(schema.leads.id, d.leadId)) : [];
  const product = lead?.productInterest ?? "camera";
  const newProducts = Array.from(new Set([...c.products, ...(product === "whole_home" ? ["camera", "smart_lock", "sensor", "lighting", "hub"] : product === "business_security" ? ["camera", "sensor", "smart_lock"] : [product])]));
  await db
    .update(schema.customers)
    .set({
      status: "customer",
      lifetimeValue: c.lifetimeValue + Math.round(d.value * (1 - d.discountPct / 100)),
      products: newProducts,
      warrantyEndDate: c.warrantyEndDate ?? new Date(ctx.now.getTime() + 365 * DAY),
      accountOwnerId: c.accountOwnerId ?? d.repId,
      ...(amc ? { entitlement: "amc" as const, entitlementEndsAt: new Date(ctx.now.getTime() + 365 * DAY), lastPreventiveVisitAt: ctx.now } : {}),
    })
    .where(eq(schema.customers.id, c.id));
  if (amc) {
    await logActivity(ctx, { customerId: c.id, team: "sales", type: "contract", title: `HomeSphere Business AMC active until ${new Date(ctx.now.getTime() + 365 * DAY).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}`, detail: `4 h response · quarterly preventive visit · ${inr(amcAnnualFee(d.value))}/year`, automationKey: "S2" });
  }
  await notify(ctx, { team: "sales", title: "🎉 Deal won", body: `${d.title} · ${inr(d.value)}`, severity: "success", link: `/sales/deals/${d.id}` });

  if (ctx.mode === "onesphere") {
    await scheduleInstallation(ctx, c.id, dealId, await buildHandover(dealId, by));
    if (lead?.partnerName && (await isEnabled("MP"))) {
      await requestApproval(ctx, {
        key: "MP",
        customerId: c.id,
        team: "marketing",
        kind: "partner_reward",
        refId: dealId,
        title: `Partner commission: ${lead.partnerName}`,
        detail: `${lead.partnerName} referred ${c.name}. Deal won at ${inr(d.value)}.`,
        recommendation: `Approve 5% partner commission (${inr(Math.round(d.value * 0.05))}) and send a thank-you update.`,
      });
    }
    if (c.referredById && (await isEnabled("MP"))) {
      await db.update(schema.customers).set({ referralsCount: sql`${schema.customers.referralsCount} + 1` }).where(eq(schema.customers.id, c.referredById));
      const [ref] = await db.select().from(schema.customers).where(eq(schema.customers.id, c.referredById));
      await requestApproval(ctx, {
        key: "MP",
        customerId: c.referredById,
        team: "marketing",
        kind: "partner_reward",
        refId: dealId,
        title: `Referral reward: ${ref?.name}`,
        detail: `${ref?.name} referred ${c.name}, who just purchased (${inr(d.value)}).`,
        recommendation: "Approve ₹2,000 referral credit and a thank-you message.",
      });
    }
  } else {
    await logActivity(ctx, { customerId: c.id, team: "sales", type: "handover", title: "Deal won — installation to be scheduled manually", detail: "Legacy: sales emails the installation team" });
  }
}

/** S2 → V3 — everything Service needs from Sales, so the customer never repeats themselves. */
export async function buildHandover(dealId: number, by: string): Promise<HandoverPack> {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  const sh = await db.select().from(schema.stakeholders).where(eq(schema.stakeholders.dealId, dealId));
  const promises: string[] = [];
  if (d.discountPct > 0) promises.push(`${d.discountPct}% discount (${d.discountStatus ?? "approved"}) — net ${inr(Math.round(d.value * (1 - d.discountPct / 100)))}`);
  if (d.quoteSentAt) promises.push(`Quotation of ${fmtDay(d.quoteSentAt)} honoured`);
  if (d.expectedClose) promises.push(`Installation promised around ${fmtDay(d.expectedClose)}`);
  if (d.amcIncluded) promises.push(`Business AMC: 4 h response, quarterly preventive visits (${inr(amcAnnualFee(d.value))}/year)`);
  if (d.societyFlats) promises.push(`${d.societyFlats} flats × ${inr(d.perFlatPrice ?? 0)} per-flat kit`);
  return {
    bundle: d.recommendedBundle ?? d.title,
    siteFindings: d.siteNotes || "No site assessment notes recorded.",
    promises: promises.length ? promises : ["Standard installation and 12 months of HomeSphere Care"],
    decisionMakers: [...sh.filter((x) => x.influence === "decision_maker").map((x) => `${x.name} (${x.role})`), ...d.decisionMakers],
    specialInstructions: d.specialInstructions || "None",
    preparedBy: by,
  };
}

function fmtDay(d: Date) {
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
}

export async function generateProposal(ctx: Ctx, dealId: number) {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
  const res = await draftProposal({
    customerName: c.name,
    segment: c.segment,
    city: c.city,
    bundle: d.recommendedBundle ?? d.title,
    value: Math.round(d.value * (1 - d.discountPct / 100)),
    businessName: c.businessName,
    notes: [
      d.amcIncluded ? `Include the HomeSphere Business AMC: 4-hour response and a quarterly preventive visit for ${inr(amcAnnualFee(d.value))} per year (12% of system value).` : "",
      d.societyFlats ? `Society bulk quote: ${d.societyFlats} flats × ${inr(d.perFlatPrice ?? 0)}, volume discount ${d.discountPct}% already applied.` : "",
      d.siteNotes ? `Site assessment: ${d.siteNotes}` : "",
    ].filter(Boolean).join(" "),
  });
  await db.update(schema.deals).set({ proposalDraft: res.text }).where(eq(schema.deals.id, dealId));
  await recordRun(ctx, {
    key: "S2",
    customerId: c.id,
    trigger: "Rep requested proposal draft",
    conditions: [{ label: "Draft engine", passed: true, value: res.by === "ai" ? "Generative AI" : "Smart template" }],
    actions: ["Proposal draft created for rep review"],
    humanStep: "Rep edits and approves before sending",
    outcome: "executed",
  });
  return res;
}

export async function sendQuote(ctx: Ctx, dealId: number, by: string, text?: string) {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
  const body = (text ?? d.proposalDraft) || `Please find our proposal for ${d.recommendedBundle ?? d.title} at ${inr(d.value)}.`;
  const expires = new Date(ctx.now.getTime() + 14 * DAY);
  await db
    .update(schema.deals)
    .set({
      proposalDraft: body,
      quoteSentAt: ctx.now,
      quoteExpiresAt: expires,
      lastContactAt: ctx.now,
      firstContactAt: d.firstContactAt ?? ctx.now,
      stage: ["contact", "needs", "recommendation", "site_visit"].includes(d.stage) ? "proposal" : d.stage,
      stageEnteredAt: ["contact", "needs", "recommendation", "site_visit"].includes(d.stage) ? ctx.now : d.stageEnteredAt,
    })
    .where(eq(schema.deals.id, dealId));
  await sendMessage(ctx, {
    customerId: c.id,
    channel: "email",
    subject: `Your HomeSphere proposal — valid until ${expires.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}`,
    body: `${body}\n\nThis quotation is valid for 14 days.`,
    automationKey: "S2",
    sentBy: by,
  });
  await logActivity(ctx, { customerId: c.id, team: "sales", type: "quote", title: `Quotation sent (${inr(d.value)})`, detail: `Valid until ${expires.toDateString()}`, automationKey: "S2" });
  await partnerUpdate(ctx, dealId, "a quotation has been shared");
  await refreshDeal(ctx, dealId);
}

async function partnerUpdate(ctx: Ctx, dealId: number, what: string) {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  if (!d?.leadId || ctx.mode === "legacy") return;
  const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, d.leadId));
  if (!lead?.partnerName) return;
  await logActivity(ctx, {
    customerId: d.customerId,
    team: "marketing",
    type: "partner_update",
    title: `Status update sent to partner ${lead.partnerName}`,
    detail: `Your client's project: ${what}.`,
    automationKey: "MP",
  });
}

export async function requestDiscount(ctx: Ctx, dealId: number, pct: number, by: string) {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
  const auto = pct <= 10;
  await db
    .update(schema.deals)
    .set({ discountPct: pct, discountStatus: auto ? "approved" : "pending", stage: "negotiation", stageEnteredAt: d.stage === "negotiation" ? d.stageEnteredAt : ctx.now })
    .where(eq(schema.deals.id, dealId));
  await recordRun(ctx, {
    key: "S2",
    customerId: c.id,
    trigger: `Discount requested by ${by}`,
    conditions: [{ label: "Discount ≤ 10% (auto-approve)", passed: auto, value: `${pct}%` }],
    actions: [auto ? "Discount approved automatically" : "Sent to sales manager"],
    humanStep: auto ? null : "Sales manager approves discount",
    outcome: auto ? "executed" : "pending_approval",
  });
  if (!auto) {
    await requestApproval(ctx, {
      key: "S2",
      customerId: c.id,
      team: "sales",
      kind: "discount",
      refId: dealId,
      title: `${pct}% discount on ${d.title}`,
      detail: `List ${inr(d.value)} → ${inr(Math.round(d.value * (1 - pct / 100)))}. Requested by ${by}.`,
      recommendation: pct > 15 ? "Above policy — consider a revised scope or financing instead." : "Within manager authority.",
    });
  }
  await refreshDeal(ctx, dealId);
}

export async function logContact(ctx: Ctx, dealId: number, note: string, by: string) {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  await db.update(schema.deals).set({ lastContactAt: ctx.now, firstContactAt: d.firstContactAt ?? ctx.now }).where(eq(schema.deals.id, dealId));
  await logActivity(ctx, { customerId: d.customerId, team: "sales", type: "call", title: `Call logged by ${by}`, detail: note, automationKey: "S4" });
  if (!d.firstContactAt && d.firstContactDueAt) {
    const late = ctx.now > d.firstContactDueAt;
    await recordRun(ctx, { key: "S1", customerId: d.customerId, trigger: "First contact logged", conditions: [{ label: "Within first-contact SLA", passed: !late, value: `${Math.round((ctx.now.getTime() - d.createdAt.getTime()) / 3600_000)} h after hand-off` }], actions: ["Speed-to-lead clock stopped"], outcome: "executed" });
  }
  await refreshDeal(ctx, dealId);
}

/** S5 — rep accepts or overrides the recommendation. */
export async function decideNba(ctx: Ctx, dealId: number, accept: boolean, note: string, by: string) {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
  const sh = await db.select().from(schema.stakeholders).where(eq(schema.stakeholders.dealId, dealId));
  const code = nextBestAction(dealInput(d, c, sh), ctx.now)?.code;
  const actions: string[] = [];
  // Part B: a cross-sell to an existing customer must pass the shared health gate first.
  if (accept && code && c.status === "customer" && ctx.mode === "onesphere") {
    const open = await db.select({ id: schema.tickets.id }).from(schema.tickets).where(and(eq(schema.tickets.customerId, c.id), inArray(schema.tickets.status, ["open", "in_progress", "escalated"])));
    const gate = passesHealthGate({ openTickets: open.length, serviceHold: c.serviceHold, lastCsat: c.lastCsat, lastOfferAt: null, health: c.health, healthStale: c.healthStale }, ctx.now);
    if (!gate.passed) {
      await recordRun(ctx, { key: "S5", customerId: c.id, trigger: `Cross-sell action accepted by ${by}`, conditions: gate.checks, actions: ["Cross-sell NOT executed — health gate failed", "Opportunity stays paused"], outcome: "suppressed" });
      throw new Error(`Health gate failed: ${gate.checks.filter((x) => !x.passed).map((x) => x.label).join(" · ")}`);
    }
  }
  if (accept && code) {
    const first = c.name.split(" ")[0];
    switch (code) {
      case "site_visit":
      case "consultant":
        await bookConsultant(ctx, dealId, `Accepted next-best action by ${by}`);
        if (d.stage === "needs" || d.stage === "recommendation") await db.update(schema.deals).set({ stage: "site_visit", stageEnteredAt: ctx.now }).where(eq(schema.deals.id, dealId));
        actions.push("Consultant / site visit booked");
        break;
      case "send_proposal":
        await generateProposal(ctx, dealId);
        await sendQuote(ctx, dealId, by);
        actions.push("Proposal generated and sent");
        break;
      case "expiring":
      case "follow_up":
        await sendMessage(ctx, {
          customerId: c.id,
          channel: "whatsapp",
          body: `Hi ${first}, a quick reminder that your HomeSphere quotation${d.quoteExpiresAt ? ` is valid until ${d.quoteExpiresAt.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}` : ""}. Happy to answer any questions or adjust it — just reply here.`,
          automationKey: "S5",
          sentBy: by,
        });
        actions.push("Reminder sent");
        break;
      case "financing":
        await sendMessage(ctx, {
          customerId: c.id,
          channel: "email",
          subject: "Spread the cost of your HomeSphere system",
          body: `Good news — your HomeSphere system is available on a no-cost EMI: about ${inr(Math.round(d.value / 6))} a month for 6 months with leading banks and cards. Nothing else changes in your quotation.`,
          automationKey: "S5",
          sentBy: by,
        });
        actions.push("Financing offer sent");
        break;
      case "revised_proposal":
        await generateProposal(ctx, dealId);
        await sendQuote(ctx, dealId, by);
        actions.push("Revised proposal sent");
        break;
      case "decision_maker": {
        const dm = sh.find((x) => x.influence === "decision_maker" && !x.contacted);
        if (dm) {
          await db.update(schema.stakeholders).set({ contacted: true }).where(eq(schema.stakeholders.id, dm.id));
          await logActivity(ctx, { customerId: c.id, team: "sales", type: "call", title: `Decision maker called: ${dm.name} (${dm.role})`, detail: `Logged by ${by}`, automationKey: "S5" });
          actions.push(`Call with ${dm.name} logged`);
        } else {
          await db.insert(schema.stakeholders).values({ dealId, name: "Owner / Director (to be confirmed)", role: "owner", influence: "decision_maker", createdAt: ctx.now });
          await logActivity(ctx, { customerId: c.id, team: "sales", type: "task", title: "Decision maker to be identified and called", detail: `Task created for ${by}`, automationKey: "S5" });
          actions.push("Decision-maker added to stakeholders, call task created");
        }
        break;
      }
      case "recommend":
        await changeStage(ctx, dealId, "recommendation", by);
        actions.push("Recommended bundle shared");
        break;
      case "needs_call":
        await changeStage(ctx, dealId, "needs", by);
        actions.push("Moved to need assessment");
        break;
      case "advance": {
        const order: Stage[] = ["contact", "needs", "recommendation", "site_visit", "proposal", "negotiation", "won"];
        const next = order[Math.min(order.indexOf(d.stage as Stage) + 1, order.length - 1)];
        await changeStage(ctx, dealId, next, by);
        actions.push(`Moved to ${STAGE_LABEL[next]}`);
        break;
      }
      case "hold":
        actions.push("Selling paused until the service issue is resolved");
        break;
    }
  }
  await db.update(schema.deals).set({ nbaStatus: accept ? "accepted" : "overridden", lastContactAt: ctx.now }).where(eq(schema.deals.id, dealId));
  await recordRun(ctx, {
    key: "S5",
    customerId: c.id,
    trigger: "Rep decision on recommendation",
    conditions: [{ label: "Recommendation", passed: true, value: d.nextBestAction ?? "—" }],
    actions: accept ? actions : [`Overridden: ${note || "no reason given"}`],
    humanStep: `${accept ? "Accepted" : "Overridden"} by ${by}`,
    outcome: "executed",
  });
  await logActivity(ctx, {
    customerId: c.id,
    team: "sales",
    type: "nba",
    title: `Next-best action ${accept ? "accepted" : "overridden"}: ${d.nextBestAction}`,
    detail: note,
    automationKey: "S5",
  });
  await refreshDeal(ctx, dealId);
}

/** S3 + S4 — daily cadence and pipeline refresh. */
export async function salesDaily(ctx: Ctx) {
  const open = await db.select().from(schema.deals).where(notInArray(schema.deals.stage, ["won", "lost"]));
  const customers = await db.select().from(schema.customers).where(inArray(schema.customers.id, open.length ? open.map((d) => d.customerId) : [0]));
  const cmap = new Map(customers.map((c) => [c.id, c]));
  const reps = await db.select().from(schema.reps);
  const rmap = new Map(reps.map((r) => [r.id, r]));
  const shAll = open.length ? await db.select().from(schema.stakeholders).where(inArray(schema.stakeholders.dealId, open.map((d) => d.id))) : [];
  const shMap = new Map<number, StakeholderRow[]>();
  for (const x of shAll) shMap.set(x.dealId, [...(shMap.get(x.dealId) ?? []), x]);
  const s3On = ctx.mode === "onesphere" && (await isEnabled("S3"));
  const guardOn = ctx.mode === "onesphere" && (s3On || (await isEnabled("S5")));
  const guard: ContactGuard = guardOn ? await loadContactGuard(ctx) : () => ({ defer: false, reason: "" });
  let reminders = 0;
  for (const d of open) {
    const c = cmap.get(d.customerId);
    if (!c) continue;
    if (s3On) {
      const contactedRecently = d.lastContactAt && ctx.now.getTime() - d.lastContactAt.getTime() < 2 * DAY;
      const first = c.name.split(" ")[0];
      if (d.quoteSentAt && ctx.now.getTime() - d.quoteSentAt.getTime() >= 3 * DAY && (await once(`s3-q3-${d.id}-${d.quoteSentAt.getTime()}`))) {
        if (c.serviceHold) {
          await recordRun(ctx, { key: "S3", customerId: c.id, trigger: "Quote unanswered 3 days", conditions: [{ label: "Service hold", passed: true, value: c.serviceHoldReason ?? "" }], actions: ["Reminder suppressed — service issue first"], outcome: "suppressed" });
        } else if (guard(c.id).defer) {
          await recordRun(ctx, { key: "S3", customerId: c.id, trigger: "Quote unanswered 3 days", conditions: [{ label: "Global contact guard", passed: true, value: guard(c.id).reason }], actions: [guard(c.id).reason], outcome: "suppressed" });
          await logActivity(ctx, { customerId: c.id, team: "sales", type: "suppressed", title: guard(c.id).reason, detail: "Quote reminder held for a day", automationKey: "S3" });
        } else if (!contactedRecently) {
          await sendMessage(ctx, {
            customerId: c.id,
            channel: "email",
            subject: "Any questions about your HomeSphere proposal?",
            body: `We shared your proposal for ${d.recommendedBundle ?? d.title} a few days ago. If anything is unclear — products, installation or payment options — just reply and ${rmap.get(d.repId ?? 0)?.name ?? "your consultant"} will help.`,
            automationKey: "S3",
          });
          await recordRun(ctx, {
            key: "S3",
            customerId: c.id,
            trigger: "Daily check: quote unanswered",
            conditions: [
              { label: "Quote unanswered ≥ 3 days", passed: true },
              { label: "Contacted in last 48 h", passed: false },
              { label: "Service hold", passed: false },
            ],
            actions: ["Helpful reminder email sent", `Call task for ${rmap.get(d.repId ?? 0)?.name ?? "rep"}`],
            humanStep: "Rep decides whether to call",
            outcome: "executed",
          });
          reminders++;
        }
      }
      if (d.quoteExpiresAt) {
        const left = (d.quoteExpiresAt.getTime() - ctx.now.getTime()) / DAY;
        if (left >= 0 && left <= 2 && !c.serviceHold && !guard(c.id).defer && (await once(`s3-exp-${d.id}-${d.quoteExpiresAt.getTime()}`))) {
          await sendMessage(ctx, {
            customerId: c.id,
            channel: "whatsapp",
            body: `Hi ${first}, your HomeSphere quotation expires in ${Math.max(1, Math.ceil(left))} day(s). Reply EXTEND if you need more time, or BOOK to schedule installation.`,
            automationKey: "S3",
          });
          await recordRun(ctx, { key: "S3", customerId: c.id, trigger: "Daily check: quote expiring", conditions: [{ label: "Expires within 2 days", passed: true, value: `${Math.ceil(left)} day(s)` }], actions: ["Expiry reminder sent on WhatsApp"], outcome: "executed" });
          reminders++;
        }
      }
      const silent = Math.floor((ctx.now.getTime() - (d.lastContactAt ?? d.createdAt).getTime()) / DAY);
      if (silent >= 10 && (await once(`s3-silent-${d.id}-${silent >= 14 ? 14 : 10}`))) {
        const toManager = silent >= 14;
        await notify(ctx, {
          team: toManager ? "manager" : "sales",
          title: toManager ? "Opportunity untouched 14+ days" : "No contact for 10 days",
          body: `${d.title} (${inr(d.value)}) · ${rmap.get(d.repId ?? 0)?.name ?? "Unassigned"}`,
          severity: "warning",
          link: `/sales/deals/${d.id}`,
        });
        await recordRun(ctx, {
          key: "S3",
          customerId: c.id,
          trigger: "Daily check: no contact",
          conditions: [{ label: toManager ? "No contact ≥ 14 days" : "No contact ≥ 10 days", passed: true, value: `${silent} days` }],
          actions: [toManager ? "Escalated to sales manager" : "Rep alerted"],
          humanStep: toManager ? "Manager reviews the opportunity" : "Rep follows up",
          outcome: "executed",
        });
      }
    }
    await refreshDealWith(ctx, d, c, shMap.get(d.id) ?? [], guardOn ? guard : undefined);
  }
  if (ctx.mode === "onesphere" && open.length) {
    await recordRun(ctx, {
      key: "S4",
      trigger: "Daily pipeline run",
      conditions: [{ label: "Open opportunities", passed: true, value: String(open.length) }],
      actions: ["Win probabilities recalculated", "Stalled deals flagged", "Top 5 lists refreshed for every rep"],
      outcome: "executed",
    });
  }
  return reminders;
}

export async function reassignDeal(ctx: Ctx, dealId: number, by: string, reason = `Manager override by ${by}`) {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  if (!d) return null;
  const [lead] = d.leadId ? await db.select().from(schema.leads).where(eq(schema.leads.id, d.leadId)) : [];
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
  const reps = (await repsWithLoad()).filter((r) => r.id !== d.repId);
  const res = allocateRep({ segment: c.segment, value: d.value, city: c.city, interest: lead?.productInterest ?? "camera", propertyType: c.propertyType }, reps);
  if (!res) return null;
  await db.update(schema.deals).set({ repId: res.rep.id }).where(eq(schema.deals.id, dealId));
  if (d.leadId) await db.update(schema.leads).set({ assignedRepId: res.rep.id }).where(eq(schema.leads.id, d.leadId));
  await logActivity(ctx, { customerId: c.id, team: "sales", type: "allocation", title: `Reassigned to ${res.rep.name}`, detail: reason, automationKey: "S1" });
  return res.rep;
}

/** S1 — speed to lead: alert the rep at the first-contact deadline, reassign at 2× the deadline. Bulk, hourly. */
export async function checkFirstContact(ctx: Ctx) {
  const pending = await db
    .select()
    .from(schema.deals)
    .where(and(isNull(schema.deals.firstContactAt), isNotNull(schema.deals.firstContactDueAt), notInArray(schema.deals.stage, ["won", "lost"])));
  if (!pending.length) return { alerted: 0, reassigned: 0 };
  if (ctx.mode === "legacy" || !(await isEnabled("S1"))) return { alerted: 0, reassigned: 0 };
  const reps = new Map((await db.select().from(schema.reps)).map((r) => [r.id, r]));
  let alerted = 0;
  let reassigned = 0;
  for (const d of pending) {
    const status = firstContactStatus(d, ctx.now);
    const repName = reps.get(d.repId ?? 0)?.name ?? "Unassigned";
    if (status === "alert" && (await once(`s1-fc-alert-${d.id}`))) {
      await notify(ctx, { team: "sales", title: "First contact due now", body: `${d.title} · ${repName} — call the customer now`, severity: "warning", link: `/sales/deals/${d.id}` });
      await recordRun(ctx, { key: "S1", customerId: d.customerId, trigger: "First-contact deadline reached", conditions: [{ label: "No call, quote or message logged", passed: true }], actions: [`${repName} alerted`], humanStep: "Rep calls the customer", outcome: "executed" });
      alerted++;
    }
    if (status === "reassign" && (await once(`s1-fc-reassign-${d.id}`))) {
      const reason = "Reassigned: no first contact within SLA";
      const to = await reassignDeal(ctx, d.id, "S1 automation", reason);
      await notify(ctx, { team: "manager", title: "Lead reassigned — no first contact", body: `${d.title}: ${repName} → ${to?.name ?? "no rep free"}`, severity: "critical", link: `/sales/deals/${d.id}` });
      await recordRun(ctx, {
        key: "S1",
        customerId: d.customerId,
        trigger: "2× first-contact SLA passed",
        conditions: [{ label: "Hours since hand-off", passed: true, value: `${Math.round((ctx.now.getTime() - d.createdAt.getTime()) / 3600_000)} h` }],
        actions: [reason, `${repName} → ${to?.name ?? "—"}`, "Sales manager notified"],
        humanStep: "Manager can override the reassignment",
        outcome: "executed",
      });
      reassigned++;
    }
  }
  return { alerted, reassigned };
}

/** Stakeholder map on a deal (S5 uses it for the "call the decision maker" rule). */
export async function addStakeholder(ctx: Ctx, dealId: number, v: { name: string; role: StakeholderRow["role"]; influence: StakeholderRow["influence"] }, by: string) {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  if (!d) throw new Error("Deal not found");
  await db.insert(schema.stakeholders).values({ dealId, ...v, createdAt: ctx.now });
  await logActivity(ctx, { customerId: d.customerId, team: "sales", type: "stakeholder", title: `Stakeholder added: ${v.name} (${v.role}, ${v.influence.replace("_", " ")})`, detail: `By ${by}`, automationKey: "S5" });
  await refreshDeal(ctx, dealId);
}

export async function markStakeholderContacted(ctx: Ctx, id: number, by: string) {
  const [x] = await db.select().from(schema.stakeholders).where(eq(schema.stakeholders.id, id));
  if (!x) throw new Error("Stakeholder not found");
  await db.update(schema.stakeholders).set({ contacted: true }).where(eq(schema.stakeholders.id, id));
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, x.dealId));
  await db.update(schema.deals).set({ lastContactAt: ctx.now, firstContactAt: d.firstContactAt ?? ctx.now }).where(eq(schema.deals.id, d.id));
  await logActivity(ctx, { customerId: d.customerId, team: "sales", type: "call", title: `Contacted ${x.name} (${x.role})`, detail: `By ${by}`, automationKey: "S5" });
  await refreshDeal(ctx, d.id);
}

/** Site assessment notes and special instructions — they travel to the installer in the handover pack. */
export async function saveSiteNotes(ctx: Ctx, dealId: number, siteNotes: string, specialInstructions: string, by: string) {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  await db.update(schema.deals).set({ siteNotes, specialInstructions }).where(eq(schema.deals.id, dealId));
  await logActivity(ctx, { customerId: d.customerId, team: "sales", type: "note", title: "Site assessment notes updated", detail: `${siteNotes}${specialInstructions ? `\nSpecial instructions: ${specialInstructions}` : ""}\nBy ${by}` });
}

/** Residential society — flats × per-flat kit price, volume discount up to 10% without approval. */
export async function societyBulkQuote(ctx: Ctx, dealId: number, flats: number, perFlat: number, by: string) {
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, dealId));
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
  const q = societyQuote(flats, perFlat);
  const rec = recommendBundle({ segment: c.segment, interest: "camera", owned: c.products, propertyType: c.propertyType, value: q.gross, flats });
  await db
    .update(schema.deals)
    .set({ societyFlats: flats, perFlatPrice: perFlat, value: q.gross, discountPct: q.discountPct, discountStatus: q.discountPct ? "approved" : null, recommendedBundle: rec.bundle, bundleWhy: rec.why, amcIncluded: rec.amc, lastContactAt: ctx.now, firstContactAt: d.firstContactAt ?? ctx.now })
    .where(eq(schema.deals.id, dealId));
  await recordRun(ctx, {
    key: "S2",
    customerId: c.id,
    trigger: "Society bulk quote",
    conditions: [
      { label: "Residential society", passed: isSociety(c.propertyType), value: c.businessName ?? c.propertyType },
      { label: "Flats", passed: true, value: String(flats) },
      { label: "Volume discount ≤ 10% → no approval", passed: true, value: `${q.discountPct}%` },
    ],
    actions: [`${flats} × ${inr(perFlat)} = ${inr(q.gross)}`, `Volume discount ${q.discountPct}% → ${inr(q.net)}`, ...(rec.amc ? [`AMC ${inr(rec.amcFee)}/year offered`] : [])],
    humanStep: `Quote prepared by ${by}`,
    outcome: "executed",
  });
  await logActivity(ctx, { customerId: c.id, team: "sales", type: "quote", title: `Society bulk quote: ${flats} flats → ${inr(q.net)}`, detail: `${inr(perFlat)} per flat, ${q.discountPct}% volume discount (no approval needed)`, automationKey: "S2" });
  await refreshDeal(ctx, dealId);
  return q;
}
