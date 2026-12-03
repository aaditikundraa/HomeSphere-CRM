import Link from "next/link";
import { desc } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx } from "@/lib/core";
import { TEAM_META } from "@/lib/engine/catalog";
import { AutomationTag, Card, Chip, Empty, PageHeader, relTime } from "@/components/ui";
import { decideApprovalAction } from "../../actions";

const KIND_LABEL: Record<string, string> = {
  lead_borderline: "Qualify borderline lead",
  allocation: "Confirm high-value allocation",
  discount: "Discount above 10%",
  compensation: "Goodwill compensation",
  escalation_call: "Senior-manager recovery call",
  retention_call: "Retention call",
  growth_offer: "Premium / business offer",
  partner_reward: "Partner / referral reward",
};

export default async function Approvals({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const session = await requireSession();
  const ctx = await getCtx();
  const sp = await searchParams;
  const rows = await db.select().from(schema.approvals).orderBy(desc(schema.approvals.id)).limit(200);
  const mine = (team: string) => session.team === "manager" || session.team === team;
  const pending = rows.filter((r) => r.status === "pending" && (sp.all || mine(r.team)));
  const done = rows.filter((r) => r.status !== "pending").slice(0, 30);

  return (
    <div>
      <PageHeader
        title="Approvals — the human in the loop"
        subtitle="Automations prepare the work; people make the judgement calls. Each item says what the automation recommends and why. Approve to continue, or override with a reason."
        actions={
          session.team !== "manager" ? (
            <Link href={sp.all ? "/approvals" : "/approvals?all=1"} className="btn-secondary btn-sm">{sp.all ? "Show my team only" : "Show all teams"}</Link>
          ) : undefined
        }
      />
      <Card title={`Waiting for a decision (${pending.length})`}>
        {pending.length ? (
          <ul className="divide-y divide-line">
            {pending.map((a) => {
              const meta = TEAM_META[a.team as "sales"];
              return (
                <li key={a.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="chip text-white" style={{ background: meta.color }}>{meta.label}</span>
                    <AutomationTag k={a.automationKey} />
                    <Chip tone="slate">{KIND_LABEL[a.kind] ?? a.kind}</Chip>
                    <span className="ml-auto text-xs text-muted">{relTime(a.createdAt, ctx.now)}</span>
                  </div>
                  <div className="mt-2 font-semibold">{a.title}</div>
                  <div className="mt-1 whitespace-pre-line text-sm text-muted">{a.detail}</div>
                  <div className="mt-2 rounded-lg bg-[#f5f5fc] p-2.5 text-sm text-brand-indigo"><b>Recommendation:</b> {a.recommendation}</div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {a.customerId && <Link href={`/customers/${a.customerId}`} className="btn-ghost btn-sm">Customer 360</Link>}
                    {mine(a.team) ? (
                      <>
                        <form action={decideApprovalAction}>
                          <input type="hidden" name="id" value={a.id} /><input type="hidden" name="decision" value="approve" /><input type="hidden" name="back" value="/approvals" />
                          <button className="btn-primary btn-sm">Approve</button>
                        </form>
                        <form action={decideApprovalAction} className="flex flex-1 items-center gap-2">
                          <input type="hidden" name="id" value={a.id} /><input type="hidden" name="decision" value="override" /><input type="hidden" name="back" value="/approvals" />
                          <input name="note" className="input py-1.5 text-sm" placeholder="Reason / note (required to override)" />
                          <button className="btn-secondary btn-sm">Override</button>
                        </form>
                      </>
                    ) : (
                      <span className="text-xs text-muted">Only {meta.label} or a manager can decide.</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty>Nothing waiting. Run a scenario from the Demo control panel to generate approvals.</Empty>
        )}
      </Card>
      <Card className="mt-6" title="Recent decisions">
        {done.length ? (
          <table className="table">
            <thead><tr><th>Decision</th><th>Item</th><th>By</th><th>Note</th><th>When</th></tr></thead>
            <tbody>
              {done.map((a) => (
                <tr key={a.id}>
                  <td><Chip tone={a.status === "approved" ? "green" : "amber"}>{a.status}</Chip></td>
                  <td className="text-sm">{a.title}</td>
                  <td className="text-sm">{a.decidedBy}</td>
                  <td className="text-xs text-muted">{a.decisionNote ?? "—"}</td>
                  <td className="text-xs text-muted">{a.decidedAt ? relTime(a.decidedAt, ctx.now) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>No decisions yet.</Empty>
        )}
      </Card>
    </div>
  );
}
