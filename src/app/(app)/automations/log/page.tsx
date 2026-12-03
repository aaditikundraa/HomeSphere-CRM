import Link from "next/link";
import { desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx } from "@/lib/core";
import { CATALOG, CATALOG_BY_KEY } from "@/lib/engine/catalog";
import { AutomationTag, Card, Chip, PageHeader, fmtDate } from "@/components/ui";

export default async function Log({ searchParams }: { searchParams: Promise<{ k?: string }> }) {
  await requireSession();
  await getCtx();
  const { k } = await searchParams;
  const runs = await db
    .select()
    .from(schema.automationRuns)
    .where(k ? eq(schema.automationRuns.automationKey, k) : undefined)
    .orderBy(desc(schema.automationRuns.id))
    .limit(150);
  const ids = Array.from(new Set(runs.map((r) => r.customerId).filter(Boolean))) as number[];
  const cust = ids.length ? await db.select().from(schema.customers).where(inArray(schema.customers.id, ids)) : [];
  const cmap = new Map(cust.map((c) => [c.id, c]));
  return (
    <div>
      <PageHeader title="Automation log" subtitle="Audit trail: what triggered each automation, which rules passed, what it did, and where a human stepped in." />
      <div className="mb-4 flex flex-wrap gap-1">
        <Link href="/automations/log" className={`chip ${!k ? "bg-brand-indigo text-white" : "bg-white text-muted"}`}>All</Link>
        {CATALOG.map((a) => (
          <Link key={a.key} href={`/automations/log?k=${a.key}`} className={`chip ${k === a.key ? "bg-brand-indigo text-white" : "bg-white text-muted"}`}>{a.key}</Link>
        ))}
      </div>
      <Card>
        <ul className="divide-y divide-line">
          {runs.map((r) => (
            <li key={r.id} className="px-5 py-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <AutomationTag k={r.automationKey} />
                <span className="font-semibold">{CATALOG_BY_KEY[r.automationKey]?.name}</span>
                <span className="text-muted">· {r.triggerEvent}</span>
                {r.customerId && <Link href={`/customers/${r.customerId}`} className="text-brand-indigo hover:underline">{cmap.get(r.customerId)?.businessName ?? cmap.get(r.customerId)?.name}</Link>}
                <Chip tone={r.outcome === "suppressed" ? "amber" : r.outcome === "pending_approval" ? "violet" : r.outcome === "skipped" ? "slate" : "green"}>{r.outcome.replace("_", " ")}</Chip>
                {r.mode === "legacy" && <Chip tone="amber">before</Chip>}
                <span className="ml-auto text-xs text-muted">{fmtDate(r.createdAt, true)}</span>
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
          {!runs.length && <li className="px-5 py-10 text-center text-sm text-muted">No runs yet.</li>}
        </ul>
      </Card>
    </div>
  );
}
