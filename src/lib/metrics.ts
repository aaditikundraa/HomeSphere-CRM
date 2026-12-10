/**
 * Success metrics (brief §9) measured live from the CRM's own records, split by the mode a record
 * was created in (legacy = before, onesphere = after). Seeded history has no mode and is excluded,
 * so only activity generated in the app is compared.
 */
import { db, schema } from "@/db";
import { eq } from "drizzle-orm";
import { DAY, getCtx, setSetting, clearFlagCache, withBatch } from "./core";
import { ticketPriority } from "./engine/scoring";

export type Mode = "legacy" | "onesphere";

export type RawMetrics = {
  leads: number;
  sentToSales: number;
  rejectedBySales: number;
  medianFirstContactH: number | null;
  firstContactMeasured: number;
  campaignMsgs: number;
  personalised: number;
  suppressedByReason: Record<string, number>;
  bigDeals: number;
  bigDealsEnterprise: number;
  repLoadStd: number;
  quotesOlder7: number;
  quotesNoFollowUp: number;
  newContacts: number;
  duplicates48h: number;
  openDeals: number;
  completeness: number;
  stalled: number;
  nbaAccepted: number;
  nbaOverridden: number;
  winAccepted: number | null;
  winOverridden: number | null;
  tickets: number;
  p1MedianFirstResponseMin: number | null;
  slaMet: Record<"P1" | "P2" | "P3" | "P4", { met: number; total: number }>;
  proactive: number;
  chats: number;
  chatsContained: number;
  missedVisits: number;
  rescheduled24h: number;
  complaints: number;
  complaintsAlerted: number;
  complaintToAlertMedianMin: number | null;
  holds: number;
  blockedDuringHold: number;
  highChurn: number;
  customers: number;
  retentionActions: number;
  gateBlocked: number;
  careActive: number;
  careEver: number;
};

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const std = (xs: number[]) => {
  if (!xs.length) return 0;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
};

/** Bulk-loads everything once (≈ 15 queries) and computes the raw KPIs for one mode. */
/** Every table the metrics read, loaded once (11 queries) and shared by both modes. */
async function loadMetricData() {
  const [leads, deals, reps, tickets, customers, devices, appts, comms, runs, campaigns, approvals] = await Promise.all([
    db.select().from(schema.leads),
    db.select().from(schema.deals),
    db.select().from(schema.reps),
    db.select().from(schema.tickets),
    db.select().from(schema.customers),
    db.select().from(schema.devices),
    db.select().from(schema.appointments),
    db.select().from(schema.communications),
    db.select().from(schema.automationRuns),
    db.select().from(schema.campaigns),
    db.select().from(schema.approvals),
  ]);
  return { leads, deals, reps, tickets, customers, devices, appts, comms, runs, campaigns, approvals };
}
type MetricData = Awaited<ReturnType<typeof loadMetricData>>;

