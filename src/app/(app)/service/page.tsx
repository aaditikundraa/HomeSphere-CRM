import Link from "next/link";
import { asc, desc, eq, gte, inArray, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx } from "@/lib/core";
import { TICKET_CATEGORIES } from "@/lib/engine/scoring";
import { AutomationTag, Card, Chip, Empty, PageHeader, PriorityBadge, ReadOnlyBanner, ScoreBar, SegmentBadge, Stat, relTime } from "@/components/ui";
import { newTicketAction } from "../../actions";

const PRANK: Record<string, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };

export default async function ServiceHub() {
  const session = await requireSession();
  const ctx = await getCtx();
  const open = await db.select().from(schema.tickets).where(ne(schema.tickets.status, "resolved")).orderBy(asc(schema.tickets.createdAt));
  const ids = Array.from(new Set(open.map((t) => t.customerId)));
  const cust = ids.length ? await db.select().from(schema.customers).where(inArray(schema.customers.id, ids)) : [];
  const cmap = new Map(cust.map((c) => [c.id, c]));
  const agentRows = await db.select().from(schema.serviceAgents);
  const amap = new Map(agentRows.map((a) => [a.id, a]));
  const queue =
    ctx.mode === "legacy"
      ? open
      : [...open].sort((a, b) => PRANK[a.priority] - PRANK[b.priority] || b.priorityScore - a.priorityScore || a.createdAt.getTime() - b.createdAt.getTime());
  const breaches = open.filter((t) => t.slaDueAt && t.slaDueAt < ctx.now);
  const escalated = open.filter((t) => t.status === "escalated");
  const risk = await db.select().from(schema.customers).where(gte(schema.customers.churnScore, 30)).orderBy(desc(schema.customers.churnScore)).limit(8);
  const holds = await db.select().from(schema.customers).where(eq(schema.customers.serviceHold, true));
  const allCustomers = await db.select({ id: schema.customers.id, name: schema.customers.name, businessName: schema.customers.businessName, segment: schema.customers.segment }).from(schema.customers).where(eq(schema.customers.status, "customer")).orderBy(asc(schema.customers.name));
  const canAct = session.team === "service" || session.team === "manager";

  return (
    <div>
      <PageHeader
        team="service"
        title="Service hub"
        subtitle="One queue for every channel, ordered by urgency and relationship — not arrival time. Agents see the whole customer, risky complaints reach a senior manager early, and selling pauses until the customer is made whole."
        actions={canAct ? <a href="#new-ticket" className="btn-primary">+ New ticket</a> : undefined}
      />
      <ReadOnlyBanner team="service" userTeam={session.team} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Stat label="Open tickets" value={open.length} color="#3F9A96" />
        <Stat label="P1 open" value={open.filter((t) => t.priority === "P1").length} color="#dc2626" />
        <Stat label="SLA breached" value={breaches.length} color={breaches.length ? "#b45309" : undefined} />
        <Stat label="Escalated · on hold" value={`${escalated.length} · ${holds.length}`} hint="service holds pause selling" />
        <Stat label="Churn risk ≥ 50" value={risk.filter((r) => r.churnScore >= 50).length} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_340px]">
        <Card
          accent="#3F9A96"
          title={ctx.mode === "legacy" ? "Service queue — first come, first served" : "Priority queue"}
          subtitle={ctx.mode === "legacy" ? "Legacy: processed strictly in arrival order" : "Sorted by priority → score → age"}
          actions={<AutomationTag k="V1" />}
        >
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr><th>#</th><th>Priority</th><th>Customer</th><th>Issue</th><th>Queue · agent</th><th>Age / SLA</th><th>Status</th></tr>
              </thead>
              <tbody>
                {queue.slice(0, 40).map((t, i) => {
                  const c = cmap.get(t.customerId);
                  const breached = t.slaDueAt && t.slaDueAt < ctx.now;
                  return (
                    <tr key={t.id} className={t.priority === "P1" && ctx.mode !== "legacy" ? "bg-red-50/40" : ""}>
                      <td className="text-xs text-muted">{i + 1}</td>
                      <td>
                        <PriorityBadge p={t.priority} />
                        {ctx.mode !== "legacy" && <div className="mt-1"><ScoreBar value={t.priorityScore} color="#3F9A96" /></div>}
                      </td>
                      <td>
                        <Link href={`/customers/${t.customerId}`} className="font-medium hover:text-brand-teal-dark">{c?.businessName ?? c?.name}</Link>
                        <div className="mt-0.5">{c && <SegmentBadge s={c.segment} short />}</div>
                      </td>
                      <td>
                        <Link href={`/service/tickets/${t.id}`} className="font-medium hover:text-brand-teal-dark">{session.team === "marketing" ? "Service interaction 🔒" : t.subject}</Link>
                        <div className="mt-0.5 flex flex-wrap gap-1 text-xs text-muted">
                          {t.channel}
                          {t.source === "telemetry" && <Chip tone="blue">proactive</Chip>}
                          {t.source === "social" && <Chip tone="red">social</Chip>}
                          {(t.sentiment === "negative" || t.sentiment === "very_negative") && <Chip tone="red">{t.sentiment.replace("_", " ")}</Chip>}
                        </div>
                      </td>
                      <td className="text-xs">{t.queue}{t.assignedAgentId && <div className="font-semibold text-ink">{amap.get(t.assignedAgentId)?.name}</div>}</td>
                      <td className="text-xs">
                        {relTime(t.createdAt, ctx.now)}
                        <div className={breached ? "font-semibold text-red-600" : "text-muted"}>{t.slaDueAt ? (breached ? "SLA breached" : `due ${relTime(t.slaDueAt, ctx.now)}`) : ""}</div>
                      </td>
                      <td>
                        <Chip tone={t.status === "escalated" ? "red" : t.status === "in_progress" ? "teal" : "slate"}>{t.status.replace("_", " ")}</Chip>
                        {t.escalationLevel > 0 && <div className="mt-1"><Chip tone={t.escalationLevel >= 3 ? "red" : t.escalationLevel === 2 ? "amber" : "slate"}>L{t.escalationLevel}</Chip></div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!queue.length && <Empty>Queue is empty.</Empty>}
          </div>
        </Card>

        <div className="space-y-6">
          <Card title="Escalations & service holds" actions={<AutomationTag k="V4" />}>
            {holds.length ? (
              <ul className="divide-y divide-line">
                {holds.map((c) => (
                  <li key={c.id} className="px-5 py-3 text-sm">
                    <Link href={`/customers/${c.id}`} className="font-semibold hover:text-brand-teal-dark">{c.businessName ?? c.name}</Link>
                    <div className="mt-0.5 text-xs text-red-700">{c.serviceHoldReason}</div>
                    <div className="mt-1 text-[11px] text-muted">Marketing suppressed · Sales paused · renewals held</div>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>No customers on hold.</Empty>
            )}
          </Card>
          <Card title="Churn watch" subtitle="8 disengagement signals" actions={<AutomationTag k="V5" />}>
            <ul className="divide-y divide-line">
              {risk.map((c) => (
                <li key={c.id} className="px-5 py-2.5">
                  <div className="flex items-center justify-between">
                    <Link href={`/customers/${c.id}`} className="text-sm font-medium hover:text-brand-teal-dark">{c.businessName ?? c.name}</Link>
                    <ScoreBar value={c.churnScore} color={c.churnScore >= 50 ? "#dc2626" : "#d97706"} />
                  </div>
                  <div className="mt-0.5 line-clamp-1 text-[11px] text-muted">{c.churnReasons.join(" · ")}</div>
                </li>
              ))}
              {!risk.length && <Empty>No customers at risk.</Empty>}
            </ul>
          </Card>
          <Card title="Quick links">
            <div className="grid gap-2 p-4">
              <Link href="/service/chat" className="btn-secondary justify-start">🤖 Test the WhatsApp self-service bot</Link>
              <Link href="/service/visits" className="btn-secondary justify-start">🚚 Installation & field visits</Link>
            </div>
          </Card>
        </div>
      </div>

      {canAct && (
        <Card className="mt-6" title="Log a ticket from any channel" accent="#3F9A96">
          <form id="new-ticket" action={newTicketAction} className="grid gap-4 px-5 py-5 md:grid-cols-3">
            <input type="hidden" name="back" value="/service" />
            <div>
              <label className="label">Customer</label>
              <select name="customerId" className="input" required defaultValue="">
                <option value="" disabled>Choose…</option>
                {allCustomers.map((c) => <option key={c.id} value={c.id}>{c.businessName ? `${c.businessName} (${c.name})` : c.name} · {c.segment}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Channel</label>
              <select name="channel" className="input">{["Phone", "WhatsApp", "App", "Email", "Website", "Technician", "Service engineer"].map((c) => <option key={c}>{c}</option>)}</select>
            </div>
            <div>
              <label className="label">Category</label>
              <select name="category" className="input">{Object.entries(TICKET_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
            </div>
            <div className="md:col-span-3"><label className="label">Subject</label><input name="subject" className="input" required /></div>
            <div className="md:col-span-3"><label className="label">What did the customer say? (used for sentiment)</label><textarea name="description" className="input min-h-20" /></div>
            <div className="md:col-span-3"><button className="btn-primary">Create ticket & prioritise</button></div>
          </form>
        </Card>
      )}
    </div>
  );
}
