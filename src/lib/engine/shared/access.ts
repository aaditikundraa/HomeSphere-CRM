/**
 * Role-based field access, enforced on the server (pages mask before rendering; nothing masked is sent to the browser).
 * Marketing: identity, consent, engagement, scores, segment, hold flag — no case notes, no spend / financial detail.
 * Sales: everything except case notes; sees that a hold exists and its reason category.
 * Service and the professor / manager: the full record.
 */
export type Role = "marketing" | "sales" | "service" | "manager";
export type Access = "full" | "summary" | "hidden";

export const MASK = "🔒 restricted";

export type DataGroup = {
  key: string;
  title: string;
  fields: string[];
  systemOfRecord: string;
  update: "event" | "batch" | "event + daily batch";
  editors: string;
  access: Record<Role, Access>;
  note?: Partial<Record<Role, string>>;
};

/** The nine Customer 360 data groups and their minimum fields. */
export const DATA_GROUPS: DataGroup[] = [
  { key: "identity", title: "1 · Identity & account relationships", fields: ["HS-ID", "Verified mobile (E.164)", "All emails", "Name", "City", "Linked cookie / app IDs", "Account type (household / business) & locations", "Referred by · referrals made", "Account owner", "Merged records (HS-IDs absorbed)"], systemOfRecord: "CRM — identity engine", update: "event", editors: "Any team, on customer request (audited)", access: { marketing: "full", sales: "full", service: "full", manager: "full" } },
  { key: "consent", title: "2 · Consent & preferences", fields: ["Consent per channel × purpose", "Preferred channel", "Who changed it and why"], systemOfRecord: "CRM — consent registry", update: "event", editors: "Only via “customer requested” action (audited)", access: { marketing: "full", sales: "full", service: "full", manager: "full" } },
  { key: "engagement", title: "3 · Engagement & behaviour", fields: ["Pages viewed", "Downloads", "Email / WhatsApp responses", "Visits"], systemOfRecord: "Website & app analytics", update: "event", editors: "System only", access: { marketing: "full", sales: "full", service: "full", manager: "full" } },
  { key: "scores", title: "4 · Scores & segment", fields: ["Fit, intent & total score", "Score reasons", "Segment", "Value tier"], systemOfRecord: "CRM — M1 scoring", update: "event + daily batch", editors: "Marketing override with a reason (audited)", access: { marketing: "full", sales: "full", service: "full", manager: "full" } },
  { key: "sales", title: "5 · Sales & opportunities", fields: ["Owner (team + person)", "Open opportunities & stage", "Deal value", "Hand-off & SLA"], systemOfRecord: "CRM — pipeline", update: "event", editors: "Sales (owner)", access: { marketing: "summary", sales: "full", service: "full", manager: "full" }, note: { marketing: "Owner and stage only — deal values masked" } },
  { key: "billing", title: "6 · Purchases, spend & billing", fields: ["Products owned", "Lifetime spend", "Care / AMC status", "Renewal date"], systemOfRecord: "Billing system", update: "batch", editors: "Billing (read-only in the CRM)", access: { marketing: "summary", sales: "full", service: "full", manager: "full" }, note: { marketing: "Products only — spend and financial detail masked" } },
  { key: "devices", title: "7 · Devices & usage", fields: ["Devices & status", "Last heartbeat", "App / device usage change"], systemOfRecord: "Device telemetry platform", update: "event", editors: "System only", access: { marketing: "hidden", sales: "full", service: "full", manager: "full" } },
  { key: "service", title: "8 · Service history & case notes", fields: ["Tickets & priority", "Case notes", "CSAT (1–5) / NPS"], systemOfRecord: "Service desk", update: "event", editors: "Service", access: { marketing: "hidden", sales: "summary", service: "full", manager: "full" }, note: { sales: "Tickets and CSAT — case notes masked", marketing: "Hidden — Marketing sees only the hold flag" } },
  { key: "health", title: "9 · Health, holds & ownership", fields: ["Health score & reasons", "Stale flag", "Service hold & reason", "Priority decisions"], systemOfRecord: "Part B engines (health daily, hold on event)", update: "event + daily batch", editors: "Service raises the hold; senior manager lifts it", access: { marketing: "summary", sales: "summary", service: "full", manager: "full" }, note: { marketing: "Hold flag only", sales: "Hold flag + reason category" } },
];

export function roleOf(team: string): Role {
  return team === "marketing" || team === "sales" || team === "service" ? team : "manager";
}

export function accessTo(role: Role, group: string): Access {
  return DATA_GROUPS.find((g) => g.key === group)?.access[role] ?? "hidden";
}

export const canSeeSpend = (role: Role) => role !== "marketing";
export const canSeeCaseNotes = (role: Role) => role === "service" || role === "manager";
export const canSeeServiceHistory = (role: Role) => role !== "marketing";
export const canSeeDevices = (role: Role) => role !== "marketing";

/** Reason category for Sales; Marketing only learns that a hold exists. */
export function holdCategory(reason: string | null | undefined) {
  const r = (reason ?? "").toLowerCase();
  if (/lock|camera|security|p1/.test(r)) return "Security incident";
  if (/complaint|3rd|third/.test(r)) return "Repeat complaints";
  if (/social|public/.test(r)) return "Public complaint";
  if (/sentiment/.test(r)) return "Unhappy customer";
  return "Service recovery";
}

export function holdText(role: Role, hold: boolean, reason: string | null | undefined) {
  if (!hold) return "No hold";
  if (role === "marketing") return "Service hold ON";
  if (role === "sales") return `Service hold ON — ${holdCategory(reason)}`;
  return `Service hold ON — ${reason ?? "open complaint"}`;
}

/** Ticket text for a role: case notes masked for Marketing and Sales. */
export function ticketView<T extends { description: string; subject: string }>(t: T, role: Role): T {
  if (canSeeCaseNotes(role)) return t;
  if (role === "sales") return { ...t, description: MASK };
  return { ...t, description: MASK, subject: "Service interaction" };
}

/** Activity / message text for a role (service case notes are masked outside Service). */
export function activityView<T extends { team: string; title: string; detail: string }>(a: T, role: Role): T {
  if (a.team !== "service" || canSeeCaseNotes(role)) return a;
  if (role === "sales") return { ...a, detail: a.detail ? MASK : "" };
  return { ...a, title: /hold/i.test(a.title) ? "Service hold changed" : "Service interaction", detail: "" };
}

export function money(role: Role, value: number, fmt: (n: number) => string) {
  return canSeeSpend(role) ? fmt(value) : MASK;
}
