import Link from "next/link";
import { sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { CATALOG, TEAM_META } from "@/lib/engine/catalog";
import { Card, PageHeader } from "@/components/ui";
import { toggleAutomationAction } from "../../actions";

export default async function Studio() {
  const session = await requireSession();
  const flags = await db.select().from(schema.automations);
  const fmap = new Map(flags.map((f) => [f.key, f.enabled]));
  const counts = await db.select({ key: schema.automationRuns.automationKey, n: sql<number>`count(*)::int` }).from(schema.automationRuns).groupBy(schema.automationRuns.automationKey);
  const cmap = new Map(counts.map((c) => [c.key, Number(c.n)]));
  return (
    <div>
      <PageHeader
        title="Automation studio"
        subtitle="All 15 automations — 5 per sub-group. Each is defined by trigger, decision rules, automated actions, human intervention, goal, data required and success metrics. Pause one to see what happens without it."
      />
      <div className="space-y-8">
        {(["marketing", "sales", "service"] as const).map((t) => (
          <div key={t}>
            <div className="mb-3 flex items-center gap-2">
              <span className="h-3 w-3 rounded-full" style={{ background: TEAM_META[t].color }} />
              <h2 className="text-lg font-bold" style={{ color: TEAM_META[t].color }}>Sub-group: {TEAM_META[t].label}</h2>
              <span className="text-sm text-muted">· {TEAM_META[t].journey}</span>
            </div>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
              {CATALOG.filter((a) => a.team === t).map((a) => {
                const on = fmap.get(a.key) ?? true;
                const can = session.team === t || session.team === "manager";
                return (
                  <Card key={a.key} accent={TEAM_META[t].color} className={on ? "" : "opacity-60"}>
                    <div className="flex h-full flex-col p-4">
                      <div className="flex items-center justify-between">
                        <span className="chip" style={{ background: TEAM_META[t].soft, color: TEAM_META[t].color }}>{a.code}</span>
                        <span className="text-xs text-muted">{cmap.get(a.key) ?? 0} runs</span>
                      </div>
                      <Link href={`/automations/${a.key}`} className="mt-2 font-semibold leading-snug hover:underline">{a.name}</Link>
                      <p className="mt-1 flex-1 text-xs text-muted">{a.tagline}</p>
                      <div className="mt-3 flex items-center justify-between">
                        <Link href={`/automations/${a.key}`} className="text-xs font-semibold" style={{ color: TEAM_META[t].color }}>View flow →</Link>
                        <form action={toggleAutomationAction}>
                          <input type="hidden" name="key" value={a.key} /><input type="hidden" name="back" value="/automations" />
                          <button disabled={!can} title={can ? "Toggle" : `Only ${TEAM_META[t].label} can toggle`} className={`relative h-5 w-9 rounded-full transition ${on ? "" : "bg-slate-300"}`} style={on ? { background: TEAM_META[t].color } : undefined}>
                            <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition ${on ? "left-[18px]" : "left-0.5"}`} />
                          </button>
                        </form>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
