import Link from "next/link";
import { notFound } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx, inr } from "@/lib/core";
import { canDeliver, emailConfigured } from "@/lib/email";
import { ENQUIRY_TYPES, PRODUCT_LABELS, STAGE_LABEL, type Stage } from "@/lib/engine/scoring";
import { AutomationTag, Card, Chip, PageHeader, PriorityBadge, ScoreBar, SegmentBadge, fmtDate } from "@/components/ui";
import { Timeline } from "@/components/Timeline";
import { Customer360Panel } from "@/components/Customer360Panel";
import { answerSurveyAction, behaviourAction, churnSignalAction, deviceOfflineAction, lowBatteryAction, newBranchAction, sendCustomerMessageAction, updateContactAction } from "../../../actions";
import { AlertTriangle } from "lucide-react";

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const ctx = await getCtx();
  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound();
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, id));
  if (!c) notFound();
  const [leads, deals, tickets, devices] = await Promise.all([
    db.select().from(schema.leads).where(eq(schema.leads.customerId, id)).orderBy(desc(schema.leads.id)),
    db.select().from(schema.deals).where(eq(schema.deals.customerId, id)).orderBy(desc(schema.deals.id)),
    db.select().from(schema.tickets).where(eq(schema.tickets.customerId, id)).orderBy(desc(schema.tickets.id)),
    db.select().from(schema.devices).where(eq(schema.devices.customerId, id)),
  ]);
  const back = `/customers/${id}`;
  const demoAddress = /@(example\.com|example\.in|homesphere\.demo)$/i.test(c.email);
  const canMkt = session.team === "marketing" || session.team === "manager";
  const canSvc = session.team === "service" || session.team === "manager";

  return (
    <div>
      <PageHeader
        title={c.businessName ?? c.name}
        subtitle={`${c.businessName ? c.name + " · " : ""}${c.propertyType} · ${c.city} · ${c.status === "customer" ? `customer since ${fmtDate(c.createdAt)}` : "prospect"}`}
        actions={
          <div className="flex flex-wrap gap-1.5">
            <SegmentBadge s={c.segment} />
            <Chip tone={c.status === "customer" ? "teal" : "violet"}>{c.status}</Chip>
            {c.consentMarketing ? <Chip tone="green">marketing consent</Chip> : <Chip tone="slate">no marketing consent</Chip>}
          </div>
        }
      />
      {c.serviceHold && (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          <div><b>Service hold.</b> {c.serviceHoldReason}. Campaigns are suppressed, selling is paused and renewal reminders are held until this is resolved. <AutomationTag k="V4" /></div>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_400px]">
        <div className="space-y-6">
          <Card title="Relationship timeline" subtitle="Every touchpoint across Marketing, Sales and Service — including messages the automations chose NOT to send">
            <Timeline customerId={c.id} limit={80} back={back} />
          </Card>
        </div>

        <div className="space-y-6">
          <Customer360Panel customerId={c.id} now={ctx.now} />

          <Card title="Send a message" accent="#31318C" subtitle={demoAddress ? "This is a demo address — messages appear in the timeline and Message centre. Change the email below to a real inbox to deliver." : (await canDeliver(c.email)) ? `Emails are delivered for real to ${c.email}` : (await emailConfigured()) ? `${c.email} is not on the email allowlist — messages stay in the in-app outbox (add it under Demo → Email settings).` : "Email sending isn't configured yet — messages are saved to the in-app outbox."}>
            <form action={sendCustomerMessageAction} className="space-y-2 px-5 py-4">
              <input type="hidden" name="customerId" value={c.id} /><input type="hidden" name="back" value={back} />
              <select name="channel" className="input"><option value="email">Email</option><option value="whatsapp">WhatsApp (simulated)</option></select>
              <input name="subject" className="input" placeholder="Subject (email)" />
              <textarea name="body" className="input min-h-24" placeholder={`Hi ${c.name.split(" ")[0]}…`} required />
              <button className="btn-primary w-full">Send</button>
            </form>
          </Card>

          <Card title="Contact details">
            <form action={updateContactAction} className="space-y-2 px-5 py-4">
              <input type="hidden" name="customerId" value={c.id} /><input type="hidden" name="back" value={back} />
              <input name="name" className="input" defaultValue={c.name} required />
              <input name="email" type="email" className="input" defaultValue={c.email} required />
              <input name="phone" className="input" defaultValue={c.phone} required />
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="consent" defaultChecked={c.consentMarketing} /> Consents to marketing messages</label>
              <button className="btn-secondary w-full">Save</button>
            </form>
          </Card>

          {canSvc && c.status === "customer" && (
            <Card title="Live signals (demo)" subtitle="Each signal re-scores churn immediately" actions={<AutomationTag k="V5" />}>
              <div className="flex flex-wrap gap-2 px-5 py-4">
                <form action={churnSignalAction}>
                  <input type="hidden" name="customerId" value={c.id} /><input type="hidden" name="signal" value="app_usage" /><input type="hidden" name="back" value={back} />
                  <button className="btn-secondary btn-sm">App usage dropped 60%</button>
                </form>
                <form action={churnSignalAction}>
                  <input type="hidden" name="customerId" value={c.id} /><input type="hidden" name="signal" value="device_removed" /><input type="hidden" name="back" value={back} />
                  <button className="btn-secondary btn-sm">Device removed from account</button>
                </form>
              </div>
              <form action={answerSurveyAction} className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3 text-sm">
                <input type="hidden" name="customerId" value={c.id} /><input type="hidden" name="back" value={back} />
                <span className="font-medium">Customer answers survey</span>
                CSAT <input name="csat" type="number" min={1} max={5} defaultValue={5} className="input w-16" />/5
                NPS <input name="nps" type="number" min={0} max={10} defaultValue={9} className="input w-16" />
                <button className="btn-secondary btn-sm">Submit</button>
              </form>
            </Card>
          )}

          <Card title="Devices" subtitle="Live status from device telemetry">
            <ul className="divide-y divide-line">
              {devices.map((d) => (
                <li key={d.id} className="flex items-center justify-between px-5 py-2.5 text-sm">
                  <div>
                    {d.type} <span className="text-xs text-muted">· {d.location}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Chip tone={d.status === "online" ? "green" : d.status === "offline" ? "red" : "slate"}>{d.status}</Chip>
                    {canSvc && d.status === "online" && (
                      <form action={deviceOfflineAction}>
                        <input type="hidden" name="deviceId" value={d.id} /><input type="hidden" name="back" value={back} />
                        <button className="text-[11px] font-semibold text-brand-teal-dark hover:underline" title="Simulate telemetry">simulate offline</button>
                      </form>
                    )}
                    {canSvc && d.status === "online" && d.type === "Smart lock" && (
                      <form action={lowBatteryAction}>
                        <input type="hidden" name="deviceId" value={d.id} /><input type="hidden" name="back" value={back} />
                        <button className="text-[11px] font-semibold text-brand-teal-dark hover:underline" title="Simulate telemetry">simulate low battery</button>
                      </form>
                    )}
                  </div>
                </li>
              ))}
              {!devices.length && <li className="px-5 py-4 text-sm text-muted">No devices yet.</li>}
            </ul>
          </Card>

          {leads.length > 0 && (
            <Card title="Enquiries & lead score" actions={<AutomationTag k="M1" />}>
              <ul className="divide-y divide-line">
                {leads.map((l) => (
                  <li key={l.id} className="px-5 py-3 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{PRODUCT_LABELS[l.productInterest] ?? l.productInterest}</span>
                      <Chip tone="violet">{l.stage.toUpperCase()}</Chip>
                    </div>
                    <div className="mt-1 text-xs text-muted">{l.source} · {ENQUIRY_TYPES[l.enquiry]?.label}</div>
                    <div className="mt-1.5"><ScoreBar value={l.score} color="#5C2F8C" /></div>
                    {l.nurtureTrack && l.stage === "nurture" && <div className="mt-1 text-xs">Track: <b>{l.nurtureTrack}</b></div>}
                  </li>
                ))}
              </ul>
              {canMkt && leads.some((l) => l.stage === "nurture" || l.stage === "new") && (
                <form action={behaviourAction} className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">
                  <input type="hidden" name="customerId" value={c.id} /><input type="hidden" name="back" value={back} />
                  <span className="text-xs font-semibold text-muted">Simulate behaviour:</span>
                  <select name="page" className="input w-auto py-1 text-xs">
                    <option value="/products/smart_lock">Smart-lock page</option>
                    <option value="/pricing/smart_lock">Smart-lock pricing</option>
                    <option value="/products/camera">Camera page</option>
                    <option value="/pricing/whole_home">Whole-home pricing</option>
                    <option value="email_open">Email open</option>
                    <option value="ad_click">Ad click</option>
                  </select>
                  <select name="times" className="input w-auto py-1 text-xs" defaultValue="3"><option>1</option><option>3</option><option>5</option></select>
                  <button className="btn-secondary btn-sm">Record</button>
                </form>
              )}
            </Card>
          )}

          <Card title="Opportunities">
            <ul className="divide-y divide-line">
              {deals.map((d) => (
                <li key={d.id} className="px-5 py-2.5 text-sm">
                  <Link href={`/sales/deals/${d.id}`} className="font-medium hover:text-brand-indigo">{d.title}</Link>
                  <div className="text-xs text-muted">{STAGE_LABEL[d.stage as Stage]} · {inr(d.value)} · {d.probability}%</div>
                </li>
              ))}
              {!deals.length && <li className="px-5 py-4 text-sm text-muted">None.</li>}
            </ul>
            {c.segment === "D" && c.status === "customer" && (
              <form action={newBranchAction} className="flex items-center gap-2 border-t border-line px-5 py-3">
                <input type="hidden" name="customerId" value={c.id} /><input type="hidden" name="back" value={back} />
                <input name="city" className="input py-1 text-xs" placeholder="New branch location" defaultValue="New branch" />
                <button className="btn-secondary btn-sm whitespace-nowrap">Opening a new branch</button>
              </form>
            )}
          </Card>

          <Card title="Service tickets">
            <ul className="divide-y divide-line">
              {tickets.slice(0, 10).map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 px-5 py-2.5 text-sm">
                  <Link href={`/service/tickets/${t.id}`} className="hover:text-brand-teal-dark">#{t.id} {t.subject}</Link>
                  <div className="flex shrink-0 items-center gap-1"><PriorityBadge p={t.priority} /><Chip tone={t.status === "resolved" ? "green" : t.status === "escalated" ? "red" : "slate"}>{t.status.replace("_", " ")}</Chip></div>
                </li>
              ))}
              {!tickets.length && <li className="px-5 py-4 text-sm text-muted">None.</li>}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
