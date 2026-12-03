import Link from "next/link";
import { desc, gte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx, inr, DAY } from "@/lib/core";
import { CATALOG, TEAM_META } from "@/lib/engine/catalog";
import { AutomationTag, Card, PageHeader, Stat, relTime } from "@/components/ui";
import { ArrowRight } from "lucide-react";

export default async function Overview() {
  const session = await requireSession();
  const ctx = await getCtx();
  const since30 = new Date(ctx.now.getTime() - 30 * DAY);
  const [leads, deals, tickets, customers, runs, pendingApprovals] = await Promise.all([
    db.select().from(schema.leads),
    db.select().from(schema.deals),
    db.select().from(schema.tickets),
    db.select({ id: schema.customers.id, status: schema.customers.status, churnScore: schema.customers.churnScore, serviceHold: schema.customers.serviceHold }).from(schema.customers),
    db.select().from(schema.automationRuns).orderBy(desc(schema.automationRuns.id)).limit(12),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.approvals).where(sql`status = 'pending'`),
  ]);
  const recentLeads = leads.filter((l) => l.createdAt >= since30);
  const mqls = leads.filter((l) => ["mql", "accepted", "converted"].includes(l.stage));
  const open = deals.filter((d) => !["won", "lost"].includes(d.stage));
  const won = deals.filter((d) => d.stage === "won").length;
  const lost = deals.filter((d) => d.stage === "lost").length;
  const openTickets = tickets.filter((t) => t.status !== "resolved");
  const byP = (p: string) => openTickets.filter((t) => t.priority === p).length;
  const atRisk = customers.filter((c) => c.status === "customer" && c.churnScore >= 50).length;
  const holds = customers.filter((c) => c.serviceHold).length;
  const runCounts = await db
    .select({ key: schema.automationRuns.automationKey, n: sql<number>`count(*)::int` })
    .from(schema.automationRuns)
    .where(gte(schema.automationRuns.createdAt, new Date(ctx.now.getTime() - 30 * DAY)))
    .groupBy(schema.automationRuns.automationKey);
  const runMap = new Map(runCounts.map((r) => [r.key, Number(r.n)]));

  const journey = [
    { label: "Enquiries (30d)", value: recentLeads.length, color: "#5C2F8C" },
    { label: "Nurturing", value: leads.filter((l) => l.stage === "nurture").length, color: "#5C2F8C" },
    { label: "MQLs", value: mqls.length, color: "#4A3B9C" },
    { label: "Open opportunities", value: open.length, color: "#31318C" },
    { label: "Customers", value: customers.filter((c) => c.status === "customer").length, color: "#35619A" },
    { label: "Open tickets", value: openTickets.length, color: "#4A97A9" },
    { label: "At churn risk", value: atRisk, color: "#3F9A96" },
  ];
  const maxJ = Math.max(...journey.map((j) => j.value), 1);

  return (
    <div>
      <PageHeader
        title={`Good ${Number(ctx.now.toLocaleString("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" })) < 12 ? "morning" : "afternoon"}, ${session.name.split(" ")[0]}`}
        subtitle="One HomeSphere connects Marketing, Sales and Service around a single customer view. Every automation below has a trigger, decision rules, automated actions and a human checkpoint."
        actions={
          <>
            <Link href="/demo" className="btn-primary">Run a scenario</Link>
            <Link href="/coverage" className="btn-secondary">Brief coverage</Link>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="MQL rate" value={`${leads.length ? Math.round((mqls.length / leads.length) * 100) : 0}%`} hint={`${mqls.length} of ${leads.length} leads qualified`} color="#5C2F8C" />
        <Stat label="Open pipeline" value={inr(open.reduce((s, d) => s + d.value, 0))} hint={`Weighted ${inr(Math.round(open.reduce((s, d) => s + (d.value * d.probability) / 100, 0)))} · win rate ${won + lost ? Math.round((won / (won + lost)) * 100) : 0}%`} color="#31318C" />
        <Stat label="Open tickets" value={openTickets.length} hint={`P1 ${byP("P1")} · P2 ${byP("P2")} · P3 ${byP("P3")} · P4 ${byP("P4")}`} color="#35619A" />
        <Stat label="Relationship watch" value={`${atRisk} at risk`} hint={`${holds} on service hold · ${Number(pendingApprovals[0].n)} approvals pending`} color="#3F9A96" />
      </div>

      <Card className="mt-6" title="Customer journey — one connected view" subtitle="Awareness → Enquiry → Lead → Qualification → Opportunity → Purchase → Service → Renewal / Cross-sell → Advocacy">
        <div className="grid grid-cols-7 gap-2 px-5 py-5">
          {journey.map((j) => (
            <div key={j.label} className="flex flex-col items-center">
              <div className="flex h-28 w-full items-end justify-center rounded-lg bg-canvas">
                <div className="w-3/5 rounded-t-md" style={{ height: `${Math.max(8, (j.value / maxJ) * 100)}%`, background: j.color }} />
              </div>
              <div className="mt-2 text-lg font-bold" style={{ color: j.color }}>{j.value}</div>
              <div className="text-center text-[11px] leading-tight text-muted">{j.label}</div>
            </div>
          ))}
        </div>
      </Card>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        {(["marketing", "sales", "service"] as const).map((t) => (
          <Card key={t} accent={TEAM_META[t].color} title={<span style={{ color: TEAM_META[t].color }}>{TEAM_META[t].label} automations</span>} subtitle={TEAM_META[t].journey} actions={<Link href={`/${t}`} className="btn-ghost btn-sm">Open hub <ArrowRight size={14} /></Link>}>
            <ul className="divide-y divide-line">
              {CATALOG.filter((a) => a.team === t).map((a) => (
                <li key={a.key} className="flex items-center gap-3 px-5 py-2.5">
                  <AutomationTag k={a.key} />
                  <Link href={`/automations/${a.key}`} className="flex-1 text-sm hover:text-brand-indigo">{a.name}</Link>
                  <span className="text-xs tabular-nums text-muted">{runMap.get(a.key) ?? 0} runs</span>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>

      <Card className="mt-6" title="Latest automation activity" actions={<Link href="/automations/log" className="btn-ghost btn-sm">Full log <ArrowRight size={14} /></Link>}>
        <ul className="divide-y divide-line">
          {runs.length === 0 && <li className="px-5 py-8 text-center text-sm text-muted">No automations have run yet — open the Demo control panel.</li>}
          {runs.map((r) => (
            <li key={r.id} className="flex items-start gap-3 px-5 py-3">
              <AutomationTag k={r.automationKey} />
              <div className="min-w-0 flex-1">
                <div className="text-sm"><span className="font-medium">{r.triggerEvent}</span> → {r.actions[0]}</div>
                <div className="text-xs text-muted">{r.outcome.replace("_", " ")} · {r.mode === "legacy" ? "legacy mode" : "One HomeSphere"}</div>
              </div>
              <span className="text-xs text-muted">{relTime(r.createdAt, ctx.now)}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
