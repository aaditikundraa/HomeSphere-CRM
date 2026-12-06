import Link from "next/link";
import { notFound } from "next/navigation";
import { desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx } from "@/lib/core";
import { CATALOG, CATALOG_BY_KEY, TEAM_META } from "@/lib/engine/catalog";
import { SCENARIOS } from "@/lib/scenarios";
import { Card, Chip, PageHeader, relTime } from "@/components/ui";
import { FlowDiagram } from "@/components/FlowDiagram";
import { scenarioAction } from "../../../actions";

export default async function AutomationDetail({ params }: { params: Promise<{ key: string }> }) {
  await requireSession();
  const ctx = await getCtx();
  const { key } = await params;
  const a = CATALOG_BY_KEY[key];
  if (!a) notFound();
  const meta = TEAM_META[a.team];
  const runs = await db.select().from(schema.automationRuns).where(eq(schema.automationRuns.automationKey, key)).orderBy(desc(schema.automationRuns.id)).limit(12);
  const cust = runs.some((r) => r.customerId) ? await db.select().from(schema.customers).where(inArray(schema.customers.id, runs.map((r) => r.customerId ?? 0))) : [];
  const cmap = new Map(cust.map((c) => [c.id, c]));
  const demos = SCENARIOS.filter((s) => s.automations.includes(key));
  const idx = CATALOG.findIndex((x) => x.key === key);
  const prev = CATALOG[idx - 1];
  const next = CATALOG[idx + 1];

  return (
    <div>
      <PageHeader
        title={`${a.code} · ${a.name}`}
        subtitle={a.tagline}
        actions={
          <div className="flex gap-2">
            {prev && <Link href={`/automations/${prev.key}`} className="btn-secondary btn-sm">← {prev.key}</Link>}
            {next && <Link href={`/automations/${next.key}`} className="btn-secondary btn-sm">{next.key} →</Link>}
          </div>
        }
      />
      <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide" style={{ color: meta.color }}>
        <span className="h-2 w-2 rounded-full" style={{ background: meta.color }} /> Sub-group {meta.label} · {meta.journey}
      </div>

      <Card className="mt-3" title="Automation flow">
        <div className="p-5">
          <FlowDiagram a={a} />
        </div>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card title="🎯 Goal" accent={meta.color}>
          <div className="space-y-3 px-5 py-4 text-sm">
            <p>{a.goal}</p>
            <div className="rounded-lg bg-[#f0fdf4] p-3 text-emerald-900"><b>How it improves the relationship:</b> {a.customerBenefit}</div>
            <div className="rounded-lg bg-amber-50 p-3 text-amber-900"><b>Before (legacy):</b> {a.legacy}</div>
          </div>
        </Card>
        <Card title="🗂 Data required" accent={meta.color}>
          <ul className="list-disc space-y-1 py-4 pl-9 pr-5 text-sm">{a.data.map((d) => {
            const [label, source] = d.split(" · ");
            return <li key={d}>{label}{source && <span className="text-muted"> · {source}</span>}</li>;
          })}</ul>
        </Card>
        <Card title="📈 Success metrics" accent={meta.color}>
          <ul className="list-disc space-y-1 py-4 pl-9 pr-5 text-sm">{a.metrics.map((d) => <li key={d}>{d}</li>)}</ul>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="Brief requirements addressed">
          <ul className="space-y-1.5 px-5 py-4 text-sm">{a.briefRefs.map((b) => <li key={b}>✓ {b}</li>)}</ul>
          <div className="flex flex-wrap gap-1.5 border-t border-line px-5 py-3">
            {a.technologies.map((t) => <Chip key={t} tone="indigo">{t}</Chip>)}
          </div>
        </Card>
        <Card title="See it live">
          <div className="grid gap-2 p-4">
            {demos.map((s) => (
              <form key={s.id} action={scenarioAction}>
                <input type="hidden" name="id" value={s.id} />
                <button className="btn-secondary w-full justify-start text-left">▶ {s.title}</button>
              </form>
            ))}
            {!demos.length && <span className="text-sm text-muted">Runs automatically from everyday activity.</span>}
          </div>
        </Card>
      </div>

      <Card className="mt-6" title="Recent runs">
        <ul className="divide-y divide-line">
          {runs.map((r) => (
            <li key={r.id} className="px-5 py-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{r.triggerEvent}</span>
                {r.customerId && <Link href={`/customers/${r.customerId}`} className="text-brand-indigo hover:underline">{cmap.get(r.customerId)?.businessName ?? cmap.get(r.customerId)?.name}</Link>}
                <Chip tone={r.outcome === "suppressed" ? "amber" : r.outcome === "pending_approval" ? "violet" : r.outcome === "skipped" ? "slate" : "green"}>{r.outcome.replace("_", " ")}</Chip>
                {r.mode === "legacy" && <Chip tone="amber">before</Chip>}
                <span className="ml-auto text-xs text-muted">{relTime(r.createdAt, ctx.now)}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {r.conditions.map((c, i) => (
                  <span key={i} className={`chip ${c.passed ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-500"}`}>{c.passed ? "✓" : "✗"} {c.label}{c.value ? `: ${c.value}` : ""}</span>
                ))}
              </div>
              <div className="mt-1 text-xs text-[#46455f]">→ {r.actions.join(" · ")}</div>
              {r.humanStep && <div className="mt-1 text-xs font-semibold text-brand-violet">👤 {r.humanStep}</div>}
            </li>
          ))}
          {!runs.length && <li className="px-5 py-8 text-center text-sm text-muted">Not run yet.</li>}
        </ul>
      </Card>
    </div>
  );
}
