import { desc } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx } from "@/lib/core";
import { PRODUCT_LABELS } from "@/lib/engine/scoring";
import { AutomationTag, Card, Chip, Empty, PageHeader, ReadOnlyBanner, fmtDate } from "@/components/ui";
import { CampaignBuilder } from "@/components/CampaignBuilder";

export default async function Campaigns() {
  const session = await requireSession();
  const ctx = await getCtx();
  const campaigns = await db.select().from(schema.campaigns).orderBy(desc(schema.campaigns.id));
  const canAct = session.team === "marketing" || session.team === "manager";
  return (
    <div>
      <PageHeader
        team="marketing"
        title="Campaigns"
        subtitle="Personalised by what each customer owns and is interested in; suppressed during complaints, high churn risk, missing consent, or when they've heard from us twice this week."
        actions={<AutomationTag k="M3" />}
      />
      <ReadOnlyBanner team="marketing" userTeam={session.team} />
      <Card title="New campaign" accent="#5C2F8C">
        <CampaignBuilder disabled={!canAct} mode={ctx.mode} />
      </Card>
      <Card className="mt-6" title="Campaign history">
        {campaigns.length ? (
          <table className="table">
            <thead>
              <tr><th>Campaign</th><th>Product</th><th>Segments</th><th>Mode</th><th>Sent</th><th>Personalised</th><th>Suppressed</th><th>Date</th></tr>
            </thead>
            <tbody>
              {campaigns.map((c) => (
                <tr key={c.id}>
                  <td className="font-medium">{c.name}</td>
                  <td>{PRODUCT_LABELS[c.product] ?? c.product}</td>
                  <td>{c.targetSegments.join(", ")}</td>
                  <td>{c.mode === "legacy" ? <Chip tone="amber">Before</Chip> : <Chip tone="indigo">One HomeSphere</Chip>}</td>
                  <td className="tabular-nums">{c.sentCount}</td>
                  <td className="tabular-nums">{c.personalisedCount}</td>
                  <td className="tabular-nums font-semibold text-amber-700">{c.suppressedCount}</td>
                  <td className="text-xs text-muted">{fmtDate(c.createdAt, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>No campaigns yet. Tip: run the same campaign in “Before” and “One HomeSphere” mode to compare.</Empty>
        )}
      </Card>
    </div>
  );
}
