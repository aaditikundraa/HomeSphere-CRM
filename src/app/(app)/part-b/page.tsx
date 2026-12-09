import Link from "next/link";
import { and, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { DAY, getCtx, stageOf } from "@/lib/core";
import { PART2_PROBLEMS } from "@/lib/story";
import { LEVEL_LABEL, PRIORITY_ORDER } from "@/lib/engine/shared/priority";
import { HEALTH_GATE_MIN } from "@/lib/engine/shared/health";
import { AutomationTag, Card, PageHeader, Stat } from "@/components/ui";
import { StoryNav } from "@/components/StoryNav";

export const dynamic = "force-dynamic";

const ENGINES = [
  { name: "Identity & Customer 360", file: "identity.ts", built: ["M1", "V1"], what: "The verified mobile is the person key. Every person gets an HS-ID at first contact; cookies, app IDs and emails link to it. Same mobile → automatic merge; email-only or name + city → merge review.", link: "/part-b/merge-review" },
  { name: "Contact policy", file: "contactPolicy.ts", built: ["M2", "M3", "S3", "V5"], what: "One canContact() for every outbound message: consent per channel × purpose → service hold → single owner → 2 promotional a week → 48-hour duplicate. Blocked messages are logged with the reason.", link: "/inbox" },
  { name: "Ownership & hand-off", file: "ownership.ts", built: ["M4", "S1"], what: "Exactly one owner (team + person) per customer. Marketing sets priority and SLA; S1 picks the rep; the hand-off carries a context pack.", link: "/part-b/journey" },
  { name: "Health score & gate", file: "health.ts", built: ["V5", "S5", "M3"], what: `Daily 0–100 health with reasons. Offers, cross-sell and personalised campaigns need: no open ticket, no hold, CSAT ≥ 4/5, no offer in 14 days, health ≥ ${HEALTH_GATE_MIN}.`, link: "/part-b/customer-360" },
  { name: "Priority resolver", file: "priority.ts", built: ["V1", "V4"], what: "When automations collide on one customer: Safety → Service recovery → Retention → Sales → Marketing. The winner and the reason are logged.", link: "/part-b/scenarios" },
];

export default async function PartBPage() {
  const ctx = await getCtx();
  const dayStart = new Date(Math.floor(ctx.now.getTime() / DAY) * DAY);
  const [[merges], [blocked], [holds], gate, [pending]] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(schema.mergeLog).where(and(gte(schema.mergeLog.createdAt, dayStart), isNull(schema.mergeLog.undoneAt))),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.communications).where(eq(schema.communications.status, "blocked")),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.customers).where(and(eq(schema.customers.serviceHold, true), isNull(schema.customers.mergedIntoId))),
    db
      .select({
        pass: sql<number>`count(*) filter (where not ${schema.customers.serviceHold} and coalesce(${schema.customers.lastCsat}, 0) >= 4 and coalesce(${schema.customers.health}, 0) >= ${HEALTH_GATE_MIN} and not coalesce(${schema.customers.healthStale}, false) and not exists (select 1 from tickets t where t.customer_id = ${schema.customers.id} and t.status in ('open','in_progress','escalated')))::int`,
        total: sql<number>`count(*)::int`,
      })
      .from(schema.customers)
      .where(and(eq(schema.customers.status, "customer"), isNull(schema.customers.mergedIntoId))),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.mergeReviews).where(inArray(schema.mergeReviews.status, ["pending"])),
  ]);
  const g = gate[0] ?? { pass: 0, total: 0 };
  return (
    <div>
      <PageHeader title="Part 2: the integrated One HomeSphere system" subtitle="The same 15 automations, now sharing five engines so the customer meets one company — not fifteen rules." />
      <StoryNav current="part2" />
      {stageOf(ctx) !== "part2" && (
        <p className="mb-4 rounded-lg bg-teal-50 px-4 py-2 text-xs text-teal-900">Pick <b>Part 2 · Integrated</b> in the header to switch the shared engines on. In Before and Part 1 they are off, so you can compare.</p>
      )}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Stat label="Merges today" value={merges.n} color="#2f7f7b" />
        <Stat label="Waiting for merge review" value={pending.n} />
        <Stat label="Messages blocked by policy" value={blocked.n} color="#b91c1c" />
        <Stat label="Active service holds" value={holds.n} color="#b45309" />
        <Stat label="Health gate" value={`${g.pass} pass · ${g.total - g.pass} fail`} hint={`of ${g.total} customers`} />
      </div>

      <Card title="Why Part 2: what still went wrong after Part 1" accent="#2f7f7b">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-muted"><th className="px-5 py-2">Problem with 15 separate automations</th><th>Example</th><th className="pr-5">Fixed by</th></tr></thead>
          <tbody>
            {PART2_PROBLEMS.map((p) => (
              <tr key={p.problem} className="border-t border-line align-top">
                <td className="px-5 py-2.5 font-medium">{p.problem}</td>
                <td className="py-2.5 pr-4 text-muted">{p.example}</td>
                <td className="py-2.5 pr-5">{p.engine}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <h2 className="mb-3 mt-8 text-lg font-bold">The five shared engines</h2>
      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {ENGINES.map((e, i) => (
          <Card key={e.name} title={`${i + 1}. ${e.name}`} subtitle={`src/lib/engine/shared/${e.file}`} accent="#2f7f7b">
            <div className="space-y-3 px-5 py-4 text-sm">
              <p>{e.what}</p>
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">Built from {e.built.map((k) => <AutomationTag key={k} k={k} />)}</div>
              <Link href={e.link} className="text-xs font-semibold text-brand-teal-dark hover:underline">See it →</Link>
            </div>
          </Card>
        ))}
        <Card title="Priority order" subtitle="Applied whenever two automations want the same customer in the same window" accent="#b91c1c">
          <ol className="space-y-1.5 px-5 py-4 text-sm">
            {PRIORITY_ORDER.map((l) => <li key={l} className="font-medium">{LEVEL_LABEL[l]}</li>)}
          </ol>
        </Card>
      </div>

      <div className="mt-6 flex flex-wrap gap-2 text-sm">
        <Link href="/part-b/journey" className="btn-secondary">Unified journey</Link>
        <Link href="/part-b/customer-360" className="btn-secondary">Customer 360 by role</Link>
        <Link href="/part-b/data-flow" className="btn-secondary">Data flow</Link>
        <Link href="/part-b/scenarios" className="btn-primary">Run Scenarios A & B →</Link>
      </div>
    </div>
  );
}
