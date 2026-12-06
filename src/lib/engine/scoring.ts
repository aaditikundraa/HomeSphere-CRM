/* Pure decision logic for the automations — no database access, fully unit-tested. */

export const CITIES = ["Delhi NCR", "Mumbai", "Bengaluru", "Pune", "Hyderabad", "Chennai"] as const;
export const DAY = 86_400_000;

export const ENQUIRY_TYPES: Record<string, { label: string; intent: number }> = {
  consultation: { label: "Requested whole-home consultation", intent: 22 },
  quote: { label: "Requested a quotation", intent: 20 },
  business_quote: { label: "Requested business security quote", intent: 22 },
  phone_call: { label: "Inbound phone enquiry", intent: 16 },
  website_form: { label: "Website contact form", intent: 10 },
  event_scan: { label: "Scanned QR at exhibition / society event", intent: 10 },
  marketplace: { label: "Marketplace product question", intent: 7 },
  ad_click: { label: "Clicked a social ad", intent: 5 },
  guide_download: { label: "Downloaded '5 Ways to Secure Your Apartment'", intent: 3 },
  partner_referral: { label: "Referred by architect / interior designer", intent: 18 },
  customer_referral: { label: "Referred by a HomeSphere customer", intent: 16 },
  existing_customer: { label: "Existing customer enquiry", intent: 15 },
};

export const SOURCES = [
  "Google search ad",
  "Instagram / Facebook",
  "Website",
  "Comparison website",
  "Exhibition / society event",
  "Customer referral",
  "Architect / interior designer",
  "Online marketplace",
  "Inbound phone",
  "Business prospect list",
] as const;

export const FAST_TRACK_SOURCES = ["Customer referral", "Architect / interior designer", "Exhibition / society event"];

export type LeadInput = {
  segment: "A" | "B" | "C" | "D";
  budget: number | null;
  homeOwner: boolean;
  propertyType: string;
  city: string;
  enquiry: string;
  source: string;
};

export type WebEvent = { type: string; detail: string; createdAt: Date };

export type ScoreResult = {
  fit: number;
  intent: number;
  bonus: number;
  total: number;
  reasons: string[];
  band: "mql" | "borderline" | "nurture";
};

export function scoreLead(lead: LeadInput, events: WebEvent[]): ScoreResult {
  const reasons: string[] = [];
  let fit = 0;
  const segPts = { A: 8, B: 15, C: 22, D: 22 }[lead.segment];
  fit += segPts;
  reasons.push(`Segment ${lead.segment} (+${segPts} fit)`);
  const b = lead.budget;
  const budgetPts = b == null ? 3 : b >= 200000 ? 15 : b >= 50000 ? 11 : b >= 15000 ? 6 : 2;
  fit += budgetPts;
  reasons.push(b == null ? "Budget unknown (+3)" : `Budget ₹${b.toLocaleString("en-IN")} (+${budgetPts})`);
  if (lead.homeOwner) {
    fit += 5;
    reasons.push("Owns the property (+5)");
  } else {
    fit += 1;
  }
  if ((CITIES as readonly string[]).includes(lead.city)) {
    fit += 5;
    reasons.push("City served (+5)");
  }
  const pt = lead.propertyType.toLowerCase();
  fit += /villa|independent|business|office|clinic|restaurant|retail|warehouse/.test(pt) ? 3 : 2;
  fit = Math.min(fit, 50);

  let intent = ENQUIRY_TYPES[lead.enquiry]?.intent ?? 8;
  reasons.push(`${ENQUIRY_TYPES[lead.enquiry]?.label ?? "Enquiry"} (+${intent} intent)`);
  const count = (pred: (e: WebEvent) => boolean) => events.filter(pred).length;
  const pricing = count((e) => e.type === "page_view" && /pricing|bundle|quote/.test(e.detail));
  const product = count((e) => e.type === "page_view" && !/pricing|bundle|quote/.test(e.detail));
  const opens = count((e) => e.type === "email_open");
  const ads = count((e) => e.type === "ad_click");
  const pricingPts = Math.min(pricing * 5, 15);
  const productPts = Math.min(product * 2, 10);
  const openPts = Math.min(opens, 4);
  const adPts = Math.min(ads * 2, 4);
  if (pricingPts) reasons.push(`${pricing} pricing/bundle page views (+${pricingPts})`);
  if (productPts) reasons.push(`${product} product page views (+${productPts})`);
  if (openPts) reasons.push(`${opens} email opens (+${openPts})`);
  if (adPts) reasons.push(`${ads} ad clicks (+${adPts})`);
  intent = Math.min(intent + pricingPts + productPts + openPts + adPts, 50);

  let bonus = 0;
  if (FAST_TRACK_SOURCES.includes(lead.source)) {
    bonus = 20;
    reasons.push(`Trusted source: ${lead.source} (+20)`);
  }
  const total = Math.min(fit + intent + bonus, 100);
  const band = total >= 60 ? "mql" : total >= 45 ? "borderline" : "nurture";
  return { fit, intent, bonus, total, reasons, band };
}