export async function computeRaw(mode: Mode, now?: Date, data?: MetricData): Promise<RawMetrics> {
  const at = now ?? (await getCtx()).now;
  const all = data ?? (await loadMetricData());
  const byMode = <T extends { mode: string | null }>(rows: T[]) => rows.filter((r) => r.mode === mode);
  const { deals, reps, tickets, customers, devices, approvals } = all;
  const [leads, appts, comms, runs, campaigns] = [byMode(all.leads), byMode(all.appts), byMode(all.comms), byMode(all.runs), byMode(all.campaigns)];
  const md = deals.filter((d) => d.mode === mode);
  const mt = tickets.filter((t) => t.mode === mode);
  const repMap = new Map(reps.map((r) => [r.id, r]));
  const cMap = new Map(customers.map((c) => [c.id, c]));

  // M1 / M4 / M5
  const leadIdsWithDeal = new Set(md.map((d) => d.leadId).filter(Boolean) as number[]);
  const sentToSales = leads.filter((l) => leadIdsWithDeal.has(l.id)).length;
  const rejectedBySales = leads.filter((l) => leadIdsWithDeal.has(l.id) && l.stage === "rejected").length;
  const fc = md.filter((d) => d.firstContactAt).map((d) => (d.firstContactAt!.getTime() - d.createdAt.getTime()) / 3600_000);

  // M3
  const m3 = comms.filter((c) => c.automationKey === "M3");
  const suppressedByReason: Record<string, number> = {};
  for (const c of m3.filter((c) => c.status === "suppressed" || c.status === "blocked")) {
    const r = (c.statusNote ?? "Other").replace(/\s*\(.*\)$/, "").replace(/:\s*Ticket #\d+.*$/, "").replace(/:\s*\d+ messages.*$/, "");
    suppressedByReason[r] = (suppressedByReason[r] ?? 0) + 1;
  }
  const campaignMsgs = campaigns.reduce((a, c) => a + c.sentCount, 0);
  const personalised = campaigns.reduce((a, c) => a + c.personalisedCount, 0);

  // S1
  const big = md.filter((d) => d.value >= 200000);
  const sellers = reps.filter((r) => r.role !== "consultant");
  const openMd = md.filter((d) => d.stage !== "won" && d.stage !== "lost");
  const loads = sellers.map((r) => openMd.filter((d) => d.repId === r.id).length);

  // S3 — quotes without follow-up, duplicate contacts
  const outbound = comms.filter((c) => c.direction === "outbound" && c.status !== "suppressed" && c.status !== "blocked");
  const quoted = md.filter((d) => d.quoteSentAt && at.getTime() - d.quoteSentAt.getTime() >= 7 * DAY);
  const quotesNoFollowUp = quoted.filter((d) => {
    const after = d.quoteSentAt!.getTime() + 3600_000;
    const followed = outbound.some((c) => c.customerId === d.customerId && c.createdAt.getTime() > after) || (d.lastContactAt && d.lastContactAt.getTime() > after);
    return !followed;
  }).length;
  const newCustomerIds = new Set(leads.map((l) => l.customerId));
  const fresh = customers.filter((c) => newCustomerIds.has(c.id));
  let duplicates48h = 0;
  for (const c of fresh) {
    const twin = customers.find((o) => o.id !== c.id && (o.email === c.email || o.phone === c.phone) && o.createdAt.getTime() <= c.createdAt.getTime() && c.createdAt.getTime() - o.createdAt.getTime() <= 2 * DAY && o.id < c.id);
    if (twin) duplicates48h++;
  }

  // S4
  const checks = (d: (typeof md)[number]) => [d.value > 0, !!d.expectedClose, !!d.recommendedBundle, !!d.lastContactAt, !!d.firstContactAt, !!d.nextBestAction || d.stage === "won" || d.stage === "lost", d.bundleWhy.length > 0];
  const completeness = md.length ? md.reduce((a, d) => a + checks(d).filter(Boolean).length / checks(d).length, 0) / md.length : 0;

  // S5 — recommendations exist only in One HomeSphere; win rates use every closed deal with a recorded decision
  const withNba = deals.filter((d) => (d.mode === mode || (mode === "onesphere" && d.mode == null)) && (d.nbaStatus === "accepted" || d.nbaStatus === "overridden"));
  const closed = withNba.filter((d) => d.stage === "won" || d.stage === "lost");
  const rate = (xs: typeof closed) => (xs.length ? xs.filter((d) => d.stage === "won").length / xs.length : null);

  // V1
  const p1: number[] = [];
  const slaMet: RawMetrics["slaMet"] = { P1: { met: 0, total: 0 }, P2: { met: 0, total: 0 }, P3: { met: 0, total: 0 }, P4: { met: 0, total: 0 } };
  for (const t of mt) {
    // Judge every ticket against the priority One HomeSphere would give it, so both modes face the same targets.
    const c = cMap.get(t.customerId);
    if (!c) continue;
    const truth = ticketPriority({
      category: t.category,
      segment: c.segment,
      lifetimeValue: c.lifetimeValue,
      deviceCount: devices.filter((d) => d.customerId === c.id).length,
      createdAt: new Date(t.createdAt.getTime() + 5.5 * 3600_000),
      complaints30: tickets.filter((x) => x.customerId === c.id && x.isComplaint && x.id !== t.id && Math.abs(x.createdAt.getTime() - t.createdAt.getTime()) <= 30 * DAY).length,
      sentiment: (t.sentiment as "neutral") ?? "neutral",
      entitlement: c.entitlement,
    });
    if (truth.priority === "P1" && t.firstResponseAt) p1.push((t.firstResponseAt.getTime() - t.createdAt.getTime()) / 60_000);
    const due = t.createdAt.getTime() + truth.slaHours * 3600_000;
    const done = t.resolvedAt?.getTime();
    if (done == null && at.getTime() < due) continue; // still within target — undecided
    slaMet[truth.priority].total++;
    if (done != null && done <= due) slaMet[truth.priority].met++;
  }

  // V2
  const chatRuns = runs.filter((r) => r.automationKey === "V2" && r.triggerEvent === "Chat message");
  const contained = chatRuns.filter((r) => r.actions.some((a) => a.startsWith("Resolved by self-service") || a.startsWith("Answered and created"))).length;

  // V3
  const missed = appts.filter((a) => a.status === "missed").length;
  const rescheduled24h = appts.filter((a) => a.rescheduledFromId).length;

  // V4
  const complaintsT = mt.filter((t) => t.isComplaint);
  const alerts = approvals.filter((a) => a.kind === "escalation_call");
  const alertMins: number[] = [];
  for (const t of complaintsT) {
    const a = alerts.find((x) => x.customerId === t.customerId && x.createdAt.getTime() >= t.createdAt.getTime() - 60_000);
    if (a) alertMins.push(Math.max(0, (a.createdAt.getTime() - t.createdAt.getTime()) / 60_000));
  }
  const holds = new Set(runs.filter((r) => r.automationKey === "V4" && r.actions.some((a) => /hold on/i.test(a) || /service hold/i.test(a)) && r.outcome !== "skipped").map((r) => r.customerId)).size;
  const blockedDuringHold = comms.filter((c) => (c.status === "suppressed" || c.status === "blocked") && /hold|complaint/i.test(c.statusNote ?? "")).length;

  // V5
  const live = customers.filter((c) => c.status === "customer");
  const retentionActions = runs.filter((r) => r.automationKey === "V5" && r.triggerEvent === "Daily churn scoring").length;
  const gateBlocked = runs.filter((r) => r.automationKey === "V5" && r.outcome === "suppressed" && r.actions.some((a) => /health gate/i.test(a))).length;

  return {
    leads: leads.length,
    sentToSales,
    rejectedBySales,
    medianFirstContactH: median(fc),
    firstContactMeasured: fc.length,
    campaignMsgs,
    personalised,
    suppressedByReason,
    bigDeals: big.length,
    bigDealsEnterprise: big.filter((d) => repMap.get(d.repId ?? 0)?.role === "enterprise").length,
    repLoadStd: std(loads),
    quotesOlder7: quoted.length,
    quotesNoFollowUp,
    newContacts: fresh.length,
    duplicates48h,
    openDeals: openMd.length,
    completeness,
    stalled: openMd.filter((d) => d.stalled).length,
    nbaAccepted: withNba.filter((d) => d.nbaStatus === "accepted").length,
    nbaOverridden: withNba.filter((d) => d.nbaStatus === "overridden").length,
    winAccepted: rate(closed.filter((d) => d.nbaStatus === "accepted")),
    winOverridden: rate(closed.filter((d) => d.nbaStatus === "overridden")),
    tickets: mt.length,
    p1MedianFirstResponseMin: median(p1),
    slaMet,
    proactive: mt.filter((t) => t.channel === "Device telemetry").length,
    chats: chatRuns.length,
    chatsContained: contained,
    missedVisits: missed,
    rescheduled24h,
    complaints: complaintsT.length,
    complaintsAlerted: alertMins.length,
    complaintToAlertMedianMin: median(alertMins),
    holds,
    blockedDuringHold,
    highChurn: live.filter((c) => c.churnScore >= 50).length,
    customers: live.length,
    retentionActions,
    gateBlocked,
    careActive: live.filter((c) => c.careStatus === "active").length,
    careEver: live.filter((c) => c.careStatus !== "none").length,
  };
}

/* ───────── Presentation ───────── */

export type MetricRow = { label: string; legacy: string; onesphere: string; better?: "higher" | "lower"; lv?: number | null; ov?: number | null; note?: string };
export type MetricSection = { key: string; title: string; automations: string[]; rows: MetricRow[] };

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "—");
const pv = (n: number, d: number) => (d ? n / d : null);
const hrs = (h: number | null) => (h == null ? "—" : h < 1 ? `${Math.round(h * 60)} min` : `${h.toFixed(1)} h`);
const mins = (m: number | null) => (m == null ? "—" : m < 60 ? `${Math.round(m)} min` : `${(m / 60).toFixed(1)} h`);

