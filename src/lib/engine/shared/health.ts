/**
 * Shared engine 4 — Health score & health gate.
 * Built from the V5 churn signals. Used by V5 offers, S5 cross-sell and M3 personalised offers,
 * so "is this customer healthy enough to be sold to?" has one answer everywhere.
 */
const DAY = 86_400_000;

/** CSAT is stored on a 5-point scale everywhere. Converts a 10-point answer (e.g. an old survey tool). */
export function csatTo5(value: number | null | undefined, scale: 5 | 10 = 5): number | null {
  if (value == null || Number.isNaN(value)) return null;
  if (scale === 10) return Math.min(5, Math.max(1, Math.round(value / 2)));
  return Math.min(5, Math.max(1, Math.round(value)));
}

export type HealthInput = {
  appUsageChange: number;
  deviceUsageChange: number;
  complaints30: number;
  /** Complaints in the last 14 days (they weigh more than older ones). */
  complaints14?: number;
  lastCsat: number | null; // 1–5
  careStatus: string;
  careRenewalDate: Date | null;
  offerNonResponses: number;
  negativeSentimentRecent: boolean;
  devicesRemoved: number;
  /** Most recent telemetry heartbeat from any device (null = no devices). */
  telemetryLastSeenAt: Date | null;
};

export type HealthResult = { score: number; reasons: string[]; stale: boolean };

export const HEALTH_GATE_MIN = 60;
export const TELEMETRY_STALE_DAYS = 7;

/** 100 minus a penalty per churn signal. Each reason says how many points it cost. */
export function healthScore(h: HealthInput, now: Date): HealthResult {
  const reasons: string[] = [];
  let penalty = 0;
  const take = (cond: boolean, pts: number, label: string) => {
    if (cond && pts > 0) {
      penalty += pts;
      reasons.push(`${label} (−${pts})`);
    }
  };
  const drop = -h.appUsageChange;
  take(drop >= 20, Math.round(drop * 0.5), `App engagement down ${drop}% in 30 days`);
  const recent = Math.min(h.complaints14 ?? h.complaints30, h.complaints30);
  take(h.complaints30 > 0, Math.min(36, recent * 12 + (h.complaints30 - recent) * 4), `${h.complaints30} complaint${h.complaints30 === 1 ? "" : "s"} in the last 30 days${recent < h.complaints30 ? ` (${h.complaints30 - recent} older than 14 days)` : ""}`);
  take(h.lastCsat != null && h.lastCsat <= 2, 20, `Low CSAT (${h.lastCsat}/5)`);
  take(h.lastCsat === 3, 10, "Neutral CSAT (3/5)");
  take(h.careStatus === "expired", 15, "HomeSphere Care not renewed");
  const renewalDays = h.careRenewalDate ? (h.careRenewalDate.getTime() - now.getTime()) / DAY : null;
  take(h.careStatus === "active" && renewalDays != null && renewalDays >= 0 && renewalDays <= 14, 6, `Care renewal due in ${Math.ceil(renewalDays ?? 0)} days, not yet confirmed`);
  take(h.offerNonResponses >= 3, 10, `Ignored ${h.offerNonResponses} offers`);
  take(h.negativeSentimentRecent, 8, "Negative sentiment in recent interactions");
  take(h.devicesRemoved > 0, Math.min(20, h.devicesRemoved * 10), `${h.devicesRemoved} device(s) removed`);
  take(h.deviceUsageChange <= -40, 10, `Device usage down ${-h.deviceUsageChange}%`);
  const stale = h.telemetryLastSeenAt != null && now.getTime() - h.telemetryLastSeenAt.getTime() > TELEMETRY_STALE_DAYS * DAY;
  if (stale) reasons.push(`Telemetry silent for more than ${TELEMETRY_STALE_DAYS} days — score is stale`);
  return { score: Math.max(0, 100 - penalty), reasons, stale };
}

export type GateInput = {
  openTickets: number;
  serviceHold: boolean;
  lastCsat: number | null; // 1–5
  lastOfferAt: Date | null;
  health: number | null;
  healthStale?: boolean;
};

export type GateCheck = { label: string; passed: boolean; value?: string };

/** True only when: no open ticket, no hold, latest CSAT ≥ 4/5, no offer in 14 days, health ≥ 60 (and not stale). */
export function passesHealthGate(g: GateInput, now: Date): { passed: boolean; checks: GateCheck[] } {
  const checks: GateCheck[] = [
    { label: "No open service ticket", passed: g.openTickets === 0, value: String(g.openTickets) },
    { label: "No service hold", passed: !g.serviceHold },
    { label: "Latest CSAT ≥ 4/5 (or not yet surveyed)", passed: g.lastCsat == null || g.lastCsat >= 4, value: g.lastCsat != null ? `${g.lastCsat}/5` : "—" },
    { label: "No offer in the last 14 days", passed: !g.lastOfferAt || now.getTime() - g.lastOfferAt.getTime() >= 14 * DAY },
    { label: `Health ≥ ${HEALTH_GATE_MIN}`, passed: g.health == null || g.health >= HEALTH_GATE_MIN, value: g.health != null ? `${g.health}/100` : "—" },
  ];
  if (g.healthStale) checks.push({ label: "Health data fresh (telemetry < 7 days)", passed: false, value: "stale" });
  return { passed: checks.every((c) => c.passed), checks };
}

/** Builds the health input from CRM rows (used by the V5 daily run and the Part B scenarios). */
export function healthInputFrom(
  c: { appUsageChange: number; deviceUsageChange: number; lastCsat: number | null; careStatus: string; careRenewalDate: Date | null; offerNonResponses: number },
  tickets: { createdAt: Date; isComplaint: boolean; sentiment: string }[],
  devices: { status: string; lastSeenAt: Date }[],
  now: Date,
): HealthInput {
  const age = (d: Date) => (now.getTime() - d.getTime()) / DAY;
  const complaints = tickets.filter((t) => t.isComplaint && age(t.createdAt) <= 30 && age(t.createdAt) >= 0);
  const live = devices.filter((d) => d.status !== "removed");
  return {
    appUsageChange: c.appUsageChange,
    deviceUsageChange: c.deviceUsageChange,
    complaints30: complaints.length,
    complaints14: complaints.filter((t) => age(t.createdAt) <= 14).length,
    lastCsat: c.lastCsat,
    careStatus: c.careStatus,
    careRenewalDate: c.careRenewalDate,
    offerNonResponses: c.offerNonResponses,
    negativeSentimentRecent: tickets.some((t) => age(t.createdAt) <= 60 && age(t.createdAt) >= 0 && (t.sentiment === "negative" || t.sentiment === "very_negative")),
    devicesRemoved: devices.filter((d) => d.status === "removed").length,
    telemetryLastSeenAt: live.length ? new Date(Math.max(...live.map((d) => d.lastSeenAt.getTime()))) : null,
  };
}