export const PRODUCT_LABELS: Record<string, string> = {
  camera: "Smart security cameras",
  doorbell: "Video doorbell",
  smart_lock: "Smart lock",
  sensor: "Motion & intrusion sensors",
  lighting: "Smart lighting",
  energy: "Energy monitoring",
  hub: "Home automation hub",
  business_security: "Business security system",
  whole_home: "Whole-home automation",
};

export const NURTURE_TRACKS: Record<string, string> = {
  camera: "Security starter",
  doorbell: "Security starter",
  smart_lock: "Smart lock",
  sensor: "Security starter",
  lighting: "Connected home",
  energy: "Connected home",
  hub: "Connected home",
  whole_home: "Premium whole-home",
  business_security: "Business security",
};

export function dominantInterest(fallback: string, events: WebEvent[], now: Date): string {
  const recent = events.filter((e) => e.type === "page_view" && now.getTime() - e.createdAt.getTime() <= 14 * DAY);
  const counts: Record<string, number> = {};
  for (const e of recent) {
    const m = Object.keys(PRODUCT_LABELS).find((k) => e.detail.includes(k));
    if (m) counts[m] = (counts[m] ?? 0) + 1;
  }
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return top && top[1] >= 3 ? top[0] : fallback;
}

export function nurtureTrackFor(interest: string, segment: string) {
  if (segment === "D") return "Business security";
  if (segment === "C") return "Premium whole-home";
  return NURTURE_TRACKS[interest] ?? "Security starter";
}

/* ── Sales allocation ── */
export type RepInfo = {
  id: number;
  name: string;
  role: "inside" | "field" | "enterprise" | "consultant";
  city: string;
  expertise: string[];
  conversionRate: number;
  capacity: number;
  maxDealValue: number;
  openLoad: number;
  industries?: string[];
};

export const INDUSTRIES = ["clinic", "restaurant", "retail", "office", "warehouse", "residential"] as const;

/** Maps a customer's property type to the industry experience a rep needs. */
export function industryFor(propertyType: string): string {
  const p = propertyType.toLowerCase();
  if (/clinic|hospital|dental|diagnostic|pharmacy/.test(p)) return "clinic";
  if (/restaurant|caf|bakery|food/.test(p)) return "restaurant";
  if (/retail|shop|store|boutique|outlet|mart/.test(p)) return "retail";
  if (/warehouse|godown/.test(p)) return "warehouse";
  if (/office|co-?working|coaching/.test(p)) return "office";
  return "residential";
}

export function isSociety(propertyType: string | null | undefined) {
  return /society|rwa|residents/i.test(propertyType ?? "");
}

export function requiredRole(segment: string, value: number, propertyType?: string): "inside" | "field" | "enterprise" {
  if (segment === "D" || value >= 200000 || isSociety(propertyType)) return "enterprise";
  if (segment === "A") return "inside";
  return "field";
}

export function estimateDealValue(segment: string, budget: number | null) {
  if (budget) return budget;
  return { A: 12000, B: 45000, C: 180000, D: 250000 }[segment as "A"] ?? 30000;
}

export type AllocationResult = {
  rep: RepInfo;
  role: string;
  ranking: { rep: RepInfo; score: number; parts: string[] }[];
};