export function sections(L: RawMetrics, O: RawMetrics): MetricSection[] {
  const row = (label: string, l: string, o: string, better?: "higher" | "lower", lv?: number | null, ov?: number | null, note?: string): MetricRow => ({ label, legacy: l, onesphere: o, better, lv, ov, note });
  const sla = (p: "P1" | "P2" | "P3" | "P4") => row(`SLA met — ${p}`, pct(L.slaMet[p].met, L.slaMet[p].total), pct(O.slaMet[p].met, O.slaMet[p].total), "higher", pv(L.slaMet[p].met, L.slaMet[p].total), pv(O.slaMet[p].met, O.slaMet[p].total), `${L.slaMet[p].total} vs ${O.slaMet[p].total} tickets decided`);
  const reasons = [...new Set([...Object.keys(L.suppressedByReason), ...Object.keys(O.suppressedByReason)])];
  return [
    {
      key: "M1/M4/M5",
      title: "Lead qualification & hand-off",
      automations: ["M1", "M4", "M5"],
      rows: [
        row("Share of leads sent to Sales (MQL rate)", pct(L.sentToSales, L.leads), pct(O.sentToSales, O.leads), undefined, pv(L.sentToSales, L.leads), pv(O.sentToSales, O.leads), "Legacy sends every enquiry, unqualified"),
        row("MQL acceptance rate (not rejected by Sales)", pct(L.sentToSales - L.rejectedBySales, L.sentToSales), pct(O.sentToSales - O.rejectedBySales, O.sentToSales), "higher", pv(L.sentToSales - L.rejectedBySales, L.sentToSales), pv(O.sentToSales - O.rejectedBySales, O.sentToSales)),
        row("Median time from hand-off to first contact", hrs(L.medianFirstContactH), hrs(O.medianFirstContactH), "lower", L.medianFirstContactH, O.medianFirstContactH, `${L.firstContactMeasured} vs ${O.firstContactMeasured} deals contacted`),
      ],
    },
    {
      key: "M3",
      title: "Campaigns",
      automations: ["M3"],
      rows: [
        row("Campaign messages personalised", pct(L.personalised, L.campaignMsgs), pct(O.personalised, O.campaignMsgs), "higher", pv(L.personalised, L.campaignMsgs), pv(O.personalised, O.campaignMsgs)),
        ...reasons.map((r) => row(`Suppressed: ${r}`, String(L.suppressedByReason[r] ?? 0), String(O.suppressedByReason[r] ?? 0), undefined)),
      ],
    },
    {
      key: "S1",
      title: "Allocation",
      automations: ["S1"],
      rows: [
        row("Deals ≥ ₹2 L handled by enterprise reps", pct(L.bigDealsEnterprise, L.bigDeals), pct(O.bigDealsEnterprise, O.bigDeals), "higher", pv(L.bigDealsEnterprise, L.bigDeals), pv(O.bigDealsEnterprise, O.bigDeals)),
        row("Rep load imbalance (std-dev of open deals)", L.repLoadStd.toFixed(2), O.repLoadStd.toFixed(2), "lower", L.repLoadStd, O.repLoadStd),
      ],
    },
    {
      key: "S3",
      title: "Follow-up cadence",
      automations: ["S3"],
      rows: [
        row("Quotes with no follow-up after 7 days", `${L.quotesNoFollowUp} of ${L.quotesOlder7}`, `${O.quotesNoFollowUp} of ${O.quotesOlder7}`, "lower", pv(L.quotesNoFollowUp, L.quotesOlder7), pv(O.quotesNoFollowUp, O.quotesOlder7)),
        row("Duplicate contacts created within 48 h", `${L.duplicates48h} of ${L.newContacts}`, `${O.duplicates48h} of ${O.newContacts}`, "lower", pv(L.duplicates48h, L.newContacts), pv(O.duplicates48h, O.newContacts)),
      ],
    },
    {
      key: "S4",
      title: "Pipeline hygiene",
      automations: ["S4"],
      rows: [
        row("CRM completeness (7 key fields per deal)", `${Math.round(L.completeness * 100)}%`, `${Math.round(O.completeness * 100)}%`, "higher", L.completeness, O.completeness),
        row("Stalled open deals (over the stage norm)", `${L.stalled} of ${L.openDeals}`, `${O.stalled} of ${O.openDeals}`, "lower", pv(L.stalled, L.openDeals), pv(O.stalled, O.openDeals), "Simulated reps don't progress deals past the first steps, so most become stalled in both modes. One HomeSphere flags them; legacy does not"),
      ],
    },
    {
      key: "S5",
      title: "Next-best action",
      automations: ["S5"],
      rows: [
        row("Recommendation acceptance rate", L.nbaAccepted + L.nbaOverridden ? pct(L.nbaAccepted, L.nbaAccepted + L.nbaOverridden) : "no recommendations", pct(O.nbaAccepted, O.nbaAccepted + O.nbaOverridden), "higher", pv(L.nbaAccepted, L.nbaAccepted + L.nbaOverridden), pv(O.nbaAccepted, O.nbaAccepted + O.nbaOverridden)),
        row("Win rate when accepted", L.winAccepted == null ? "—" : `${Math.round(L.winAccepted * 100)}%`, O.winAccepted == null ? "—" : `${Math.round(O.winAccepted * 100)}%`, undefined, L.winAccepted, O.winAccepted, "Includes seeded deal history"),
        row("Win rate when overridden", L.winOverridden == null ? "—" : `${Math.round(L.winOverridden * 100)}%`, O.winOverridden == null ? "—" : `${Math.round(O.winOverridden * 100)}%`, undefined, L.winOverridden, O.winOverridden),
      ],
    },
    {
      key: "V1",
      title: "Ticket prioritisation",
      automations: ["V1"],
      rows: [
        row("P1 median time to first response", mins(L.p1MedianFirstResponseMin), mins(O.p1MedianFirstResponseMin), "lower", L.p1MedianFirstResponseMin, O.p1MedianFirstResponseMin, "Judged against the priority One HomeSphere would assign; One HomeSphere acknowledges instantly with a named agent"),
        sla("P1"),
        sla("P2"),
        sla("P3"),
        sla("P4"),
        row("Proactive tickets (from telemetry)", pct(L.proactive, L.tickets), pct(O.proactive, O.tickets), "higher", pv(L.proactive, L.tickets), pv(O.proactive, O.tickets)),
      ],
    },
    {
      key: "V2",
      title: "Chatbot",
      automations: ["V2"],
      rows: [row("Bot containment rate", pct(L.chatsContained, L.chats), pct(O.chatsContained, O.chats), "higher", pv(L.chatsContained, L.chats), pv(O.chatsContained, O.chats))],
    },
    {
      key: "V3",
      title: "Field visits",
      automations: ["V3"],
      rows: [
        row("Missed visits", String(L.missedVisits), String(O.missedVisits), undefined),
        row("Rebooked within 24 h of a miss", pct(L.rescheduled24h, L.missedVisits), pct(O.rescheduled24h, O.missedVisits), "higher", pv(L.rescheduled24h, L.missedVisits), pv(O.rescheduled24h, O.missedVisits)),
      ],
    },
    {
      key: "V4",
      title: "Complaints & holds",
      automations: ["V4"],
      rows: [
        row("Complaints alerted to a senior manager", `${L.complaintsAlerted} of ${L.complaints}`, `${O.complaintsAlerted} of ${O.complaints}`, "higher", pv(L.complaintsAlerted, L.complaints), pv(O.complaintsAlerted, O.complaints)),
        row("Median time from complaint to senior alert", L.complaintsAlerted ? mins(L.complaintToAlertMedianMin) : "never", mins(O.complaintToAlertMedianMin), "lower", L.complaintToAlertMedianMin, O.complaintToAlertMedianMin),
        row("Customers put on service hold", String(L.holds), String(O.holds), undefined),
        row("Messages blocked during holds", String(L.blockedDuringHold), String(O.blockedDuringHold), undefined),
      ],
    },
    {
      key: "V5",
      title: "Retention & growth",
      automations: ["V5"],
      rows: [
        row("High-churn customers (score ≥ 50)", `${L.highChurn} of ${L.customers}`, `${O.highChurn} of ${O.customers}`, "lower", pv(L.highChurn, L.customers), pv(O.highChurn, O.customers), "Current book"),
        row("Retention actions taken", String(L.retentionActions), String(O.retentionActions), "higher", L.retentionActions, O.retentionActions),
        row("Offers blocked by the health gate", String(L.gateBlocked), String(O.gateBlocked), undefined),
        row("Care renewal rate (active ÷ ever had Care)", pct(L.careActive, L.careEver), pct(O.careActive, O.careEver), "higher", pv(L.careActive, L.careEver), pv(O.careActive, O.careEver), "Current book"),
      ],
    },
  ];
}

