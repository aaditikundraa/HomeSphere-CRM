import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx } from "@/lib/core";
import { TICKET_CATEGORIES } from "@/lib/engine/scoring";
import { AutomationTag, Card, Chip, PageHeader, PriorityBadge, ReadOnlyBanner, fmtDate, relTime } from "@/components/ui";
import { Customer360Panel } from "@/components/Customer360Panel";
import { Timeline } from "@/components/Timeline";
import { overridePriorityAction, resolveTicketAction, startTicketAction } from "../../../../actions";

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const ctx = await getCtx();
  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound();
  const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, id));
  if (!t) notFound();
  const runs = await db
    .select()
    .from(schema.automationRuns)
    .where(and(eq(schema.automationRuns.customerId, t.customerId)))
    .orderBy(desc(schema.automationRuns.id))
    .limit(8);
  const canAct = session.team === "service" || session.team === "manager";
  const back = `/service/tickets/${t.id}`;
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
                      <select name="csat" className="input w-24" defaultValue="9">
                        {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => <option key={n}>{n}</option>)}
                      </select>
                      <button className="btn-primary flex-1">Resolve</button>
                    </div>
                    <p className="text-[11px] text-muted">Resolving lifts any service hold, releases held renewals, and a CSAT ≥ 9 triggers a referral invitation.</p>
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
          <Customer360Panel customerId={t.customerId} now={ctx.now} />
          <Card title="Timeline">
            <Timeline customerId={t.customerId} limit={15} />
          </Card>
        </div>
      </div>
    </div>
  );
}