/** S1 — weights add up to 100: expertise 25 · industry 20 · conversion 25 · workload 20 · deal size 10. */
export function allocateRep(
  input: { segment: string; value: number; city: string; interest: string; propertyType?: string },
  reps: RepInfo[],
): AllocationResult | null {
  const role = requiredRole(input.segment, input.value, input.propertyType);
  const industry = industryFor(input.propertyType ?? (input.segment === "D" ? "office" : "apartment"));
  let pool = reps.filter((r) => r.role === role && r.city === input.city);
  if (!pool.length) pool = reps.filter((r) => r.role === role);
  if (!pool.length) pool = reps.filter((r) => r.role !== "consultant");
  if (!pool.length) return null;
  const maxConv = Math.max(...pool.map((r) => r.conversionRate), 0.01);
  const ranking = pool
    .map((r) => {
      const parts: string[] = [];
      const exp = r.expertise.includes(input.interest) || (input.segment === "D" && r.expertise.includes("business_security"));
      const expPts = exp ? 25 : 0;
      parts.push(exp ? "Product expertise match (+25)" : "No specific product expertise (+0)");
      const ind = (r.industries ?? []).includes(industry);
      const indPts = ind ? 20 : 0;
      parts.push(ind ? `Industry experience match: ${industry} (+20)` : `No ${industry} experience (+0)`);
      const convPts = Math.round((r.conversionRate / maxConv) * 25);
      parts.push(`Conversion ${(r.conversionRate * 100).toFixed(0)}% (+${convPts})`);
      const free = Math.max(0, 1 - r.openLoad / r.capacity);
      const loadPts = Math.round(free * 20);
      parts.push(`Workload ${r.openLoad}/${r.capacity} (+${loadPts})`);
      const sizePts = r.maxDealValue >= input.value ? 10 : 0;
      parts.push(sizePts ? "Handles this deal size (+10)" : "Deal above usual range (+0)");
      return { rep: r, score: expPts + indPts + convPts + loadPts + sizePts, parts };
    })
    .sort((a, b) => b.score - a.score);
  return { rep: ranking[0].rep, role, ranking };
}

