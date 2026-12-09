import Link from "next/link";
import { and, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { DAY, getCtx } from "@/lib/core";
import { AutomationTag, Card, Chip, PageHeader, SegmentBadge } from "@/components/ui";
import { JourneyDiagram } from "@/components/JourneyDiagram";

export const dynamic = "force-dynamic";

const STAGES = [
  { key: "acquisition", e: "Ad, page view, guide download", d: "Who is this? consent?", u: "HS-ID, identifiers, consent", name: "Acquisition", team: "Marketing", color: "#5C2F8C", event: "Ad click, page view, guide download, exhibition form", decision: "Who is this? Link cookie / email to an HS-ID; check consent per channel", update: "HS-ID, identifiers, source, consent", codes: ["M1"] },
  { key: "qualification", e: "Repeat visits, consult request", d: "Score → MQL? Hot or Warm SLA", u: "Score & reasons, stage", name: "Qualification", team: "Marketing", color: "#5C2F8C", event: "Repeat visits, downloads, consultation request", decision: "Fit + intent score; MQL? Hot or Warm and the SLA", update: "Score & reasons, stage, nurture track", codes: ["M1", "M2", "M4"] },
  { key: "consultation", e: "Hand-off accepted, call, visit", d: "Which rep? consultant?", u: "Owner, context pack, deal", name: "Consultation", team: "Sales", color: "#31318C", event: "Hand-off accepted, call, site visit", decision: "Which rep (S1)? Consultant needed (S2)? Nurture stops — Sales owns", update: "Owner, hand-off & context pack, deal stage", codes: ["S1", "S2", "S3"] },
  { key: "conversion", e: "Proposal, negotiation", d: "Next-best action, discount", u: "Deal value, stage, reason", name: "Conversion", team: "Sales", color: "#31318C", event: "Proposal sent, negotiation, financing", decision: "Next-best action; discount within limits or approval", update: "Deal value, probability, close date, lost reason", codes: ["S4", "S5"] },
  { key: "installation", e: "Order won → install", d: "Handover, onboarding", u: "Devices, Care, owner", name: "Installation", team: "Service", color: "#3F9A96", event: "Order won → installation booked", decision: "Handover pack to technician; onboarding day 3 / 7 / 30", update: "Products, devices, Care start, owner → Service", codes: ["V3"] },
  { key: "usage", e: "Device heartbeats, app use", d: "Daily health; stale > 7 days", u: "Health, last seen, usage", name: "Usage", team: "Service", color: "#3F9A96", event: "Device heartbeats, app sessions", decision: "Daily health score; stale after 7 days silent", update: "Health & reasons, last seen, usage change", codes: ["V5"] },
  { key: "service", e: "Ticket, complaint, alert", d: "P1–P4? service hold?", u: "Ticket, hold flag, CSAT", name: "Service", team: "Service", color: "#3F9A96", event: "Ticket on any channel, complaint, telemetry alert", decision: "P1–P4; 3rd complaint or P1 → service hold (priority: safety first)", update: "Ticket, hold flag & reason, CSAT", codes: ["V1", "V2", "V4"] },
  { key: "renewal", e: "Care renewal due", d: "Billing fresh? health gate", u: "Care status & date", name: "Renewal", team: "Service", color: "#a16207", event: "Care renewal due, warranty ending", decision: "Billing fresh? Hold active? Health gate before any reminder", update: "Care status & renewal date", codes: ["V5"] },
  { key: "development", e: "New need, promoter", d: "Gate → cross-sell / referral", u: "Opportunity, referral lead", name: "Development", team: "Sales", color: "#31318C", event: "New need, promoter survey, new branch", decision: "Health gate → cross-sell or referral ask", update: "New opportunity, referral lead", codes: ["S5", "V5", "M3"] },
] as const;
type StageKey = (typeof STAGES)[number]["key"];

const LOOPS = [
  { code: "L1", from: "Conversion", to: "Qualification", text: "Rejected or lost → back to Marketing nurture with the reason (M5)." },
  { code: "L2", from: "Service", to: "Consultation · Development", text: "P1 or 3rd complaint → service hold pauses Marketing and Sales (V4)." },
  { code: "L3", from: "Usage", to: "Consultation", text: "Healthy customer with a new need → new Sales opportunity (S5)." },
  { code: "L4", from: "Development", to: "Acquisition", text: "Promoter (CSAT ≥ 4/5) → referral ask → trusted lead." },
  { code: "L5", from: "Renewal", to: "Renewal", text: "Lapsed Care → win-back, only if the health gate passes (V5)." },
];

export default async function JourneyPage({ searchParams }: { searchParams: Promise<{ stage?: string }> }) {
  const ctx = await getCtx();
  const sel = (await searchParams).stage as StageKey | undefined;
  const customers = await db.select().from(schema.customers).where(isNull(schema.customers.mergedIntoId));
  const ids = customers.map((c) => c.id);
  const [leads, deals, tickets, visits] = ids.length
    ? await Promise.all([
        db.select({ customerId: schema.leads.customerId, stage: schema.leads.stage }).from(schema.leads).where(inArray(schema.leads.customerId, ids)),
        db.select({ customerId: schema.deals.customerId, stage: schema.deals.stage }).from(schema.deals).where(inArray(schema.deals.customerId, ids)),
        db.select({ customerId: schema.tickets.customerId }).from(schema.tickets).where(and(inArray(schema.tickets.customerId, ids), inArray(schema.tickets.status, ["open", "in_progress", "escalated"]))),
        db.select({ customerId: schema.appointments.customerId }).from(schema.appointments).where(and(inArray(schema.appointments.customerId, ids), inArray(schema.appointments.type, ["installation"]), inArray(schema.appointments.status, ["scheduled", "en_route", "rescheduled"]))),
      ])
    : [[], [], [], []];
  const set = (rows: { customerId: number }[]) => new Set(rows.map((r) => r.customerId));
  const openTicket = set(tickets);
  const installing = set(visits);
  const dealStages = new Map<number, string[]>();
  for (const d of deals) if (!["won", "lost"].includes(d.stage)) dealStages.set(d.customerId, [...(dealStages.get(d.customerId) ?? []), d.stage]);
  const leadStages = new Map<number, string[]>();
  for (const l of leads) leadStages.set(l.customerId, [...(leadStages.get(l.customerId) ?? []), l.stage]);

  const stageOf = (c: (typeof customers)[number]): StageKey => {
    const ds = dealStages.get(c.id) ?? [];
    if (c.status === "customer") {
      if (openTicket.has(c.id) || c.serviceHold) return "service";
      if (installing.has(c.id) || ctx.now.getTime() - c.createdAt.getTime() < 30 * DAY) return "installation";
      if (c.careStatus === "expired" || (c.careRenewalDate && c.careRenewalDate.getTime() - ctx.now.getTime() < 30 * DAY && c.careRenewalDate > ctx.now)) return "renewal";
      if (ds.length) return "development";
      return "usage";
    }
    if (ds.some((s) => s === "proposal" || s === "negotiation")) return "conversion";
    if (ds.length) return "consultation";
    const ls = leadStages.get(c.id) ?? [];
    if (ls.some((s) => ["nurture", "mql", "accepted", "rejected"].includes(s))) return "qualification";
    return "acquisition";
  };
  const byStage = new Map<StageKey, typeof customers>();
  for (const c of customers) {
    const k = stageOf(c);
    byStage.set(k, [...(byStage.get(k) ?? []), c]);
  }
  const chosen = STAGES.find((s) => s.key === sel);

  return (
    <div>
      <PageHeader title="Unified journey" subtitle="Nine stages, one record, one owner at a time. Click a stage to see who is in it now." />
      <Card title="One diagram: the unified journey" subtitle="Events, owning teams, decisions and CRM updates at every stage, with the five loops — including the service → sales and service → marketing hand-offs" accent="#2f7f7b">
        <div className="overflow-x-auto px-3 py-3" data-testid="journey-diagram">
          <JourneyDiagram selected={sel} stages={STAGES.map((s) => ({ key: s.key, name: s.name, team: s.team, color: s.color, e: s.e, d: s.d, u: s.u, n: byStage.get(s.key)?.length ?? 0 }))} />
        </div>
      </Card>

      <div className="mt-6 grid gap-3 sm:grid-cols-3 xl:grid-cols-9">
        {STAGES.map((s, i) => {
          const n = byStage.get(s.key)?.length ?? 0;
          const on = s.key === sel;
          return (
            <Link key={s.key} href={on ? "?" : `?stage=${s.key}`} className={`card block px-3 py-3 transition hover:shadow-md ${on ? "ring-2" : ""}`} style={{ borderTop: `3px solid ${s.color}`, ["--tw-ring-color" as string]: s.color }}>
              <div className="text-[10px] font-bold uppercase tracking-wide" style={{ color: s.color }}>{i + 1} · {s.team}</div>
              <div className="mt-0.5 text-sm font-semibold">{s.name}</div>
              <div className="mt-1 text-2xl font-bold tabular-nums">{n}</div>
              <div className="text-[10px] text-muted">customers now</div>
            </Link>
          );
        })}
      </div>

      {chosen && (
        <Card className="mt-6" title={`${chosen.name} — ${byStage.get(chosen.key)?.length ?? 0} customers`} subtitle={`Owner: ${chosen.team}`} accent={chosen.color}>
          <ul className="grid gap-x-6 divide-y divide-line px-5 py-2 text-sm md:grid-cols-2 md:divide-y-0">
            {(byStage.get(chosen.key) ?? []).slice(0, 40).map((c) => (
              <li key={c.id} className="flex items-center gap-2 py-1.5">
                <SegmentBadge s={c.segment} />
                <Link href={`/customers/${c.id}`} className="font-medium hover:underline">{c.name}</Link>
                <span className="text-xs text-muted">{c.city}</span>
                {c.serviceHold && <Chip tone="red">hold</Chip>}
                {c.ownerTeam && <Chip tone="slate">owner: {c.ownerTeam}{c.ownerUser ? ` · ${c.ownerUser}` : ""}</Chip>}
              </li>
            ))}
            {!(byStage.get(chosen.key) ?? []).length && <li className="py-2 text-muted">Nobody in this stage right now.</li>}
          </ul>
        </Card>
      )}

      <Card className="mt-6" title="What happens at each stage" accent="#2f7f7b">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-muted"><th className="px-5 py-2">Stage</th><th>Owning team</th><th>Event</th><th>Decision</th><th>CRM update</th><th className="pr-5">Automations</th></tr></thead>
            <tbody>
              {STAGES.map((s, i) => (
                <tr key={s.key} className="border-t border-line align-top">
                  <td className="px-5 py-2 text-sm font-semibold">{i + 1}. {s.name}</td>
                  <td className="py-2 pr-3" style={{ color: s.color }}>{s.team}</td>
                  <td className="py-2 pr-3">{s.event}</td>
                  <td className="py-2 pr-3">{s.decision}</td>
                  <td className="py-2 pr-3">{s.update}</td>
                  <td className="py-2 pr-5"><div className="flex flex-wrap gap-1">{s.codes.map((k) => <AutomationTag key={k} k={k} />)}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="mt-6" title="The five loops" subtitle="Where the journey turns back on itself" accent="#b45309">
        <ul className="divide-y divide-line">
          {LOOPS.map((l) => (
            <li key={l.code} className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm">
              <Chip tone="amber">{l.code}</Chip>
              <span className="text-xs text-muted">{l.from} ↻ {l.to}</span>
              <span>{l.text}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
