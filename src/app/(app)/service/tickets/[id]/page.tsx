import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx } from "@/lib/core";
import { ESCALATION_LABEL, TICKET_CATEGORIES } from "@/lib/engine/scoring";
import { AutomationTag, Card, Chip, PageHeader, PriorityBadge, ReadOnlyBanner, fmtDate, relTime } from "@/components/ui";
import { Customer360Panel } from "@/components/Customer360Panel";
import { Timeline } from "@/components/Timeline";
import { AgentAssist } from "@/components/AgentAssist";
import { MASK, roleOf, ticketView } from "@/lib/engine/shared/access";
import { answerSurveyAction, overridePriorityAction, reassignAgentAction, resolveTicketAction, startTicketAction } from "../../../../actions";

function EscalationChip({ level }: { level: number }) {
  return <Chip tone={level >= 3 ? "red" : level === 2 ? "amber" : "slate"}>{level >= 3 ? "L3 · manager" : level === 2 ? "L2 · team lead" : "L1 · agent warned"}</Chip>;
}

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const ctx = await getCtx();
  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound();
  const [raw] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, id));
  if (!raw) notFound();
  const role = roleOf(session.team);
  if (role === "marketing") {
    return (
      <div>
        <PageHeader team="service" title="Service case restricted" subtitle="Part B field access: Marketing sees identity, consent, engagement, scores, segment and the hold flag — never case notes." />
        <Card title="Why you can't see this"><p className="px-5 py-4 text-sm text-muted">{MASK}. Open the customer record to see whether a service hold is active.</p></Card>
      </div>
    );
  }
  const t = ticketView(raw, role);
  const runs = await db
    .select()
    .from(schema.automationRuns)
    .where(and(eq(schema.automationRuns.customerId, t.customerId)))
    .orderBy(desc(schema.automationRuns.id))
    .limit(8);
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, t.customerId));
  const agents = await db.select().from(schema.serviceAgents);
  const agent = agents.find((a) => a.id === t.assignedAgentId);
  const canAct = session.team === "service" || session.team === "manager";
  const back = `/service/tickets/${t.id}`;
  const complaintNumber = t.isComplaint
    ? (await db.select({ id: schema.tickets.id, at: schema.tickets.createdAt }).from(schema.tickets).where(and(eq(schema.tickets.customerId, t.customerId), eq(schema.tickets.isComplaint, true)))).filter((x) => x.at <= t.createdAt).length
    : undefined;
  const breached = t.slaDueAt && t.slaDueAt < ctx.now && t.status !== "resolved";

  return (
    <div>
      <PageHeader
        team="service"
        title={`#${t.id} · ${t.subject}`}
        subtitle={`${TICKET_CATEGORIES[t.category]?.label ?? t.category} · via ${t.channel} · ${fmtDate(t.createdAt, true)}`}
        actions={<Link href="/service" className="btn-secondary">← Queue</Link>}
      />
      <ReadOnlyBanner team="service" userTeam={session.team} />
      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Card accent="#3F9A96" title="Ticket" actions={<AutomationTag k="V1" />}>
            <div className="space-y-4 px-5 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <PriorityBadge p={t.priority} />
                <Chip tone={t.status === "escalated" ? "red" : t.status === "resolved" ? "green" : "teal"}>{t.status.replace("_", " ")}</Chip>
                <Chip tone="slate">{t.queue}</Chip>
                <Chip tone={t.sentiment.includes("negative") ? "red" : t.sentiment === "positive" ? "green" : "slate"}>sentiment: {t.sentiment.replace("_", " ")}</Chip>
                {t.source !== "customer" && <Chip tone="blue">source: {t.source}</Chip>}
                {t.slaDueAt && t.status !== "resolved" && <Chip tone={breached ? "red" : "slate"}>{breached ? "SLA breached" : `SLA due ${relTime(t.slaDueAt, ctx.now)}`}</Chip>}
                {t.escalationLevel > 0 && <EscalationChip level={t.escalationLevel} />}
                {c?.entitlement === "amc" && <Chip tone="violet">Business AMC · 4 h SLA</Chip>}
                {c?.entitlement === "care" && <Chip tone="teal">HomeSphere Care</Chip>}
              </div>
              <div className="grid gap-3 rounded-lg border border-line p-3 text-sm md:grid-cols-2">
                <div>
                  <div className="label">Assigned agent</div>
                  <div className="font-semibold">{agent ? `${agent.name} · ${agent.city}` : t.mode === "legacy" ? "General queue (legacy: no named owner)" : "Team queue"}</div>
                  {t.agentReason.length > 0 && (
                    <ul className="mt-1 space-y-0.5 text-xs text-muted">
                      <li className="font-semibold text-ink">Why this agent:</li>
                      {t.agentReason.map((r, i) => <li key={i}>• {r}</li>)}
                    </ul>
                  )}
                </div>
                <div>
                  <div className="label">Escalation matrix</div>
                  <div className="font-semibold">{ESCALATION_LABEL[t.escalationLevel] ?? "On track"}</div>
                  <div className="mt-1 text-xs text-muted">75% of SLA → agent · breach → team lead (L2) · 2× SLA → service manager (L3). SLA {t.slaHours ?? "—"} h.</div>
                  {canAct && t.status !== "resolved" && (
                    <form action={reassignAgentAction} className="mt-2 flex gap-2">
                      <input type="hidden" name="ticketId" value={t.id} /><input type="hidden" name="back" value={back} />
                      <select name="agentId" className="input py-1 text-xs" defaultValue={t.assignedAgentId ?? ""}>
                        {agents.filter((a) => a.level !== "manager").map((a) => <option key={a.id} value={a.id}>{a.name} — {a.skills.join(", ")}</option>)}
                      </select>
                      <button className="btn-secondary btn-sm">Reassign</button>
                    </form>
                  )}
                </div>
              </div>
              <p className="whitespace-pre-line rounded-lg bg-canvas p-3 text-sm">{t.description}</p>
              <div>
                <div className="label">Why {t.priority}? (score {t.priorityScore})</div>
                <ul className="mt-1 space-y-1 text-sm">
                  {t.priorityReasons.map((r, i) => <li key={i}>• {r}</li>)}
                </ul>
              </div>
            </div>
          </Card>

          {canAct && t.status !== "resolved" && (
            <div className="grid gap-6 md:grid-cols-2">
              <Card title="Work the ticket">
                <div className="space-y-3 px-5 py-4">
                  {t.status === "open" && (
                    <form action={startTicketAction}>
                      <input type="hidden" name="ticketId" value={t.id} /><input type="hidden" name="back" value={back} />
                      <button className="btn-secondary w-full">Pick up ticket</button>
                    </form>
                  )}
                  <form action={resolveTicketAction} className="space-y-2">
                    <input type="hidden" name="ticketId" value={t.id} /><input type="hidden" name="back" value={back} />
                    <textarea name="note" className="input min-h-16" placeholder="Resolution note" defaultValue="Issue fixed and confirmed with the customer." />
                    <div className="flex items-center gap-2">
                      <label className="text-sm">CSAT</label>
                      <select name="csat" className="input w-48" defaultValue="">
                        <option value="">Send survey (auto)</option>
                        {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>Manual: {n}/5</option>)}
                      </select>
                      <button className="btn-primary flex-1">Resolve</button>
                    </div>
                    <p className="text-[11px] text-muted">Resolving lifts any service hold and releases held renewals. A CSAT/NPS survey goes out automatically (or enter the score by hand): CSAT ≤ 2 (or NPS ≤ 6) → callback, CSAT ≥ 4/5 → referral and review ask.</p>
                  </form>
                </div>
              </Card>
              <Card title="Override priority" subtitle="Humans can always overrule the model">
                <form action={overridePriorityAction} className="space-y-2 px-5 py-4">
                  <input type="hidden" name="ticketId" value={t.id} /><input type="hidden" name="back" value={back} />
                  <select name="priority" className="input" defaultValue={t.priority}>
                    {["P1", "P2", "P3", "P4"].map((p) => <option key={p}>{p}</option>)}
                  </select>
                  <input name="reason" className="input" placeholder="Reason (required)" />
                  <button className="btn-secondary w-full">Override</button>
                </form>
              </Card>
            </div>
          )}

          <AgentAssist t={t} customerName={c.name} entitlement={c.entitlement} complaintNumber={complaintNumber} canAct={canAct} back={back} />

          {canAct && t.status === "resolved" && (
            <Card title="Satisfaction survey" actions={<AutomationTag k="V4" />} subtitle={t.csat != null ? `Answered: CSAT ${t.csat}/5${t.nps != null ? ` · NPS ${t.nps}/10` : ""}` : t.surveySentAt ? `Survey sent ${fmtDate(t.surveySentAt, true)} — waiting for the customer` : "No survey sent"}>
              {t.csat == null && (
                <form action={answerSurveyAction} className="flex flex-wrap items-center gap-2 px-5 py-4 text-sm">
                  <input type="hidden" name="ticketId" value={t.id} /><input type="hidden" name="customerId" value={t.customerId} /><input type="hidden" name="back" value={back} />
                  <span className="font-medium">Customer answers survey</span>
                  CSAT <input name="csat" type="number" min={1} max={5} defaultValue={4} className="input w-16" />/5
                  NPS <input name="nps" type="number" min={0} max={10} defaultValue={4} className="input w-16" />
                  <button className="btn-secondary btn-sm">Simulate answer</button>
                </form>
              )}
            </Card>
          )}

          <Card title="Automations that ran for this customer">
            <ul className="divide-y divide-line">
              {runs.map((r) => (
                <li key={r.id} className="px-5 py-3">
                  <div className="flex items-center gap-2 text-sm"><AutomationTag k={r.automationKey} /> <span className="font-medium">{r.triggerEvent}</span> <span className="ml-auto text-xs text-muted">{relTime(r.createdAt, ctx.now)}</span></div>
                  <div className="mt-1 text-xs text-muted">{r.actions.slice(0, 3).join(" · ")}</div>
                  {r.humanStep && <div className="mt-1 text-xs font-medium text-brand-violet">👤 {r.humanStep}</div>}
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <div className="space-y-6">
          <Customer360Panel customerId={t.customerId} now={ctx.now} ticketId={t.isComplaint ? t.id : undefined} />
          <Card title="Timeline">
            <Timeline customerId={t.customerId} limit={15} back={back} />
          </Card>
        </div>
      </div>
    </div>
  );
}
