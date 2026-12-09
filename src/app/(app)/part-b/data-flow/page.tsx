import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx } from "@/lib/core";
import { billingFresh, sourceStats } from "@/lib/engine/shared/dataSources";
import { Card, Chip, PageHeader, Stat, fmtDate, relTime } from "@/components/ui";
import { billingFeedAction } from "../../../actions";

export const dynamic = "force-dynamic";

const PIPELINE = [
  { step: "Collect", what: "Seven source systems emit events (page views, messages, tickets, heartbeats) and batches (billing, survey export)." },
  { step: "Integrate", what: "Identity engine resolves every identifier — cookie, mobile, email, device, account — to one HS-ID." },
  { step: "Store", what: "One CRM database: Customer 360 groups, each field with its system of record and last-updated time." },
  { step: "Extract", what: "Features for the engines: visits, complaints in 30 days, CSAT, usage change, renewal date, consent." },
  { step: "Analyse", what: "Lead score (M1), health score and gate, churn signals (V5), sentiment (V4), priority resolver." },
  { step: "Activate", what: "Automations act through the contact policy and the single owner — or are blocked and logged." },
];

export default async function DataFlowPage() {
  const session = await requireSession();
  const ctx = await getCtx();
  const [stats, billing, [paused], [stale]] = await Promise.all([
    sourceStats(ctx.now),
    billingFresh(ctx.now),
    db.select().from(schema.settings).where(eq(schema.settings.key, "billing_feed_paused")),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.customers).where(and(eq(schema.customers.status, "customer"), eq(schema.customers.healthStale, true))),
  ]);
  const isPaused = paused?.value === "true";
  return (
    <div>
      <PageHeader title="Data flow" subtitle="Collect → integrate → store → extract → analyse → activate. Where every Customer 360 field comes from, how often, and what happens when it is stale." />
      <div className="mb-6 grid gap-2 md:grid-cols-6">
        {PIPELINE.map((p, i) => (
          <div key={p.step} className="card relative px-4 py-3" style={{ borderTop: "3px solid #2f7f7b" }}>
            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-brand-teal-dark">{i + 1} · {p.step}</div>
            <p className="mt-1 text-xs">{p.what}</p>
            {i < PIPELINE.length - 1 && <span className="absolute -right-2 top-1/2 z-10 hidden -translate-y-1/2 text-brand-teal-dark md:block">→</span>}
          </div>
        ))}
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Sources stale now" value={stats.filter((s) => s.stale).length} color={stats.some((s) => s.stale) ? "#b91c1c" : "#2f7f7b"} />
        <Stat label="Customers with stale telemetry" value={stale.n} hint="> 7 days silent → no offers, check-in task" />
        <Stat label="Billing data age" value={Number.isFinite(billing.ageH) ? `${Math.round(billing.ageH)} h` : "missing"} hint={billing.fresh ? "Fresh (≤ 24 h)" : "Stale — renewals paused, admin alerted"} color={billing.fresh ? "#2f7f7b" : "#b91c1c"} />
      </div>

      <Card title="Seven source systems" subtitle="Identifier, update rhythm, events received, last update and stale flag" accent="#2f7f7b">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted"><th className="px-5 py-2">Source</th><th>Identifier → HS-ID</th><th>Update rhythm</th><th>Feeds</th><th className="text-right">Events</th><th className="pl-4">Last update</th><th className="pr-5">Status</th></tr></thead>
            <tbody>
              {stats.map((s) => (
                <tr key={s.key} className="border-t border-line align-top">
                  <td className="px-5 py-2.5 font-medium">{s.name}<div className="text-xs font-normal text-muted">{s.mode === "batch" ? "batch" : "event"}</div></td>
                  <td className="py-2.5 pr-3 text-xs">{s.identifier}</td>
                  <td className="py-2.5 pr-3 text-xs">{s.rhythm}</td>
                  <td className="py-2.5 pr-3 text-xs text-muted">{s.feeds}</td>
                  <td className="py-2.5 text-right tabular-nums">{s.events}</td>
                  <td className="py-2.5 pl-4 text-xs" title={s.last ? fmtDate(s.last, true) : ""}>{s.last ? relTime(s.last, ctx.now) : "never"}</td>
                  <td className="py-2.5 pr-5">{s.stale ? <Chip tone="red">stale</Chip> : <Chip tone="green">fresh</Chip>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="Missing or stale data rules" accent="#b45309">
          <ul className="space-y-2 px-5 py-4 text-sm">
            <li><b>Telemetry silent &gt; 7 days</b> → health marked <i>stale</i>, no automated offer, a check-in task for Service.</li>
            <li><b>Billing older than 24 h</b> → Care renewal reminders pause and the admin is alerted.</li>
            <li><b>Every Customer 360 field</b> shows its source system and last-updated time.</li>
            <li><b>Conflicting values</b> → system of record wins, then a verified value, then the most recent.</li>
          </ul>
        </Card>
        <Card title="Demo: break the billing feed" subtitle="Pause it, then fast-forward a day from the Demo control panel" accent="#b91c1c">
          <div className="space-y-3 px-5 py-4 text-sm">
            <p>Billing feed is <b>{isPaused ? "paused" : "running"}</b>. {isPaused ? "No nightly batch will arrive; after 24 h renewals pause." : "A batch arrives with every daily run."}</p>
            {session.team === "manager" ? (
              <form action={billingFeedAction}>
                <input type="hidden" name="paused" value={isPaused ? "false" : "true"} />
                <button className={isPaused ? "btn-primary btn-sm" : "btn-secondary btn-sm"}>{isPaused ? "Resume billing feed" : "Pause billing feed"}</button>
              </form>
            ) : (
              <p className="text-xs text-muted">Manager login only.</p>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
