import Link from "next/link";
import { desc, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx, DAY } from "@/lib/core";
import { CITIES, ENQUIRY_TYPES, PRODUCT_LABELS, SOURCES } from "@/lib/engine/scoring";
import { AutomationTag, Card, Chip, Empty, PageHeader, ReadOnlyBanner, ScoreBar, SegmentBadge, Stat, relTime } from "@/components/ui";
import { newEnquiryAction, pullLeadAction } from "../../actions";

const STAGE_TONE: Record<string, "violet" | "indigo" | "green" | "red" | "slate" | "amber"> = {
  new: "slate",
  nurture: "violet",
  mql: "amber",
  accepted: "indigo",
  converted: "green",
  rejected: "red",
};

export default async function MarketingHub({ searchParams }: { searchParams: Promise<{ stage?: string }> }) {
  const session = await requireSession();
  const ctx = await getCtx();
  const { stage } = await searchParams;
  const leads = await db.select().from(schema.leads).orderBy(desc(schema.leads.createdAt));
  const custIds = Array.from(new Set(leads.map((l) => l.customerId)));
  const customers = custIds.length ? await db.select().from(schema.customers).where(inArray(schema.customers.id, custIds)) : [];
  const cmap = new Map(customers.map((c) => [c.id, c]));
  const reps = await db.select().from(schema.reps);
  const rmap = new Map(reps.map((r) => [r.id, r]));
  const since30 = new Date(ctx.now.getTime() - 30 * DAY);
  const recent = leads.filter((l) => l.createdAt >= since30);
  const mqls = leads.filter((l) => ["mql", "accepted", "converted"].includes(l.stage));
  const rejected = leads.filter((l) => l.stage === "rejected");
  const filtered = stage ? leads.filter((l) => l.stage === stage) : leads;
  const tracks = leads.filter((l) => l.stage === "nurture").reduce<Record<string, number>>((m, l) => ((m[l.nurtureTrack ?? "—"] = (m[l.nurtureTrack ?? "—"] ?? 0) + 1), m), {});
  const partners = leads.filter((l) => l.partnerName || l.source === "Customer referral" || l.source === "Exhibition / society event").slice(0, 8);
  const canAct = session.team === "marketing" || session.team === "manager";
  const sourceStats = Object.entries(
    leads.reduce<Record<string, { n: number; q: number }>>((m, l) => {
      const s = (m[l.source] ??= { n: 0, q: 0 });
      s.n++;
      if (["mql", "accepted", "converted"].includes(l.stage)) s.q++;
      return m;
    }, {}),
  ).sort((a, b) => b[1].n - a[1].n);

  return (
    <div>
      <PageHeader
        team="marketing"
        title="Marketing hub"
        subtitle="Every enquiry is scored on fit and intent, nurtured by behaviour, and handed to Sales only when it's genuinely qualified — with context and a priority."
        actions={
          <>
            <Link href="/marketing/campaigns" className="btn-secondary">Campaigns</Link>
            {canAct && <a href="#new-enquiry" className="btn-primary">+ New enquiry</a>}
          </>
        }
      />
      <ReadOnlyBanner team="marketing" userTeam={session.team} />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Stat label="Enquiries · 30 days" value={recent.length} color="#5C2F8C" />
        <Stat label="MQL rate" value={`${leads.length ? Math.round((mqls.length / leads.length) * 100) : 0}%`} hint="Score ≥ 60 or trusted + qualified" color="#5C2F8C" />
        <Stat label="Avg lead score" value={leads.length ? Math.round(leads.reduce((s, l) => s + l.score, 0) / leads.length) : 0} />
        <Stat label="In nurture" value={leads.filter((l) => l.stage === "nurture").length} hint="Behaviour-based tracks" />
        <Stat label="Rejected by Sales" value={rejected.length} hint="Feeds back into scoring" color={rejected.length ? "#b45309" : undefined} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_340px]">
        <Card
          title="Lead inbox"
          subtitle="Sorted by most recent · click a name for the full Customer 360"
          actions={
            <div className="flex flex-wrap gap-1">
              {["", "new", "nurture", "mql", "accepted", "converted", "rejected"].map((s) => (
                <Link key={s} href={s ? `/marketing?stage=${s}` : "/marketing"} className={`chip ${stage === s || (!stage && !s) ? "bg-brand-violet text-white" : "bg-canvas text-muted hover:text-ink"}`}>
                  {s ? s.toUpperCase() : "ALL"}
                </Link>
              ))}
            </div>
          }
        >
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Lead</th>
                  <th>Source · enquiry</th>
                  <th>Score (fit / intent)</th>
                  <th>Stage</th>
                  <th>Owner / track</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, 60).map((l) => {
                  const c = cmap.get(l.customerId);
                  if (!c) return null;
                  return (
                    <tr key={l.id} className="hover:bg-[#fbfaff]">
                      <td>
                        <Link href={`/customers/${c.id}`} className="font-semibold hover:text-brand-violet">{c.businessName ?? c.name}</Link>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted">
                          <SegmentBadge s={c.segment} short /> {c.city}
                          {l.isExistingCustomer && <Chip tone="teal">existing customer</Chip>}
                        </div>
                      </td>
                      <td className="text-xs">
                        <div className="font-medium text-ink">{l.source}</div>
                        <div className="text-muted">{ENQUIRY_TYPES[l.enquiry]?.label ?? l.enquiry}</div>
                        <div className="text-muted">→ {PRODUCT_LABELS[l.productInterest] ?? l.productInterest}</div>
                      </td>
                      <td>
                        <ScoreBar value={l.score} color={l.score >= 60 ? "#5C2F8C" : l.score >= 45 ? "#d97706" : "#94a3b8"} />
                        <div className="mt-1 text-[11px] text-muted">fit {l.fitScore} · intent {l.intentScore}</div>
                      </td>
                      <td>
                        <Chip tone={STAGE_TONE[l.stage]}>{l.stage.toUpperCase()}</Chip>
                        {l.handoffPriority && <div className="mt-1 text-[11px] text-muted">{l.handoffPriority}</div>}
                        {l.rejectReason && <div className="mt-1 max-w-[180px] text-[11px] text-red-700">“{l.rejectReason}”</div>}
                      </td>
                      <td className="text-xs">
                        {l.assignedRepId ? <span className="font-medium">{rmap.get(l.assignedRepId)?.name}</span> : <span className="text-muted">{l.nurtureTrack ?? "—"}</span>}
                        <div className="text-muted">{relTime(l.createdAt, ctx.now)}</div>
                      </td>
                      <td>
                        {canAct && l.stage === "nurture" && (
                          <form action={pullLeadAction}>
                            <input type="hidden" name="leadId" value={l.id} />
                            <input type="hidden" name="back" value="/marketing" />
                            <button className="btn-secondary btn-sm" title="Hand to Sales now">→ Sales</button>
                          </form>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!filtered.length && <Empty>No leads in this stage.</Empty>}
          </div>
        </Card>

        <div className="space-y-6">
          <Card title="Our MQL definition" subtitle="Agreed with Sales — one number, one meaning" actions={<AutomationTag k="M1" />}>
            <div className="space-y-2.5 px-5 py-4 text-sm">
              <div className="rounded-lg bg-[#f6f2fb] p-3">
                <div className="font-semibold text-brand-violet">Score = Fit (0–50) + Intent (0–50) + Trusted source (+20)</div>
                <div className="mt-1 text-xs text-muted">Fit: segment, budget, ownership, property, city served. Intent: enquiry type, pricing & product views, email opens, ad clicks.</div>
              </div>
              <div className="flex items-center justify-between"><Chip tone="amber">≥ 60 → MQL</Chip><span className="text-xs text-muted">handed to Sales with SLA</span></div>
              <div className="flex items-center justify-between"><Chip tone="slate">45–59 → Borderline</Chip><span className="text-xs text-muted">marketer decides</span></div>
              <div className="flex items-center justify-between"><Chip tone="violet">&lt; 45 → Nurture</Chip><span className="text-xs text-muted">interest-based track</span></div>
            </div>
          </Card>
          <Card title="Nurture tracks" actions={<AutomationTag k="M2" />}>
            <ul className="divide-y divide-line">
              {["Security starter", "Smart lock", "Connected home", "Premium whole-home", "Business security"].map((t) => (
                <li key={t} className="flex items-center justify-between px-5 py-2.5 text-sm">
                  {t} <span className="font-semibold tabular-nums">{tracks[t] ?? 0}</span>
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Sales feedback loop" subtitle="Why Sales rejected MQLs" actions={<AutomationTag k="M5" />}>
            {rejected.length ? (
              <ul className="divide-y divide-line">
                {rejected.slice(0, 6).map((l) => (
                  <li key={l.id} className="px-5 py-2.5 text-xs">
                    <div className="font-medium">{cmap.get(l.customerId)?.name} · {l.source}</div>
                    <div className="text-red-700">“{l.rejectReason}”</div>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>No rejections yet.</Empty>
            )}
          </Card>
        </div>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card title="Lead quality by source" subtitle="Volume is not the goal — qualified leads are">
          <table className="table">
            <thead>
              <tr><th>Source</th><th>Leads</th><th>Qualified</th><th>Rate</th></tr>
            </thead>
            <tbody>
              {sourceStats.map(([s, v]) => (
                <tr key={s}>
                  <td>{s}</td>
                  <td className="tabular-nums">{v.n}</td>
                  <td className="tabular-nums">{v.q}</td>
                  <td><ScoreBar value={Math.round((v.q / v.n) * 100)} color="#5C2F8C" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="Partners, events & referrals" subtitle="Fast-tracked trusted sources" actions={<AutomationTag k="MP" />}>
          <ul className="divide-y divide-line">
            {partners.map((l) => (
              <li key={l.id} className="flex items-center justify-between px-5 py-2.5 text-sm">
                <div>
                  <Link href={`/customers/${l.customerId}`} className="font-medium hover:text-brand-violet">{cmap.get(l.customerId)?.name}</Link>
                  <div className="text-xs text-muted">{l.partnerName ?? l.source}</div>
                </div>
                <Chip tone={STAGE_TONE[l.stage]}>{l.stage.toUpperCase()}</Chip>
              </li>
            ))}
            {!partners.length && <Empty>No partner leads yet.</Empty>}
          </ul>
        </Card>
      </div>

      {canAct && (
        <Card className="mt-6" title="Capture a new enquiry" subtitle="Any of the 10 sources in the brief — the automations decide what happens next" accent="#5C2F8C">
          <form id="new-enquiry" action={newEnquiryAction} className="grid gap-4 px-5 py-5 md:grid-cols-3">
            <input type="hidden" name="back" value="/marketing" />
            <div><label className="label">Name *</label><input name="name" className="input" required /></div>
            <div><label className="label">Email *</label><input name="email" type="email" className="input" required /></div>
            <div><label className="label">Phone *</label><input name="phone" className="input" required placeholder="+91…" /></div>
            <div><label className="label">City</label><select name="city" className="input">{CITIES.map((c) => <option key={c}>{c}</option>)}</select></div>
            <div><label className="label">Segment</label><select name="segment" className="input" defaultValue="B"><option value="A">A · Basic Security</option><option value="B">B · Connected Home</option><option value="C">C · Premium Home</option><option value="D">D · Small Business</option></select></div>
            <div><label className="label">Property type</label><input name="propertyType" className="input" defaultValue="Apartment" /></div>
            <div><label className="label">Source</label><select name="source" className="input">{SOURCES.map((s) => <option key={s}>{s}</option>)}</select></div>
            <div><label className="label">Enquiry</label><select name="enquiry" className="input">{Object.entries(ENQUIRY_TYPES).filter(([k]) => k !== "existing_customer").map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></div>
            <div><label className="label">Product interest</label><select name="productInterest" className="input">{Object.entries(PRODUCT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div><label className="label">Budget (₹, optional)</label><input name="budget" type="number" min={0} className="input" /></div>
            <div><label className="label">Business name (Seg D)</label><input name="businessName" className="input" /></div>
            <div><label className="label">Partner (architect / designer)</label><input name="partnerName" className="input" /></div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="homeOwner" defaultChecked /> Owns the property</label>
            <div className="md:col-span-3"><button className="btn-primary">Capture enquiry & run automations</button></div>
          </form>
        </Card>
      )}
    </div>
  );
}