/** Brief-scale volumes. */
export const SCALE = { customers: 85_000, enquiriesPerMonth: 18_000, serviceInteractionsPerMonth: 22_000 };

export type Projection = { label: string; value: string; basis: string };

/** "What this would mean at HomeSphere scale" — every line is an estimate from demo data. */
export function projections(L: RawMetrics, O: RawMetrics): Projection[] {
  const out: Projection[] = [];
  const r = (n: number) => Math.round(n).toLocaleString("en-IN");
  const dupL = pv(L.duplicates48h, L.newContacts);
  const dupO = pv(O.duplicates48h, O.newContacts);
  if (dupL != null && dupO != null) out.push({ label: "Duplicate contacts avoided per month", value: r(Math.max(0, dupL - dupO) * SCALE.enquiriesPerMonth), basis: `(${Math.round(dupL * 100)}% − ${Math.round(dupO * 100)}%) × ${r(SCALE.enquiriesPerMonth)} enquiries` });
  const sentL = pv(L.sentToSales, L.leads);
  const sentO = pv(O.sentToSales, O.leads);
  if (sentL != null && sentO != null) out.push({ label: "Unqualified leads kept off reps' desks per month", value: r(Math.max(0, sentL - sentO) * SCALE.enquiriesPerMonth), basis: `(${Math.round(sentL * 100)}% − ${Math.round(sentO * 100)}%) × ${r(SCALE.enquiriesPerMonth)} enquiries; nurtured by Marketing instead` });
  if (L.medianFirstContactH != null && O.medianFirstContactH != null) out.push({ label: "Faster first contact (median)", value: `${hrs(L.medianFirstContactH)} → ${hrs(O.medianFirstContactH)}`, basis: "Same rep capacity, worked in SLA order instead of arrival order" });
  const cont = pv(O.chatsContained, O.chats);
  if (cont != null) out.push({ label: "Service interactions handled without an agent per month", value: r(cont * SCALE.serviceInteractionsPerMonth * 0.4), basis: `${Math.round(cont * 100)}% containment × 40% of ${r(SCALE.serviceInteractionsPerMonth)} interactions that arrive by chat (assumption)` });
  const p1L = pv(L.slaMet.P1.met, L.slaMet.P1.total);
  const p1O = pv(O.slaMet.P1.met, O.slaMet.P1.total);
  if (p1L != null && p1O != null) out.push({ label: "Urgent (P1) tickets resolved within SLA", value: `${Math.round(p1L * 100)}% → ${Math.round(p1O * 100)}%`, basis: "Same agent capacity, queue ordered by urgency and relationship" });
  const hc = pv(O.highChurn, O.customers);
  if (hc != null) out.push({ label: "Customers flagged high-churn for a retention play", value: r(hc * SCALE.customers), basis: `${(hc * 100).toFixed(1)}% of ${r(SCALE.customers)} customers` });
  if (O.blockedDuringHold || L.blockedDuringHold) out.push({ label: "Promotions not sent to customers with an open complaint", value: `${r((O.blockedDuringHold / Math.max(1, O.customers)) * SCALE.customers)} per campaign cycle`, basis: `${O.blockedDuringHold} blocked across ${O.customers} demo customers, scaled to ${r(SCALE.customers)}` });
  return out;
}

