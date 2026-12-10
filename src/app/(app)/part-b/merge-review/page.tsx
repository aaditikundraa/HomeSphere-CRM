import Link from "next/link";
import { PendingButton } from "@/components/PendingButton";
import { desc, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { maskMobile } from "@/lib/engine/shared/identity";
import { Card, Chip, PageHeader, fmtDate } from "@/components/ui";
import { decideMergeReviewAction, undoMergeAction } from "../../../actions";

export const dynamic = "force-dynamic";

const RULES = [
  { when: "Same verified mobile (WhatsApp, call or OTP)", then: "Automatic merge — the oldest HS-ID survives, every email is kept, history is combined.", tone: "green" as const },
  { when: "Email only, or name + city", then: "Goes to this queue — a CRM admin approves or rejects.", tone: "amber" as const },
  { when: "Two open leads after a merge", then: "One owner; the other lead closes as “merged”.", tone: "slate" as const },
  { when: "Two values disagree", then: "System of record wins, then a verified value, then the most recent.", tone: "slate" as const },
];

export default async function MergeReviewPage() {
  const session = await requireSession();
  const admin = session.team === "manager";
  const [reviews, log] = await Promise.all([
    db.select().from(schema.mergeReviews).orderBy(desc(schema.mergeReviews.id)).limit(30),
    db.select().from(schema.mergeLog).orderBy(desc(schema.mergeLog.id)).limit(30),
  ]);
  const ids = [...new Set([...reviews.flatMap((r) => [r.survivorId, r.candidateId]), ...log.flatMap((l) => [l.survivorId, l.absorbedId])])];
  const people = ids.length ? await db.select().from(schema.customers).where(inArray(schema.customers.id, ids)) : [];
  const byId = new Map(people.map((p) => [p.id, p]));
  const Person = ({ id, label }: { id: number; label: string }) => {
    const p = byId.get(id);
    if (!p) return <div className="text-xs text-muted">#{id}</div>;
    return (
      <div className="rounded-lg bg-canvas p-3 text-xs">
        <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-muted">{label}</div>
        <Link href={`/customers/${p.id}`} className="text-sm font-semibold hover:underline">{p.name}</Link> <span className="text-muted">{p.hsId}</span>
        <div className="mt-1">{maskMobile(p.phone)} · {p.email}</div>
        <div className="text-muted">{p.city} · {p.status} · first seen {fmtDate(p.createdAt)}</div>
      </div>
    );
  };
  const pending = reviews.filter((r) => r.status === "pending");
  return (
    <div>
      <PageHeader title="Merge review" subtitle="Duplicates and conflicts: the identity engine merges same-mobile records itself and sends weaker matches here. Every merge can be undone." />
      <Card title="Match rules" accent="#2f7f7b">
        <ul className="divide-y divide-line">
          {RULES.map((r) => (
            <li key={r.when} className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm"><Chip tone={r.tone}>{r.when}</Chip><span>{r.then}</span></li>
          ))}
        </ul>
      </Card>

      <h2 className="mb-3 mt-8 text-lg font-bold">Review queue <span className="text-sm font-normal text-muted">({pending.length} waiting)</span></h2>
      {!admin && <p className="mb-3 text-xs text-muted">Only a CRM admin (manager login) can approve or reject.</p>}
      <div className="space-y-4">
        {reviews.map((r) => (
          <Card key={r.id} title={<span>Possible duplicate · <Chip tone={r.matchType === "email" ? "amber" : "violet"}>{r.matchType === "email" ? "email only" : "name + city"}</Chip></span>} subtitle={r.evidence} actions={<Chip tone={r.status === "pending" ? "amber" : r.status === "approved" ? "green" : "slate"}>{r.status}{r.decidedBy ? ` · ${r.decidedBy}` : ""}</Chip>}>
            <div className="grid gap-3 px-5 py-4 md:grid-cols-2">
              <Person id={r.survivorId} label="Existing (would survive — older HS-ID)" />
              <Person id={r.candidateId} label="New record" />
            </div>
            {r.status === "pending" && admin && (
              <div className="flex gap-2 border-t border-line px-5 py-3">
                <form action={decideMergeReviewAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="decision" value="approve" /><PendingButton className="btn-primary btn-sm" label="Approve merge" pendingLabel="Merging…" /></form>
                <form action={decideMergeReviewAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="decision" value="reject" /><PendingButton className="btn-secondary btn-sm" label="Reject — different people" pendingLabel="Saving…" /></form>
              </div>
            )}
          </Card>
        ))}
        {!reviews.length && <p className="text-sm text-muted">Nothing to review.</p>}
      </div>

      <h2 className="mb-3 mt-8 text-lg font-bold">Merge log</h2>
      <Card>
        <ul className="divide-y divide-line">
          {log.map((l) => {
            const sv = l.before.survivor.customer as { name?: string; email?: string };
            const ab = l.before.absorbed.customer as { name?: string; email?: string };
            const moved = Object.entries(l.moved).filter(([, v]) => v.length).map(([k, v]) => `${v.length} ${k}`).join(", ");
            return (
              <li key={l.id} className="px-5 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold">{byId.get(l.survivorId)?.hsId}</span> ← {ab.name} ({ab.email}) merged into {sv.name} ({sv.email})
                  </div>
                  {l.undoneAt ? (
                    <Chip tone="slate">undone {fmtDate(l.undoneAt, true)} · {l.undoneBy}</Chip>
                  ) : admin ? (
                    <form action={undoMergeAction}><input type="hidden" name="id" value={l.id} /><PendingButton className="btn-secondary btn-sm" label="Undo" pendingLabel="Undoing…" /></form>
                  ) : null}
                </div>
                <div className="mt-1 text-xs text-muted">{fmtDate(l.createdAt, true)} · {l.rule} · by {l.mergedBy}{moved ? ` · moved ${moved}` : ""}</div>
                <details className="mt-1 text-xs">
                  <summary className="cursor-pointer text-muted">Before / after</summary>
                  <pre className="mt-1 overflow-x-auto rounded bg-canvas p-2">{JSON.stringify({ before: { survivor: l.before.survivor.customer, absorbed: l.before.absorbed.customer }, after: l.after.survivor }, null, 2)}</pre>
                </details>
              </li>
            );
          })}
          {!log.length && <li className="px-5 py-4 text-sm text-muted">No merges yet — run Scenario A to see the automatic same-mobile merge.</li>}
        </ul>
      </Card>
    </div>
  );
}