/* ── Pipeline ── */
/** The brief's seven sales stages (§5), closing as won or lost. */
export const STAGES = ["contact", "needs", "recommendation", "site_visit", "proposal", "negotiation", "won", "lost"] as const;
export const OPEN_STAGES = ["contact", "needs", "recommendation", "site_visit", "proposal", "negotiation"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = {
  contact: "Initial contact",
  needs: "Need assessment",
  recommendation: "Product recommendation",
  site_visit: "Site visit",
  proposal: "Proposal",
  negotiation: "Negotiation",
  won: "Won",
  lost: "Lost",
};
export const STAGE_BASE: Record<Stage, number> = { contact: 10, needs: 20, recommendation: 28, site_visit: 35, proposal: 50, negotiation: 70, won: 100, lost: 0 };
export const STAGE_NORM_DAYS: Record<Stage, number> = { contact: 3, needs: 5, recommendation: 4, site_visit: 7, proposal: 7, negotiation: 10, won: 999, lost: 999 };

export type DealInput = {
  stage: Stage;
  value: number;
  segment: string;
  stageEnteredAt: Date;
  lastContactAt: Date | null;
  quoteSentAt: Date | null;
  quoteExpiresAt: Date | null;
  decisionMakers: string[];
  consultantId: number | null;
  siteVisitAt: Date | null;
  discountPct: number;
  serviceHold: boolean;
  pinned?: boolean;
  /** Stakeholder map (Segment D / societies): is a decision maker mapped AND contacted? */
  decisionMakerContacted?: boolean;
  stakeholders?: number;
  propertyType?: string;
};

export function needsDecisionMaker(d: Pick<DealInput, "segment" | "propertyType">) {
  return d.segment === "D" || isSociety(d.propertyType);
}

export function winProbability(d: DealInput, now: Date) {
  if (d.stage === "won") return 100;
  if (d.stage === "lost") return 0;
  let p = STAGE_BASE[d.stage];
  if (d.lastContactAt && now.getTime() - d.lastContactAt.getTime() <= 3 * DAY) p += 10;
  if (isStalled(d, now)) p -= 15;
  if (needsDecisionMaker(d) && (d.decisionMakers.length >= 2 || (d.stakeholders ?? 0) >= 2)) p += 5;
  if (needsDecisionMaker(d) && d.decisionMakerContacted) p += 5;
  if (d.serviceHold) p -= 20;
  if (d.quoteExpiresAt && d.quoteExpiresAt.getTime() < now.getTime()) p -= 10;
  return Math.max(5, Math.min(95, p));
}

export function isStalled(d: Pick<DealInput, "stage" | "stageEnteredAt">, now: Date) {
  if (d.stage === "won" || d.stage === "lost") return false;
  return now.getTime() - d.stageEnteredAt.getTime() > STAGE_NORM_DAYS[d.stage] * DAY;
}

export function dealPriority(d: DealInput, now: Date) {
  const p = winProbability(d, now);
  let urgency = 1;
  if (d.quoteExpiresAt) {
    const left = (d.quoteExpiresAt.getTime() - now.getTime()) / DAY;
    if (left >= 0 && left <= 2) urgency += 0.5;
  }
  if (isStalled(d, now)) urgency += 0.2;
  return Math.round((d.value * p) / 100 * urgency) + (d.pinned ? 1e9 : 0);
}

export type NBA = { action: string; reason: string; code: string };

export function nextBestAction(d: DealInput, now: Date): NBA | null {
  if (d.stage === "won" || d.stage === "lost") return null;
  if (d.serviceHold)
    return { code: "hold", action: "Pause selling — resolve the open service issue first", reason: "Customer has an open complaint / service hold. Selling now would damage the relationship." };
  if (d.quoteExpiresAt) {
    const left = (d.quoteExpiresAt.getTime() - now.getTime()) / DAY;
    if (left >= 0 && left <= 2 && (d.stage === "proposal" || d.stage === "negotiation"))
      return { code: "expiring", action: "Remind the customer about the expiring quotation", reason: `Quote expires in ${Math.max(0, Math.ceil(left))} day(s) with no decision yet.` };
  }
  if (needsDecisionMaker(d) && !d.decisionMakerContacted && d.stage !== "contact")
    return {
      code: "decision_maker",
      action: "Call the decision maker",
      reason: (d.stakeholders ?? 0) === 0 ? "Business and society deals involve several people; no decision maker is mapped on the stakeholder map yet." : "A decision maker is mapped on the stakeholder map but has not been contacted yet.",
    };
  if (d.stage === "contact")
    return { code: "needs_call", action: "Complete the need-assessment call", reason: "First conversation not yet completed." };
  const visitNeeded = d.segment === "C" || d.segment === "D" || d.value >= 50000 || isSociety(d.propertyType);
  if (d.stage === "needs")
    return { code: "recommend", action: "Share the recommended bundle", reason: "Needs are captured — the next stage is a product recommendation matched to segment, products owned and needs." };
  if (d.stage === "recommendation" && visitNeeded && !d.siteVisitAt)
    return { code: "site_visit", action: "Schedule a site visit", reason: "Premium / business / high-value sites need an on-site assessment before a proposal." };
  if ((d.stage === "site_visit" || d.stage === "recommendation") && !d.consultantId && d.value >= 100000)
    return { code: "consultant", action: "Involve a technical consultant", reason: "Deal above ₹1 lakh with a custom design — a consultant improves proposal accuracy." };
  if ((d.stage === "site_visit" || d.stage === "proposal" || (d.stage === "recommendation" && (!visitNeeded || d.siteVisitAt))) && !d.quoteSentAt)
    return { code: "send_proposal", action: "Send the proposal", reason: d.stage === "recommendation" ? "Bundle agreed — no site visit needed for this home, so the proposal can go now." : "Assessment complete but no proposal has been sent." };
  if (d.stage === "negotiation" && d.discountPct > 0)
    return { code: "revised_proposal", action: "Send a revised proposal", reason: "Customer is negotiating on price — a revised scope or price keeps momentum." };
  if ((d.stage === "proposal" || d.stage === "negotiation") && d.quoteSentAt && now.getTime() - d.quoteSentAt.getTime() > 5 * DAY && (d.segment === "A" || d.segment === "B"))
    return { code: "financing", action: "Offer financing (no-cost EMI)", reason: "Price-sensitive segment and the quote has been pending 5+ days." };
  if (d.stage === "proposal" && d.quoteSentAt)
    return { code: "follow_up", action: "Follow up on the proposal", reason: "Proposal sent — check for questions." };
  return { code: "advance", action: "Move to the next stage", reason: "Stage objectives look complete." };
}

/* ── Service ── */
export const TICKET_CATEGORIES: Record<
  string,
  { label: string; severity: "critical" | "partial" | "info" | "complaint"; selfService: boolean }
> = {
  password: { label: "Forgotten / change password", severity: "info", selfService: true },
  installation_status: { label: "Installation status", severity: "info", selfService: true },
  billing: { label: "Billing enquiry", severity: "info", selfService: true },
  subscription: { label: "Subscription / renewal", severity: "info", selfService: true },
  wifi: { label: "Device not connecting to Wi-Fi", severity: "partial", selfService: true },
  camera_offline: { label: "Camera offline", severity: "partial", selfService: false },
  all_cameras_offline: { label: "All cameras offline", severity: "critical", selfService: false },
  lock_malfunction: { label: "Smart lock malfunction", severity: "critical", selfService: false },
  cloud_storage: { label: "Cloud storage problem", severity: "partial", selfService: true },
  technician_visit: { label: "Technician visit request", severity: "partial", selfService: false },
  installation_scheduling: { label: "Installation scheduling", severity: "info", selfService: true },
  complaint: { label: "Complaint about previous service", severity: "complaint", selfService: false },
  add_device: { label: "Add another device", severity: "info", selfService: true },
};

export type TicketInput = {
  category: string;
  segment: string;
  lifetimeValue: number;
  deviceCount: number;
  createdAt: Date; // in IST
  complaints30: number;
  sentiment: "positive" | "neutral" | "negative" | "very_negative";
  entitlement?: "none" | "care" | "amc";
};

/** Contracted response time for a business maintenance contract (hours). */
export const AMC_SLA_HOURS = 4;
/** HomeSphere Business AMC price: 12% of the system value per year. */
export function amcAnnualFee(dealValue: number) {
  return Math.round(dealValue * 0.12);
}

export function istHour(d: Date) {
  return (d.getUTCHours() + 5 + (d.getUTCMinutes() + 30 >= 60 ? 1 : 0)) % 24;
}

export function ticketPriority(t: TicketInput) {
  const cat = TICKET_CATEGORIES[t.category] ?? TICKET_CATEGORIES.technician_visit;
  const reasons: string[] = [];
  let score = 0;
  const sev = { critical: 40, complaint: 25, partial: 20, info: 5 }[cat.severity];
  score += sev;
  reasons.push(
    { critical: "Security-critical fault (+40)", complaint: "Complaint (+25)", partial: "Partial loss of function (+20)", info: "Informational request (+5)" }[cat.severity],
  );
  if (t.segment === "C") {
    score += 15;
    reasons.push("Premium Home customer (+15)");
  } else if (t.segment === "D") {
    score += 15;
    reasons.push("Business customer — operations impacted (+15)");
    if (t.deviceCount >= 4 && cat.severity === "partial") {
      score += 10;
      reasons.push(`Multi-device business site, ${t.deviceCount} devices (+10)`);
    }
  } else if (t.segment === "B") {
    score += 5;
    reasons.push("Connected Home customer (+5)");
  }
  if (t.entitlement === "amc") {
    score += 15;
    reasons.push(`AMC: contracted ${AMC_SLA_HOURS} h SLA (+15)`);
  } else if (t.entitlement === "care") {
    score += 10;
    reasons.push("Care: priority support (+10)");
  }
  if (t.lifetimeValue >= 100000) {
    score += 5;
    reasons.push(`Lifetime value ₹${t.lifetimeValue.toLocaleString("en-IN")} (+5)`);
  }
  const h = istHour(t.createdAt);
  if (cat.severity === "critical" && (h >= 21 || h < 7)) {
    score += 15;
    reasons.push("After-hours security risk (+15)");
  }
  if (t.complaints30 >= 2) {
    score += 30;
    reasons.push(`${t.complaints30 + 1}${t.complaints30 + 1 === 3 ? "rd" : "th"} complaint in 30 days (+30)`);
  } else if (t.complaints30 === 1) {
    score += 10;
    reasons.push("2nd complaint in 30 days (+10)");
  }
  if (t.sentiment === "very_negative") {
    score += 15;
    reasons.push("Very negative sentiment (+15)");
  } else if (t.sentiment === "negative") {
    score += 5;
    reasons.push("Negative sentiment (+5)");
  }
  const priority: "P1" | "P2" | "P3" | "P4" = score >= 70 ? "P1" : score >= 45 ? "P2" : score >= 25 ? "P3" : "P4";
  const queue =
    priority === "P1" && cat.severity === "critical"
      ? "Emergency field team"
      : cat.severity === "complaint" || t.complaints30 >= 2
        ? "Complaints desk"
        : t.segment === "D"
          ? "Business desk"
          : cat.selfService && priority === "P4"
            ? "Self-service / Tier 1"
            : "Technical support";
  let slaHours = { P1: 1, P2: 4, P3: 24, P4: 48 }[priority];
  if (t.entitlement === "amc" && slaHours > AMC_SLA_HOURS) {
    slaHours = AMC_SLA_HOURS;
    reasons.push(`SLA capped at ${AMC_SLA_HOURS} h by the AMC contract`);
  }
  return { priority, score, reasons, queue, slaHours };
}

/* ── Retention & development ── */
export type ChurnInput = {
  appUsageChange: number;
  deviceUsageChange: number;
  techComplaints60: number;
  lastCsat: number | null;
  careStatus: string;
  offerNonResponses: number;
  negativeSentimentRecent: boolean;
  devicesRemoved: number;
};

export function churnScore(c: ChurnInput) {
  const reasons: string[] = [];
  let s = 0;
  const add = (cond: boolean, pts: number, label: string) => {
    if (cond) {
      s += pts;
      reasons.push(`${label} (+${pts})`);
    }
  };
  add(c.appUsageChange <= -40, 15, `App usage down ${Math.abs(c.appUsageChange)}%`);
  add(c.techComplaints60 >= 2, 15, `${c.techComplaints60} technical complaints in 60 days`);
  add(c.lastCsat != null && c.lastCsat <= 6, 15, `Low satisfaction (CSAT ${c.lastCsat}/10)`);
  add(c.careStatus === "expired", 15, "HomeSphere Care not renewed");
  add(c.deviceUsageChange <= -40, 10, `Device usage down ${Math.abs(c.deviceUsageChange)}%`);
  add(c.offerNonResponses >= 3, 10, `No response to ${c.offerNonResponses} personalised offers`);
  add(c.negativeSentimentRecent, 10, "Negative sentiment in recent interactions");
  add(c.devicesRemoved >= 1, 10, `${c.devicesRemoved} device(s) removed from account`);
  const level = s >= 50 ? "high" : s >= 30 ? "medium" : "low";
  return { score: Math.min(100, s), reasons, level };
}

export type GrowthInput = {
  segment: string;
  products: string[];
  careStatus: string;
  warrantyEndDate: Date | null;
  careRenewalDate: Date | null;
  openTickets: number;
  serviceHold: boolean;
  lastCsat: number | null;
  lastOfferAt: Date | null;
  churnLevel: string;
};

export type GrowthOffer = { code: string; title: string; message: string; product: string };

export function healthGate(g: GrowthInput, now: Date) {
  const checks = [
    { label: "No open service ticket", passed: g.openTickets === 0 },
    { label: "No service hold / complaint", passed: !g.serviceHold },
    { label: "Recent CSAT ≥ 7 (or not yet surveyed)", passed: g.lastCsat == null || g.lastCsat >= 7 },
    { label: "No offer in the last 14 days", passed: !g.lastOfferAt || now.getTime() - g.lastOfferAt.getTime() >= 14 * DAY },
    { label: "Churn risk not high", passed: g.churnLevel !== "high" },
  ];
  return { passed: checks.every((c) => c.passed), checks };
}

export function growthOpportunity(g: GrowthInput, now: Date): GrowthOffer | null {
  const has = (p: string) => g.products.includes(p);
  if (g.careStatus === "none" && g.warrantyEndDate) {
    const days = (g.warrantyEndDate.getTime() - now.getTime()) / DAY;
    if (days >= 0 && days <= 30)
      return {
        code: "care",
        product: "HomeSphere Care",
        title: "Warranty ending — HomeSphere Care",
        message: `Your HomeSphere warranty ends in ${Math.ceil(days)} days. HomeSphere Care keeps you covered with cloud storage, remote monitoring, priority support and a yearly preventive check-up — so nothing changes when the warranty ends.`,
      };
  }
  if ((has("camera") || has("doorbell")) && !has("smart_lock"))
    return {
      code: "smart_lock",
      product: "Smart lock",
      title: "Camera owner → smart lock",
      message: "Your cameras already show you who's at the door. A HomeSphere smart lock lets you let family or a technician in from the same app — and alerts you if the door is left unlocked.",
    };
  const distinct = g.products.filter((p) => p !== "hub").length;
  if (distinct >= 3 && !has("hub"))
    return {
      code: "hub",
      product: "Home automation hub",
      title: "Several products → integrated hub",
      message: "You're using several HomeSphere devices separately. The HomeSphere hub connects them into routines — e.g. lock the door, arm the cameras and switch off lights with one 'Good night'.",
    };
  return null;
}

/* ── S2 — product recommendation (the brief's "recommendation" stage) ── */
export type BundleRecommendation = { bundle: string; why: string[]; amc: boolean; amcFee: number | null };

export function recommendBundle(input: { segment: string; interest: string; owned: string[]; propertyType: string; value: number; flats?: number | null }): BundleRecommendation {
  const why: string[] = [];
  const base = PRODUCT_LABELS[input.interest] ?? "Security Starter";
  let bundle: string;
  if (isSociety(input.propertyType)) {
    bundle = `Society Secure — gate & lobby cameras, visitor video intercom, smart locks for common areas + a per-flat Security Starter kit${input.flats ? ` for ${input.flats} flats` : ""}`;
    why.push("Residential society: common areas + a standard kit for every flat", "Bulk pricing with a volume discount (up to 10%)");
  } else if (input.segment === "D") {
    bundle = "HomeSphere Business Secure (cameras + access control + sensors)";
    why.push(`Segment D (${industryFor(input.propertyType)}): operations must keep running, so access control and sensors are included`);
  } else if (input.segment === "C") {
    bundle = "HomeSphere Premium Whole-Home (cameras, smart locks, sensors, lighting, hub + Care)";
    why.push("Segment C: premium home that expects a designed, integrated system");
  } else if (input.owned.includes("camera") && !input.owned.includes("smart_lock")) {
    bundle = "Smart Lock Add-on (works with your existing cameras)";
    why.push("Already owns cameras but no smart lock — the lock works in the same app");
  } else if (input.segment === "B") {
    bundle = `Connected Home bundle — ${base} + hub + smart lighting`;
    why.push("Segment B: app user with cross-sell potential, so a hub connects the devices");
  } else {
    bundle = `Security Starter — ${base} + video doorbell`;
    why.push("Segment A: price-sensitive, so a compact starter kit");
  }
  if (input.owned.length && !isSociety(input.propertyType)) why.push(`Products already owned: ${input.owned.map((p) => PRODUCT_LABELS[p] ?? p).join(", ")} — nothing is duplicated`);
  why.push(`Stated interest: ${base}`);
  const amc = input.segment === "D" || isSociety(input.propertyType);
  const amcFee = amc ? amcAnnualFee(input.value) : null;
  if (amc) {
    bundle += ` + HomeSphere Business AMC — ${AMC_SLA_HOURS} h response, quarterly preventive visit`;
    why.push(`Business maintenance contract: ${AMC_SLA_HOURS} h response and quarterly preventive visits for ₹${amcFee!.toLocaleString("en-IN")}/year (12% of system value)`);
  }
  return { bundle, why, amc, amcFee };
}

/* ── Residential society bulk quote ── */
export function societyDiscountPct(flats: number) {
  return flats >= 200 ? 10 : flats >= 100 ? 8 : flats >= 50 ? 5 : 0;
}

export function societyQuote(flats: number, perFlat: number) {
  const gross = flats * perFlat;
  const discountPct = societyDiscountPct(flats);
  return { gross, discountPct, net: Math.round(gross * (1 - discountPct / 100)), needsApproval: false };
}

/* ── S1 / M5 — first-contact SLA (speed to lead) ── */
export function firstContactSlaHours(lead: { handoffPriority?: string | null; isExistingCustomer?: boolean }) {
  if (lead.isExistingCustomer) return 4;
  if (lead.handoffPriority?.startsWith("Hot")) return 2;
  return 24;
}

export type FirstContactStatus = "contacted" | "within_sla" | "alert" | "reassign";

/** At the deadline the rep is alerted; at twice the deadline the deal is reassigned. */
export function firstContactStatus(d: { createdAt: Date; firstContactDueAt: Date | null; firstContactAt: Date | null }, now: Date): FirstContactStatus {
  if (d.firstContactAt) return "contacted";
  if (!d.firstContactDueAt) return "within_sla";
  const sla = d.firstContactDueAt.getTime() - d.createdAt.getTime();
  const elapsed = now.getTime() - d.createdAt.getTime();
  if (elapsed >= 2 * sla) return "reassign";
  if (elapsed >= sla) return "alert";
  return "within_sla";
}

/* ── V1 — named-agent assignment ── */
export const CATEGORY_SKILL: Record<string, string> = {
  password: "app",
  billing: "billing",
  subscription: "billing",
  installation_status: "installation",
  installation_scheduling: "installation",
  technician_visit: "installation",
  wifi: "network",
  camera_offline: "network",
  all_cameras_offline: "network",
  cloud_storage: "network",
  lock_malfunction: "locks",
  complaint: "complaints",
  add_device: "app",
};

export type AgentInfo = { id: number; name: string; skills: string[]; city: string; capacity: number; level: string; openLoad: number };

export function pickAgent(input: { category: string; city: string; segment: string }, agents: AgentInfo[]) {
  const skill = CATEGORY_SKILL[input.category] ?? "network";
  const pool = agents.filter((a) => a.level !== "manager");
  if (!pool.length) return null;
  const ranking = pool
    .map((a) => {
      const parts: string[] = [];
      let score = 0;
      if (a.skills.includes(skill)) {
        score += 50;
        parts.push(`Skill match: ${skill} (+50)`);
      } else parts.push(`No ${skill} skill (+0)`);
      if (input.segment === "D" && a.skills.includes("business")) {
        score += 10;
        parts.push("Business accounts specialist (+10)");
      }
      if (a.city === input.city) {
        score += 10;
        parts.push(`Same city: ${a.city} (+10)`);
      }
      const free = Math.max(0, 1 - a.openLoad / Math.max(1, a.capacity));
      const loadPts = Math.round(free * 30);
      score += loadPts;
      parts.push(`Open load ${a.openLoad}/${a.capacity} (+${loadPts})`);
      return { agent: a, score, parts };
    })
    .sort((x, y) => y.score - x.score || x.agent.openLoad - y.agent.openLoad);
  return { agent: ranking[0].agent, skill, reasons: ranking[0].parts, ranking };
}

/* ── V4 — time-based escalation matrix ── */
export const ESCALATION_LABEL = ["On track", "L1 · agent warned (75% of SLA)", "L2 · team lead (SLA breached)", "L3 · service manager (2× SLA)"] as const;

export function escalationTarget(t: { createdAt: Date; slaDueAt: Date | null; status: string }, now: Date) {
  if (!t.slaDueAt || t.status === "resolved") return { level: 0, fraction: 0 };
  const sla = Math.max(1, t.slaDueAt.getTime() - t.createdAt.getTime());
  const fraction = (now.getTime() - t.createdAt.getTime()) / sla;
  const level = fraction >= 2 ? 3 : fraction >= 1 ? 2 : fraction >= 0.75 ? 1 : 0;
  return { level, fraction };
}

/* ── Global contact guard (S3, S5, V5) ── */
export type RecentContact = { at: Date; team: string };

/** Defer an automated sales / marketing message if any team contacted the customer in 24 h, or a service visit is today. */
export function contactGuardDecision(input: { recent: RecentContact[]; serviceVisitToday: boolean }, now: Date) {
  if (input.serviceVisitToday) return { defer: true, reason: "Deferred: service visit scheduled today" };
  const last = input.recent.filter((r) => now.getTime() - r.at.getTime() < DAY && r.at.getTime() <= now.getTime()).sort((a, b) => b.at.getTime() - a.at.getTime())[0];
  if (last) {
    const team = last.team.charAt(0).toUpperCase() + last.team.slice(1);
    return { defer: true, reason: `Deferred: contacted by ${team} today` };
  }
  return { defer: false, reason: "No contact from any team in the last 24 h" };
}

export function teamOfAutomation(key: string | null | undefined, sentBy?: string | null) {
  if (key?.startsWith("M")) return "marketing";
  if (key?.startsWith("S")) return "sales";
  if (key?.startsWith("V")) return "service";
  const s = (sentBy ?? "").toLowerCase();
  if (s.includes("service")) return "service";
  if (s.includes("sales")) return "sales";
  if (s.includes("marketing")) return "marketing";
  return "service";
}

/* ── V5 — satisfaction loop ── */
export type SurveyRoute = "detractor" | "promoter" | "passive";
export function surveyRoute(csat: number | null, nps: number | null): SurveyRoute {
  if ((csat != null && csat <= 6) || (nps != null && nps <= 6)) return "detractor";
  if (csat != null && csat >= 9) return "promoter";
  return "passive";
}

/* ── V5 — Care win-back ── */
export function winbackRoute(c: { careStatus: string; careRenewalDate: Date | null; segment: string; serviceHold: boolean }, now: Date) {
  if (c.careStatus !== "expired" || !c.careRenewalDate) return { eligible: false, route: null as null | "offer" | "approval", daysExpired: 0 };
  const daysExpired = Math.floor((now.getTime() - c.careRenewalDate.getTime()) / DAY);
  if (daysExpired < 7 || c.serviceHold) return { eligible: false, route: null, daysExpired };
  return { eligible: true, route: (c.segment === "A" || c.segment === "B" ? "offer" : "approval") as "offer" | "approval", daysExpired };
}

/* ── V5 / V3 — preventive maintenance ── */
export function preventiveDue(c: { entitlement: string; lastPreventiveVisitAt: Date | null; createdAt: Date }, now: Date) {
  if (c.entitlement !== "care" && c.entitlement !== "amc") return false;
  const last = c.lastPreventiveVisitAt ?? c.createdAt;
  const days = (now.getTime() - last.getTime()) / DAY;
  return c.entitlement === "amc" ? days > 91 : days > 335;
}

/* ── V3 — post-installation onboarding milestones ── */
export const ONBOARDING_DAYS = { appCheck: 3, devicesCheck: 7, survey: 30 } as const;