/* ───────── Compare before vs after ───────── */

export type Comparison = { legacy: RawMetrics; onesphere: RawMetrics; ranAt: string; seconds: number };

export async function loadComparison(): Promise<Comparison | null> {
  const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, "metrics_compare"));
  if (!row) return null;
  try {
    return JSON.parse(row.value) as Comparison;
  } catch {
    return null;
  }
}

/**
 * Resets the data, runs the same fixed workload in legacy mode, measures it, resets again,
 * runs the identical workload in One HomeSphere and measures it. The result is stored so the
 * dashboard can show it after the second reset.
 */
export async function runComparison(): Promise<Comparison> {
  const { resetAndSeed } = await import("./seed");
  const { runComparisonPass } = await import("./compareWorkload");
  const t0 = Date.now();
  const measured: Partial<Record<Mode, RawMetrics>> = {};
  // Slide 2 compares Before with Part 1, so both passes run with the Part 2 engines off; the tab in use is restored after.
  const [prevMode] = await db.select().from(schema.settings).where(eq(schema.settings.key, "mode"));
  const [prevPartB] = await db.select().from(schema.settings).where(eq(schema.settings.key, "part_b"));
  for (const mode of ["legacy", "onesphere"] as const) {
    await resetAndSeed({ includeUsers: false });
    clearFlagCache();
    await setSetting("mode", mode);
    await setSetting("part_b", "off");
    await withBatch(() => runComparisonPass());
    measured[mode] = await computeRaw(mode);
  }
  await setSetting("mode", prevMode?.value ?? "onesphere");
  await setSetting("part_b", prevPartB?.value ?? "on");
  clearFlagCache();
  const result: Comparison = { legacy: measured.legacy!, onesphere: measured.onesphere!, ranAt: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 100) / 10 };
  await setSetting("metrics_compare", JSON.stringify(result));
  return result;
}

export async function liveMetrics() {
  const ctx = await getCtx();
  const data = await loadMetricData();
  const [legacy, onesphere] = await Promise.all([computeRaw("legacy", ctx.now, data), computeRaw("onesphere", ctx.now, data)]);
  const any = data.leads.some((l) => l.mode === "legacy" || l.mode === "onesphere");
  return { legacy, onesphere, hasData: any || legacy.tickets + onesphere.tickets > 0 };
}
