import Link from "next/link";
import { and, desc, eq, inArray, notInArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx, inr, DAY } from "@/lib/core";
import { PRODUCT_LABELS, STAGE_LABEL, dealPriority, isStalled, type Stage } from "@/lib/engine/scoring";
import { AutomationTag, Card, Chip, Empty, PageHeader, ReadOnlyBanner, SegmentBadge, Stat, relTime } from "@/components/ui";
import { acceptLeadAction, pinAction, rejectLeadAction } from "../../actions";
import { Pin, Sparkles, AlertTriangle } from "lucide-react";

export default async function SalesHub({ searchParams }: { searchParams: Promise<{ rep?: string }> }) {
  const session = await requireSession();
  const ctx = await getCtx();
  const sp = await searchParams;
  const reps = await db.select().from(schema.reps);
  const sellers = reps.filter((r) => r.role !== "consultant");
  const repId = sp.rep === "all" ? null : sp.rep ? Number(sp.rep) : session.repId ?? (session.team === "manager" ? null : null);
  const rep = repId ? reps.find((r) => r.id === repId) : null;

  const allOpen = await db.select().from(schema.deals).where(notInArray(schema.deals.stage, ["won", "lost"]));
  const open = repId ? allOpen.filter((d) => d.repId === repId) : allOpen;
  const custIds = Array.from(new Set(open.map((d) => d.customerId)));
  const customers = custIds.length ? await db.select().from(schema.customers).where(inArray(schema.customers.id, custIds)) : [];
  const cmap = new Map(customers.map((c) => [c.id, c]));

  const scored = open
    .map((d) => {
      const c = cmap.get(d.customerId)!;
      return { d, c, pr: dealPriority({ ...d, segment: c.segment, serviceHold: c.serviceHold, stage: d.stage as Stage }, ctx.now) };
    })
    .sort((a, b) => b.pr - a.pr);
  const top5 = scored.slice(0, 5);

  const mqlLeads = await db
    .select()
    .from(schema.leads)
    .where(repId ? and(eq(schema.leads.stage, "mql"), eq(schema.leads.assignedRepId, repId)) : eq(schema.leads.stage, "mql"))
    .orderBy(desc(schema.leads.score))
    .limit(10);
  const mqlCust = mqlLeads.length ? await db.select().from(schema.customers).where(inArray(schema.customers.id, mqlLeads.map((l) => l.customerId))) : [];
  const mcmap = new Map(mqlCust.map((c) => [c.id, c]));
  const routing = await db.select().from(schema.automationRuns).where(eq(schema.automationRuns.automationKey, "S1")).orderBy(desc(schema.automationRuns.id)).limit(6);
  const rcIds = routing.map((r) => r.customerId).filter(Boolean) as number[];
  const rc = rcIds.length ? await db.select().from(schema.customers).where(inArray(schema.customers.id, rcIds)) : [];
  const rcmap = new Map(rc.map((c) => [c.id, c]));

  const stalled = scored.filter((x) => isStalled({ stage: x.d.stage as Stage, stageEnteredAt: x.d.stageEnteredAt }, ctx.now));
  const quotesWaiting = open.filter((d) => d.quoteSentAt && (d.stage === "proposal" || d.stage === "negotiation"));
  const canAct = session.team === "sales" || session.team === "manager";

  return (
    <div>
      <PageHeader
        team="sales"
        title={rep ? `${rep.name}'s day` : "Sales team overview"}
        subtitle="Leads arrive pre-qualified and matched to the right rep. The CRM ranks today's work, keeps the pipeline updated, and recommends — never forces — the next best action."
        actions={
          <form className="flex items-center gap-2">
            <label className="text-xs font-semibold text-muted">Viewing</label>
            <select name="rep" defaultValue={repId ?? "all"} className="input w-56 py-1.5">
              <option value="all">Whole sales team</option>
              {sellers.map((r) => (
                <option key={r.id} value={r.id}>{r.name} · {r.role} · {r.city}</option>
              ))}
            </select>
            <button className="btn-secondary btn-sm">Go</button>
          </form>
        }
      />
      <ReadOnlyBanner team="sales" userTeam={session.team} />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Stat label="Open opportunities" value={open.length} color="#31318C" />
        <Stat label="Pipeline value" value={inr(open.reduce((s, d) => s + d.value, 0))} />
        <Stat label="Weighted forecast" value={inr(Math.round(open.reduce((s, d) => s + (d.value * d.probability) / 100, 0)))} hint="value × win probability" />
        <Stat label="Quotes awaiting reply" value={quotesWaiting.length} />
        <Stat label="Stalled" value={stalled.length} hint="time in stage above norm" color={stalled.length ? "#b45309" : undefined} />
      </div>

      <Card className="mt-6" accent="#31318C" title={<span className="flex items-center gap-2"><Sparkles size={16} className="text-brand-indigo" /> {rep ? "My Top 5 today" : "Team Top 5 today"}</span>} subtitle="Ranked by expected value × win probability × urgency (expiring quotes, stalled deals). Pin to keep a deal on the list." actions={<AutomationTag k="S4" />}>
        {top5.length ? (
          <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-5">
            {top5.map(({ d, c }, i) => (
              <div key={d.id} className="relative flex flex-col rounded-xl border border-line bg-[#fbfbfe] p-3.5">
                <div className="flex items-center justify-between">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-indigo text-xs font-bold text-white">{i + 1}</span>
                  {canAct && (
                    <form action={pinAction}>
                      <input type="hidden" name="dealId" value={d.id} />
                      <input type="hidden" name="back" value="/sales" />
                      <button title={d.pinned ? "Unpin" : "Pin"} className={d.pinned ? "text-brand-indigo" : "text-[#c2c1d4] hover:text-brand-indigo"}>
                        <Pin size={15} fill={d.pinned ? "currentColor" : "none"} />
                      </button>
                    </form>
                  )}
                </div>
                <Link href={`/sales/deals/${d.id}`} className="mt-2 line-clamp-2 text-sm font-semibold hover:text-brand-indigo">{c.businessName ?? c.name}</Link>
                <div className="mt-0.5 text-xs text-muted">{STAGE_LABEL[d.stage as Stage]} · {inr(d.value)} · {d.probability}%</div>
                {c.serviceHold && <div className="mt-2 flex items-center gap-1 text-[11px] font-semibold text-amber-700"><AlertTriangle size={12} /> Service hold</div>}
                {d.nextBestAction && (
                  <div className="mt-2 flex-1 rounded-lg bg-[#ececf8] p-2 text-[11px] text-brand-indigo">
                    <b>Next:</b> {d.nextBestAction}
                  </div>
                )}
                <Link href={`/sales/deals/${d.id}`} className="btn-primary btn-sm mt-3">Open</Link>
              </div>
            ))}
          </div>
        ) : (
          <Empty>No open opportunities.</Empty>
        )}
      </Card>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card title="New MQLs to accept" subtitle="From Marketing with context and SLA — accept, or reject with a reason" actions={<AutomationTag k="M5" />}>
          {mqlLeads.length ? (
            <ul className="divide-y divide-line">
              {mqlLeads.map((l) => {
                const c = mcmap.get(l.customerId)!;
                return (
                  <li key={l.id} className="px-5 py-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <Link href={`/customers/${c.id}`} className="font-semibold hover:text-brand-indigo">{c.businessName ?? c.name}</Link>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                          <SegmentBadge s={c.segment} short /> {PRODUCT_LABELS[l.productInterest]} · score {l.score}
                          {l.handoffPriority && <Chip tone={l.handoffPriority.startsWith("Hot") ? "red" : "amber"}>{l.handoffPriority}</Chip>}
                        </div>
                        {l.handoffSummary && <p className="mt-1.5 text-xs text-[#55546f]">{l.handoffSummary}</p>}
                      </div>
                      <span className="whitespace-nowrap text-xs text-muted">{relTime(l.createdAt, ctx.now)}</span>
                    </div>
                    {canAct && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <form action={acceptLeadAction}>
                          <input type="hidden" name="leadId" value={l.id} />
                          <input type="hidden" name="back" value="/sales" />
                          <button className="btn-primary btn-sm">Accept</button>
                        </form>
                        <form action={rejectLeadAction} className="flex items-center gap-1.5">
                          <input type="hidden" name="leadId" value={l.id} />
                          <input type="hidden" name="back" value="/sales" />
                          <select name="reason" className="input w-48 py-1 text-xs" defaultValue="">
                            <option value="" disabled>Reject because…</option>
                            <option>Budget too low for the need</option>
                            <option>Not the decision maker</option>
                            <option>Renting — landlord won't allow install</option>
                            <option>Outside service area</option>
                            <option>Only wanted information</option>
                            <option>Duplicate / wrong contact</option>
                          </select>
                          <button className="btn-secondary btn-sm">Reject</button>
                        </form>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty>No MQLs waiting. 🎉</Empty>
          )}
        </Card>

        <Card title="Routing log — why each lead went to whom" actions={<AutomationTag k="S1" />}>
          {routing.length ? (
            <ul className="divide-y divide-line">
              {routing.map((r) => (
                <li key={r.id} className="px-5 py-3">
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-semibold">{rcmap.get(r.customerId ?? 0)?.businessName ?? rcmap.get(r.customerId ?? 0)?.name ?? "—"} → {r.actions[0]?.replace("Assigned to ", "")}</div>
                    {r.outcome === "pending_approval" ? <Chip tone="amber">manager to confirm</Chip> : r.mode === "legacy" ? <Chip tone="amber">legacy</Chip> : <Chip tone="green">auto</Chip>}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {r.conditions.map((c, i) => (
                      <span key={i} className={`chip ${c.passed ? "bg-[#ececf8] text-brand-indigo" : "bg-slate-100 text-slate-500"}`}>{c.label}{c.value ? `: ${c.value}` : ""}</span>
                    ))}
                  </div>
                  {r.actions[2] && <div className="mt-1 text-[11px] text-muted">{r.actions[2]}</div>}
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No routing yet.</Empty>
          )}
        </Card>
      </div>

      <Card className="mt-6" title="Needs attention" subtitle="Stalled deals and quotes close to expiry" actions={<AutomationTag k="S3" />}>
        <table className="table">
          <thead>
            <tr><th>Opportunity</th><th>Stage</th><th>Value</th><th>Issue</th><th>Last contact</th></tr>
          </thead>
          <tbody>
            {scored
              .filter(({ d }) => d.stalled || (d.quoteExpiresAt && d.quoteExpiresAt.getTime() - ctx.now.getTime() < 3 * DAY))
              .slice(0, 10)
              .map(({ d, c }) => (
                <tr key={d.id}>
                  <td><Link href={`/sales/deals/${d.id}`} className="font-medium hover:text-brand-indigo">{d.title}</Link><div className="text-xs text-muted">{c.city}</div></td>
                  <td>{STAGE_LABEL[d.stage as Stage]}</td>
                  <td className="tabular-nums">{inr(d.value)}</td>
                  <td>
                    {d.stalled && <Chip tone="amber">stalled {Math.floor((ctx.now.getTime() - d.stageEnteredAt.getTime()) / DAY)}d in stage</Chip>}{" "}
                    {d.quoteExpiresAt && (d.quoteExpiresAt < ctx.now ? <Chip tone="red">quote expired</Chip> : d.quoteExpiresAt.getTime() - ctx.now.getTime() < 3 * DAY ? <Chip tone="red">quote expiring</Chip> : null)}
                  </td>
                  <td className="text-xs text-muted">{d.lastContactAt ? relTime(d.lastContactAt, ctx.now) : "never"}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
