/**
 * Shared engine 2 — Contact policy.
 * One question for every outbound message: may this team contact this customer, on this channel, for this purpose?
 * Checks, in order: consent → service hold → single owner → weekly promotional cap → 48-hour duplicate.
 * A "no" is still written to the outbox with status `blocked` and the reason, so the UI can show what we did NOT send.
 */
import { and, eq, gte, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import type { ContactChannel, Purpose } from "@/db/schema";

export type { ContactChannel, Purpose };
export type PolicyTeam = "marketing" | "sales" | "service";

const DAY = 86_400_000;
export const WEEKLY_PROMO_CAP = 2;
/** Outbox statuses for messages that did not go out. */
export const NOT_SENT = new Set<string>(["suppressed", "blocked"]);
export const DUPLICATE_WINDOW_H = 48;

export type ContactRequest = {
  customerId: number;
  team: PolicyTeam;
  channel: ContactChannel;
  purpose: Purpose;
  /** Same subject / kind sent again within 48 h = duplicate. */
  dedupeKey?: string;
  /** The person sending (a rep name, or "Automation"). */
  sender?: string;
};

export type RecentMessage = { at: Date; purpose: Purpose | null; dedupeKey: string; team: string };

export type PolicyFacts = {
  /** Recorded consent for channel × purpose; undefined = no record. */
  consent: (channel: ContactChannel, purpose: Purpose) => boolean | undefined;
  serviceHold: boolean;
  holdReason: string | null;
  ownerTeam: string | null;
  ownerUser: string | null;
  salesOwnsOpenOpportunity: boolean;
  recent: RecentMessage[];
};

export type PolicyDecision = { allow: boolean; reason: string; rule: "consent" | "hold" | "owner" | "cap" | "duplicate" | "ok" };

/** Every rule the request breaks, in policy order (empty = allowed). */
export function evaluateAll(req: ContactRequest, f: PolicyFacts, now: Date): PolicyDecision[] {
  const out: PolicyDecision[] = [];
  // 1 · consent per channel × purpose (missing consent = deny for promotional)
  const consent = f.consent(req.channel, req.purpose);
  if (req.purpose === "promotional" && consent !== true)
    out.push({ allow: false, rule: "consent", reason: consent === false ? `No consent: customer opted out of promotional ${req.channel}` : `No consent recorded for promotional ${req.channel}` });
  if (req.purpose === "transactional" && consent === false) out.push({ allow: false, rule: "consent", reason: `Customer withdrew consent for ${req.channel} updates` });

  // 2 · active service hold — only service messages go out
  if (f.serviceHold && req.purpose !== "service") out.push({ allow: false, rule: "hold", reason: `Service hold${f.holdReason ? ` (${f.holdReason})` : ""} — only service messages allowed` });

  // 3 · single owner
  if (req.team === "marketing" && req.purpose === "promotional" && f.salesOwnsOpenOpportunity)
    out.push({ allow: false, rule: "owner", reason: "Single owner: Sales owns an open opportunity — Marketing nurture stopped" });
  if (req.team === "sales" && f.ownerTeam === "sales" && f.ownerUser && req.sender && req.sender !== "Automation" && req.sender !== f.ownerUser)
    out.push({ allow: false, rule: "owner", reason: `Single owner: ${f.ownerUser} owns this customer — a second rep may not contact them` });

  // 4 · weekly cap of 2 promotional touches
  if (req.purpose === "promotional") {
    const week = f.recent.filter((m) => m.purpose === "promotional" && now.getTime() - m.at.getTime() < 7 * DAY).length;
    if (week >= WEEKLY_PROMO_CAP) out.push({ allow: false, rule: "cap", reason: `Weekly cap: already ${week} promotional touches in 7 days (max ${WEEKLY_PROMO_CAP})` });
  }

  // 5 · 48-hour duplicate contact
  if (req.purpose !== "service" && req.dedupeKey) {
    const dup = f.recent.find((m) => m.dedupeKey === req.dedupeKey && now.getTime() - m.at.getTime() < DUPLICATE_WINDOW_H * 3600_000);
    if (dup) out.push({ allow: false, rule: "duplicate", reason: `Duplicate: the same message went out ${Math.round((now.getTime() - dup.at.getTime()) / 3600_000)} h ago (48-hour rule)` });
  }
  return out;
}

/** Pure decision — the first rule broken, in order: consent → hold → owner → cap → duplicate. Every branch is unit-tested. */
export function decideContact(req: ContactRequest, f: PolicyFacts, now: Date): PolicyDecision {
  return evaluateAll(req, f, now)[0] ?? { allow: true, rule: "ok", reason: "Allowed by contact policy" };
}

/** Purpose of an automated message, from the automation that sends it. */
export function purposeFor(automationKey: string | null | undefined, kind?: string | null): Purpose {
  const k = automationKey ?? "";
  if (kind === "offer" || kind === "winback" || kind === "referral" || kind === "promo") return "promotional";
  if (kind === "renewal" || kind === "notice" || kind === "quote") return "transactional";
  if (["M2", "M3", "S5", "MP"].includes(k)) return "promotional";
  // M1 guide delivery, M4 rep notice, S2 visit booking, S3 quote reminders, V5 renewal reminders
  if (["M1", "M4", "S2", "S3", "V5"].includes(k)) return "transactional";
  if (k.startsWith("V")) return "service";
  return "transactional";
}

export function dedupeKeyOf(m: { subject?: string | null; kind?: string | null; body: string; automationKey?: string | null }) {
  return `${m.automationKey ?? "manual"}|${m.kind ?? ""}|${(m.subject || m.body.slice(0, 60)).trim().toLowerCase()}`;
}

/* ───────── Loading the facts (bulk, cached for a run) ───────── */

const CHANNELS: ContactChannel[] = ["whatsapp", "email", "sms", "call"];

export type PolicyCache = {
  facts: Map<number, PolicyFacts>;
  load: (ids: number[]) => Promise<void>;
  note: (customerId: number, m: RecentMessage) => void;
};

export function createPolicyCache(now: Date): PolicyCache {
  const facts = new Map<number, PolicyFacts>();
  return {
    facts,
    note(customerId, m) {
      facts.get(customerId)?.recent.push(m);
    },
    async load(ids) {
      const need = [...new Set(ids)].filter((id) => !facts.has(id));
      if (!need.length) return;
      const since = new Date(now.getTime() - 7 * DAY);
      const chunks: number[][] = [];
      for (let i = 0; i < need.length; i += 2000) chunks.push(need.slice(i, i + 2000));
      for (const ids of chunks) {
        const [custs, cons, deals, comms] = await Promise.all([
          db
            .select({ id: schema.customers.id, serviceHold: schema.customers.serviceHold, holdReason: schema.customers.serviceHoldReason, consentMarketing: schema.customers.consentMarketing, ownerTeam: schema.customers.ownerTeam, ownerUser: schema.customers.ownerUser })
            .from(schema.customers)
            .where(inArray(schema.customers.id, ids)),
          db.select().from(schema.consents).where(inArray(schema.consents.customerId, ids)),
          db
            .select({ customerId: schema.deals.customerId })
            .from(schema.deals)
            .where(and(inArray(schema.deals.customerId, ids), inArray(schema.deals.stage, ["contact", "needs", "recommendation", "site_visit", "proposal", "negotiation"]), isNull(schema.deals.holdStatus))),
          db
            .select({ customerId: schema.communications.customerId, at: schema.communications.createdAt, purpose: schema.communications.purpose, subject: schema.communications.subject, kind: schema.communications.kind, body: schema.communications.body, automationKey: schema.communications.automationKey, status: schema.communications.status, sentBy: schema.communications.sentBy })
            .from(schema.communications)
            .where(and(inArray(schema.communications.customerId, ids), gte(schema.communications.createdAt, since), eq(schema.communications.direction, "outbound"))),
        ]);
        const openOpp = new Set(deals.map((d) => d.customerId));
        for (const c of custs) {
          const mine = cons.filter((x) => x.customerId === c.id);
          const map = new Map(mine.map((x) => [`${x.channel}:${x.purpose}`, x.granted]));
          const legacy = c.consentMarketing;
          facts.set(c.id, {
            consent: (ch, p) => {
              const v = map.get(`${ch}:${p}`);
              if (v !== undefined) return v;
              if (mine.length) return undefined; // Part B record exists: missing = not given
              // Part A customers: the CRM's single marketing-consent flag covers email & WhatsApp promotions.
              if (p === "promotional") return ch === "email" || ch === "whatsapp" ? legacy : undefined;
              return undefined;
            },
            serviceHold: c.serviceHold,
            holdReason: c.holdReason,
            ownerTeam: c.ownerTeam ?? null,
            ownerUser: c.ownerUser ?? null,
            salesOwnsOpenOpportunity: openOpp.has(c.id),
            recent: comms
              .filter((m) => m.customerId === c.id && m.status !== "blocked" && m.status !== "suppressed")
              .map((m) => ({ at: m.at, purpose: m.purpose, dedupeKey: dedupeKeyOf(m), team: m.sentBy })),
          });
        }
      }
    },
  };
}

/** One-off check (outside a batched run). */
export async function canContact(req: ContactRequest, now: Date, cache?: PolicyCache): Promise<PolicyDecision> {
  const c = cache ?? createPolicyCache(now);
  await c.load([req.customerId]);
  const f = c.facts.get(req.customerId);
  if (!f) return { allow: false, rule: "consent", reason: "Unknown customer" };
  return decideContact(req, f, now);
}

export const CONSENT_MATRIX = CHANNELS.flatMap((channel) => (["service", "transactional", "promotional"] as Purpose[]).map((purpose) => ({ channel, purpose })));
