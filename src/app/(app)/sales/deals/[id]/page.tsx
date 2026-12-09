import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx, inr, DAY } from "@/lib/core";
import { PRODUCT_LABELS, STAGES, STAGE_LABEL, amcAnnualFee, firstContactStatus, isSociety, societyDiscountPct, type Stage } from "@/lib/engine/scoring";
import { AutomationTag, Card, Chip, PageHeader, ReadOnlyBanner, SegmentBadge, fmtDate } from "@/components/ui";
import { Timeline } from "@/components/Timeline";
import { addStakeholderAction, discountAction, logCallAction, nbaAction, proposalAction, sendQuoteAction, siteNotesAction, societyQuoteAction, stageAction, stakeholderContactedAction } from "../../../../actions";
import { AlertTriangle, Lightbulb } from "lucide-react";

export default async function DealPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const ctx = await getCtx();
  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound();
  const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, id));
  if (!d) notFound();
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
  const reps = await db.select().from(schema.reps);
  const rep = reps.find((r) => r.id === d.repId);
  const consultant = reps.find((r) => r.id === d.consultantId);
  const [lead] = d.leadId ? await db.select().from(schema.leads).where(eq(schema.leads.id, d.leadId)) : [];
  const openTickets = await db.select().from(schema.tickets).where(and(eq(schema.tickets.customerId, c.id), inArray(schema.tickets.status, ["open", "in_progress", "escalated"])));
  const pendingDiscount = await db.select().from(schema.approvals).where(and(eq(schema.approvals.refId, d.id), eq(schema.approvals.kind, "discount"), eq(schema.approvals.status, "pending")));
  const stakeholders = await db.select().from(schema.stakeholders).where(eq(schema.stakeholders.dealId, d.id));
  const fc = firstContactStatus(d, ctx.now);
  const society = isSociety(c.propertyType);
  const canAct = session.team === "sales" || session.team === "manager";
  const back = `/sales/deals/${d.id}`;
  const closed = d.stage === "won" || d.stage === "lost";
  const daysInStage = Math.floor((ctx.now.getTime() - d.stageEnteredAt.getTime()) / DAY);
  const H = ({ name, value }: { name: string; value: string | number }) => <input type="hidden" name={name} value={value} />;

  return (
    <div>
      <PageHeader
        team="sales"
        title={d.title}
        subtitle={`${c.businessName ?? c.name} · ${c.city} · owner ${rep?.name ?? "unassigned"}`}
        actions={<Link href={`/customers/${c.id}`} className="btn-secondary">Customer 360 →</Link>}
      />
      <ReadOnlyBanner team="sales" userTeam={session.team} />

      {d.firstContactDueAt && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          <AutomationTag k="S1" />
          {fc === "contacted" ? (
            <Chip tone="green">First contact {fmtDate(d.firstContactAt, true)} · {Math.max(0, Math.round(((d.firstContactAt?.getTime() ?? 0) - d.createdAt.getTime()) / 3600_000))} h after hand-off</Chip>
          ) : (
            <Chip tone={fc === "within_sla" ? "indigo" : "red"}>
              {fc === "within_sla" ? "First contact due" : fc === "alert" ? "First contact overdue — rep alerted" : "SLA ×2 passed — reassigned"} · {fmtDate(d.firstContactDueAt, true)}
            </Chip>
          )}
        </div>
      )}

      {/* Stage stepper */}
      <div className="card mb-6 flex flex-wrap items-center gap-1 p-2">
        {STAGES.filter((s) => s !== "lost").map((s, i) => {
          const idx = STAGES.indexOf(d.stage as Stage);
          const done = d.stage !== "lost" && i < idx;
          const cur = s === d.stage;
          return (
            <form key={s} action={stageAction} className="flex-1">
              <H name="dealId" value={d.id} />
              <H name="stage" value={s} />
              <H name="back" value={back} />
              <button
                disabled={!canAct || cur || closed}
                className={`w-full rounded-lg px-2 py-2 text-xs font-semibold transition ${cur ? "bg-brand-indigo text-white" : done ? "bg-[#ececf8] text-brand-indigo" : "text-muted hover:bg-canvas"} ${s === "won" && cur ? "!bg-emerald-600" : ""}`}
              >
                {STAGE_LABEL[s]}
              </button>
            </form>
          );
        })}
        {d.stage === "lost" && <Chip tone="red">LOST · {d.lostReason}</Chip>}
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          {c.serviceHold && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 shrink-0" size={18} />
              <div>
                <b>Service hold — selling paused.</b> {c.serviceHoldReason}. Marketing campaigns and sales follow-ups are suppressed until Service resolves the issue.{" "}
                <Link href={`/customers/${c.id}`} className="font-semibold underline">See tickets</Link>
              </div>
            </div>
          )}

          <Card accent="#31318C" title={<span className="flex items-center gap-2"><Lightbulb size={16} className="text-brand-indigo" /> Next-best action</span>} subtitle="A recommendation, not an instruction — accept to execute it, or override with your reason" actions={<AutomationTag k="S5" />}>
            <div className="px-5 py-4">
              {d.nextBestAction ? (
                <>
                  <div className="text-lg font-semibold text-brand-indigo">{d.nextBestAction}</div>
                  <div className="mt-1 text-sm text-muted">Why: {d.nbaReason}</div>
                  {d.nbaStatus && d.nbaStatus !== "suggested" && <div className="mt-2"><Chip tone={d.nbaStatus === "accepted" ? "green" : "amber"}>{d.nbaStatus}</Chip></div>}
                  {canAct && !closed && (
                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      <form action={nbaAction}>
                        <H name="dealId" value={d.id} /><H name="decision" value="accept" /><H name="back" value={back} />
                        <button className="btn-primary">Accept & do it</button>
                      </form>
                      <form action={nbaAction} className="flex flex-1 items-center gap-2">
                        <H name="dealId" value={d.id} /><H name="decision" value="override" /><H name="back" value={back} />
                        <input name="note" className="input" placeholder="Override reason, e.g. customer asked to wait until Diwali" />
                        <button className="btn-secondary">Override</button>
                      </form>
                    </div>
                  )}
                </>
              ) : (
                <div className="text-sm text-muted">{closed ? "Opportunity closed." : ctx.mode === "legacy" ? "Legacy mode — no recommendations; reps decide alone." : "No recommendation right now."}</div>
              )}
            </div>
          </Card>

          <Card title="Proposal & quotation" subtitle={d.recommendedBundle ? `Recommended: ${d.recommendedBundle}` : undefined} actions={<AutomationTag k="S2" />}>
            <div className="space-y-4 px-5 py-4">
              {d.bundleWhy.length > 0 && (
                <div className="rounded-lg bg-[#ececf8] p-3 text-sm">
                  <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-brand-indigo">Why this bundle</div>
                  <ul className="list-disc space-y-0.5 pl-5">{d.bundleWhy.map((w, i) => <li key={i}>{w}</li>)}</ul>
                  {d.amcIncluded && <div className="mt-2 text-xs"><Chip tone="indigo">AMC</Chip> HomeSphere Business AMC · 4 h response · quarterly preventive visit · {inr(amcAnnualFee(d.value))}/year (12%)</div>}
                </div>
              )}
              {society && canAct && !closed && (
                <form action={societyQuoteAction} className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-3 text-sm">
                  <H name="dealId" value={d.id} /><H name="back" value={back} />
                  <b className="mr-1">Society bulk quote</b>
                  <input name="flats" type="number" min={1} max={5000} defaultValue={d.societyFlats ?? c.flats ?? 100} className="input w-24" /> flats ×
                  ₹<input name="perFlat" type="number" min={1000} step={500} defaultValue={d.perFlatPrice ?? 18000} className="input w-28" />
                  <button className="btn-secondary btn-sm">Calculate & save</button>
                  <span className="w-full text-xs text-muted">Volume discount: 50+ flats 5% · 100+ 8% · 200+ 10% — no approval needed{d.societyFlats ? ` · current ${d.societyFlats} flats, ${societyDiscountPct(d.societyFlats)}%` : ""}</span>
                </form>
              )}
              {d.quoteSentAt && (
                <div className="flex flex-wrap gap-2 text-xs">
                  <Chip tone="indigo">Quote sent {fmtDate(d.quoteSentAt)}</Chip>
                  {d.quoteExpiresAt && <Chip tone={d.quoteExpiresAt < ctx.now ? "red" : "slate"}>Valid until {fmtDate(d.quoteExpiresAt)}</Chip>}
                  {d.discountPct > 0 && <Chip tone={d.discountStatus === "approved" ? "green" : d.discountStatus === "rejected" ? "red" : "amber"}>{d.discountPct}% discount · {d.discountStatus}</Chip>}
                </div>
              )}
              {canAct && !closed ? (
                <form action={sendQuoteAction} className="space-y-2">
                  <H name="dealId" value={d.id} /><H name="back" value={back} />
                  <textarea name="text" className="input min-h-40 font-[inherit]" defaultValue={d.proposalDraft ?? ""} placeholder="Generate a draft, edit it, then send." />
                  <div className="flex flex-wrap gap-2">
                    <button formAction={proposalAction} className="btn-secondary">✨ Generate draft</button>
                    <button className="btn-primary" disabled={c.serviceHold}>Send quotation to customer</button>
                  </div>
                </form>
              ) : (
                <pre className="whitespace-pre-wrap rounded-lg bg-canvas p-3 font-[inherit] text-sm">{d.proposalDraft ?? "—"}</pre>
              )}
              {canAct && !closed && (
                <form action={discountAction} className="flex items-center gap-2 border-t border-line pt-4">
                  <H name="dealId" value={d.id} /><H name="back" value={back} />
                  <span className="text-sm">Discount</span>
                  <input name="pct" type="number" min={1} max={40} defaultValue={8} className="input w-24" />
                  <span className="text-sm">%</span>
                  <button className="btn-secondary btn-sm">Request</button>
                  <span className="text-xs text-muted">≤ 10% auto-approved · above needs manager{pendingDiscount.length ? " · pending approval" : ""}</span>
                </form>
              )}
            </div>
          </Card>

          <Card title="Activity on this customer">
            <Timeline customerId={c.id} limit={25} />
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Opportunity facts">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 px-5 py-4 text-sm">
              <dt className="text-muted">Expected value</dt><dd className="font-semibold">{inr(d.value)}</dd>
              <dt className="text-muted">Win probability</dt><dd className="font-semibold">{d.probability}%</dd>
              <dt className="text-muted">Expected close</dt><dd>{fmtDate(d.expectedClose)}</dd>
              <dt className="text-muted">Time in stage</dt><dd>{daysInStage} days {d.stalled && <Chip tone="amber">stalled</Chip>}</dd>
              <dt className="text-muted">Last contact</dt><dd>{fmtDate(d.lastContactAt, true)}</dd>
              <dt className="text-muted">Segment</dt><dd><SegmentBadge s={c.segment} /></dd>
              <dt className="text-muted">Source</dt><dd>{lead?.source ?? "—"}{lead?.partnerName ? ` · ${lead.partnerName}` : ""}</dd>
              <dt className="text-muted">Interest</dt><dd>{lead ? PRODUCT_LABELS[lead.productInterest] : "—"}</dd>
              <dt className="text-muted">Consultant</dt><dd>{consultant?.name ?? "—"}</dd>
              <dt className="text-muted">Site visit</dt><dd>{fmtDate(d.siteVisitAt, true)}</dd>
              <dt className="text-muted">Decision makers</dt><dd>{d.decisionMakers.length ? d.decisionMakers.join(", ") : "—"}</dd>
            </dl>
          </Card>

          <Card title="Stakeholders" subtitle="Who decides, who influences — S5 asks you to call the decision maker" actions={<AutomationTag k="S5" />}>
            <div className="px-5 py-4 text-sm">
              {stakeholders.length ? (
                <ul className="space-y-2">
                  {stakeholders.map((x) => (
                    <li key={x.id} className="flex items-center justify-between gap-2">
                      <span>
                        <b>{x.name}</b> <span className="text-muted">· {x.role}</span>{" "}
                        <Chip tone={x.influence === "decision_maker" ? "indigo" : "slate"}>{x.influence.replace("_", " ")}</Chip>
                      </span>
                      {x.contacted ? (
                        <Chip tone="green">contacted</Chip>
                      ) : canAct && !closed ? (
                        <form action={stakeholderContactedAction}>
                          <H name="stakeholderId" value={x.id} /><H name="back" value={back} />
                          <button className="btn-secondary btn-sm">Mark contacted</button>
                        </form>
                      ) : (
                        <Chip tone="amber">not contacted</Chip>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="text-muted">No stakeholders recorded yet.</div>
              )}
              {canAct && !closed && (
                <form action={addStakeholderAction} className="mt-3 grid grid-cols-2 gap-2 border-t border-line pt-3">
                  <H name="dealId" value={d.id} /><H name="back" value={back} />
                  <input name="name" className="input col-span-2" placeholder="Name, e.g. Ritu Malhotra" required />
                  <select name="role" className="input" defaultValue="owner">
                    <option value="owner">Owner</option><option value="finance">Finance</option><option value="operations">Operations</option><option value="it">IT</option><option value="other">Other</option>
                  </select>
                  <select name="influence" className="input" defaultValue="decision_maker">
                    <option value="decision_maker">Decision maker</option><option value="influencer">Influencer</option><option value="user">User</option>
                  </select>
                  <button className="btn-secondary btn-sm col-span-2">Add stakeholder</button>
                </form>
              )}
            </div>
          </Card>

          <Card title="Site assessment" subtitle="Travels to the installer in the handover pack">
            {canAct && !closed ? (
              <form action={siteNotesAction} className="space-y-2 px-5 py-4">
                <H name="dealId" value={d.id} /><H name="back" value={back} />
                <textarea name="siteNotes" className="input min-h-20" defaultValue={d.siteNotes ?? ""} placeholder="Entry points, wiring, Wi-Fi coverage, mounting surfaces…" />
                <input name="specialInstructions" className="input" defaultValue={d.specialInstructions ?? ""} placeholder="Special instructions, e.g. install after 6 pm; guard at gate" />
                <button className="btn-secondary btn-sm">Save notes</button>
              </form>
            ) : (
              <div className="px-5 py-4 text-sm">{d.siteNotes || "—"}{d.specialInstructions ? <div className="mt-1 text-muted">Special: {d.specialInstructions}</div> : null}</div>
            )}
          </Card>

          <Card title="Service status" subtitle="What Service knows — visible to Sales">
            <div className="px-5 py-4 text-sm">
              {openTickets.length ? (
                <ul className="space-y-2">
                  {openTickets.map((t) => (
                    <li key={t.id}><Link href={`/service/tickets/${t.id}`} className="font-medium hover:text-brand-indigo">#{t.id} {session.team === "marketing" ? "Service interaction 🔒" : t.subject}</Link> <Chip tone={t.status === "escalated" ? "red" : "slate"}>{t.priority} · {t.status}</Chip></li>
                  ))}
                </ul>
              ) : (
                <span className="text-emerald-700">✓ No open service issues</span>
              )}
              <div className="mt-3 text-xs text-muted">Lifetime value {inr(c.lifetimeValue)} · {c.referralsCount} referrals · CSAT {c.lastCsat ?? "—"}</div>
            </div>
          </Card>

          {canAct && !closed && (
            <Card title="Log a call">
              <form action={logCallAction} className="space-y-2 px-5 py-4">
                <H name="dealId" value={d.id} /><H name="back" value={back} />
                <textarea name="note" className="input min-h-20" placeholder="What did you discuss?" required />
                <button className="btn-secondary btn-sm">Log call (auto-updates pipeline)</button>
              </form>
            </Card>
          )}
          {canAct && !closed && (
            <Card title="Close as lost">
              <form action={stageAction} className="space-y-2 px-5 py-4">
                <H name="dealId" value={d.id} /><H name="stage" value="lost" /><H name="back" value={back} />
                <select name="lostReason" className="input" required defaultValue="">
                  <option value="" disabled>Lost reason (required)</option>
                  <option>Price too high</option>
                  <option>Chose a competitor</option>
                  <option>Project postponed</option>
                  <option>Not the decision maker</option>
                  <option>Poor service experience</option>
                  <option>No response</option>
                </select>
                <button className="btn-danger btn-sm">Mark lost</button>
              </form>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
