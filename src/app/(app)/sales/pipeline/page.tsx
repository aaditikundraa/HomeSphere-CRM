import Link from "next/link";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx, inr, DAY } from "@/lib/core";
import { STAGES, STAGE_LABEL } from "@/lib/engine/scoring";
import { AutomationTag, Chip, PageHeader, SegmentBadge } from "@/components/ui";

export default async function Pipeline({ searchParams }: { searchParams: Promise<{ rep?: string }> }) {
  const session = await requireSession();
  const ctx = await getCtx();
  const sp = await searchParams;
  const reps = await db.select().from(schema.reps);
  const repId = sp.rep === "all" || (!sp.rep && !session.repId) ? null : Number(sp.rep ?? session.repId);
  const all = await db.select().from(schema.deals);
  const deals = repId ? all.filter((d) => d.repId === repId) : all;
  const cust = deals.length ? await db.select().from(schema.customers).where(inArray(schema.customers.id, deals.map((d) => d.customerId))) : [];
  const cmap = new Map(cust.map((c) => [c.id, c]));
  const rmap = new Map(reps.map((r) => [r.id, r]));
  const lost = deals.filter((d) => d.stage === "lost");
  const lostReasons = lost.reduce<Record<string, number>>((m, d) => ((m[d.lostReason ?? "Unknown"] = (m[d.lostReason ?? "Unknown"] ?? 0) + 1), m), {});

  return (
    <div>
      <PageHeader
        team="sales"
        title="Pipeline"
        subtitle="Stage, expected value, win probability, expected close, time in stage and lost reason — kept up to date automatically from activity."
        actions={
          <>
            <AutomationTag k="S4" />
            <form className="flex items-center gap-2">
              <select name="rep" defaultValue={repId ?? "all"} className="input w-56 py-1.5">
                <option value="all">Whole sales team</option>
                {reps.filter((r) => r.role !== "consultant").map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
              <button className="btn-secondary btn-sm">Go</button>
            </form>
          </>
        }
      />
      <div className="flex gap-3 overflow-x-auto pb-4">
        {STAGES.map((s) => {
          const col = deals.filter((d) => d.stage === s);
          return (
            <div key={s} className="w-64 shrink-0">
              <div className="mb-2 flex items-center justify-between px-1">
                <div className="text-xs font-bold uppercase tracking-wide" style={{ color: s === "won" ? "#059669" : s === "lost" ? "#dc2626" : "#31318C" }}>{STAGE_LABEL[s]}</div>
                <div className="text-xs text-muted">{col.length} · {inr(col.reduce((a, d) => a + d.value, 0))}</div>
              </div>
              <div className="space-y-2 rounded-xl bg-[#efeef6] p-2" style={{ minHeight: 200 }}>
                {col.map((d) => {
                  const c = cmap.get(d.customerId);
                  const days = Math.floor((ctx.now.getTime() - d.stageEnteredAt.getTime()) / DAY);
                  return (
                    <Link key={d.id} href={`/sales/deals/${d.id}`} className="block rounded-lg border border-line bg-white p-3 shadow-sm transition hover:border-brand-indigo">
                      <div className="text-sm font-semibold leading-snug">{c?.businessName ?? c?.name}</div>
                      <div className="mt-1 flex items-center gap-1.5">
                        {c && <SegmentBadge s={c.segment} short />}
                        <span className="text-xs font-semibold tabular-nums">{inr(d.value)}</span>
                      </div>
                      {s !== "won" && s !== "lost" && (
                        <div className="mt-2 flex items-center justify-between text-[11px] text-muted">
                          <span>{d.probability}% · {days}d in stage</span>
                          {d.stalled && <Chip tone="amber">stalled</Chip>}
                        </div>
                      )}
                      {s === "lost" && <div className="mt-1.5 text-[11px] text-red-700">{d.lostReason}</div>}
                      <div className="mt-1.5 text-[11px] text-muted">{rmap.get(d.repId ?? 0)?.name ?? "Unassigned"}</div>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className="card mt-4 p-5">
        <div className="text-sm font-semibold">Lost-reason analysis</div>
        <div className="mt-2 flex flex-wrap gap-2">
          {Object.entries(lostReasons).map(([r, n]) => (
            <Chip key={r} tone="red">{r} · {n}</Chip>
          ))}
          {!lost.length && <span className="text-sm text-muted">No lost deals.</span>}
        </div>
      </div>
    </div>
  );
}
