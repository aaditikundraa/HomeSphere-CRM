import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { SCENARIO_A, SCENARIO_B } from "@/lib/partb/fixtures";
import { resumeRules, scenarioPeople, scenarioState, timeline, type ScenarioKey } from "@/lib/partb/scenarios";
import { AutomationTag, Card, Chip, PageHeader } from "@/components/ui";
import { PendingButton } from "@/components/PendingButton";
import { partbFastForwardAction, partbScenarioAction } from "../../../actions";

export const dynamic = "force-dynamic";

const fmt = (d: Date) => d.toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

const INTRO: Record<ScenarioKey, { title: string; before: string[] }> = {
  A: {
    title: "Scenario A — a web visitor becomes one Hot lead with one owner",
    before: [
      `Existing lead ${SCENARIO_A.lead.ref}, created 3 months ago from a smart-lock ad · mobile ${SCENARIO_A.lead.mobileDisplay} (fake, not on the allowlist) · work email`,
      `Score ${SCENARIO_A.lead.score} · stage Nurture · no owner · consent: WhatsApp updates only (not promotional)`,
      `An anonymous Delhi NCR web visitor (cookie ${SCENARIO_A.visitor.cookie} only)`,
    ],
  },
  B: {
    title: "Scenario B — a Premium customer's lock fails at 20:15",
    before: [
      `${SCENARIO_B.name} · Premium Home (Segment C) · spent ₹2.5 lakh · ${SCENARIO_B.referrals} referrals · value tier ${SCENARIO_B.valueTier}`,
      `HomeSphere Care renews in ${SCENARIO_B.careRenewalInDays} days · app engagement down 40% in 30 days`,
      `2 complaints in the last 30 days · last CSAT ${SCENARIO_B.lastCsat}/5 · health ${SCENARIO_B.expectedHealth}/100`,
      `Scheduled: Marketing “${SCENARIO_B.campaign.name}” tomorrow 10:00 (includes her) · open Sales cross-sell (${SCENARIO_B.crossSell.title})`,
    ],
  },
};

const FINAL: Record<ScenarioKey, string[]> = {
  A: ["One record (one HS-ID, both emails)", "One owner — Arjun", "A call at the slot Karan chose", "Site visit within 3 days, with a technical consultant", "The proposal on WhatsApp", "No promotions, no second rep, no repeated messages"],
  B: ["A named engineer called within 13 minutes and a technician came the same night", "The senior manager called personally within the hour", "No sales or marketing message while the lock was broken", "Care cover never lapsed — extended 30 days, then 3 months free", "Offers come back only when she is happy again (health gate)"],
};

const PEOPLE_B = [
  { who: SCENARIO_B.engineer, role: "Owns the P1: calls within 15 minutes, books the emergency technician." },
  { who: `${SCENARIO_B.seniorManager} (senior service manager)`, role: "Owns the recovery, approves the goodwill, lifts the hold." },
  { who: `${SCENARIO_B.accountOwner} (account owner)`, role: "Informed, not selling; approves the cross-sell restart; joins the renewal call." },
  { who: SCENARIO_B.marketingManager, role: "Confirms the campaign exclusion." },
];

const STATUS_TONE = { resumes: "green", offered: "teal", waiting: "amber", blocked: "red" } as const;
const STATUS_LABEL = { resumes: "resumed", offered: "offered", waiting: "waiting", blocked: "blocked" } as const;

export default async function ScenariosPage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const session = await requireSession();
  const s: ScenarioKey = (await searchParams).s === "B" ? "B" : "A";
  const [st, steps, people] = await Promise.all([scenarioState(s), timeline(s), scenarioPeople()]);
  const resume = s === "B" && st.done >= 4 ? await resumeRules() : [];
  const admin = session.team === "manager";
  const complete = st.done >= st.total;
  const main = people.find((p) => (s === "A" ? p.key === "scenario-a-lead" : p.key === "scenario-b"));

  const Btn = ({ op, label, pending, primary }: { op: string; label: string; pending: string; primary?: boolean }) => (
    <form action={partbScenarioAction}>
      <input type="hidden" name="s" value={s} />
      <input type="hidden" name="op" value={op} />
      <PendingButton className={primary ? "btn-primary btn-sm" : "btn-secondary btn-sm"} disabled={!admin} label={label} pendingLabel={pending} />
    </form>
  );

  return (
    <div>
      <PageHeader title="Scenarios A & B" subtitle="Each replays the deck's story on the real Part 2 engines. Every step shows the event, the analytics, the rule (with its Part 1 code), the decision, the hand-off, the CRM fields updated, and what was sent — and not sent." />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div className="flex rounded-xl bg-canvas p-1 text-sm font-semibold" role="tablist">
          {(["A", "B"] as const).map((k) => (
            <Link key={k} href={`?s=${k}`} role="tab" aria-selected={k === s} className={`rounded-lg px-4 py-1.5 ${k === s ? "bg-brand-teal-dark text-white shadow" : "text-muted hover:text-ink"}`}>Scenario {k}</Link>
          ))}
        </div>
        <Btn op="reset" label={`Run Scenario ${s}`} pending="Resetting…" primary />
        <Btn op="next" label="Next step" pending="Running step…" />
        <Btn op="all" label="Run all" pending={`Running all ${st.total} steps…`} />
        <span className="text-sm text-muted" data-testid="progress">Step {st.done} of {st.total}</span>
        {main && <Link href={`/customers/${main.id}`} className="text-xs font-semibold text-brand-teal-dark hover:underline">Open {main.hsId} →</Link>}
        {!admin && <span className="text-xs text-muted">Manager login runs the scenarios.</span>}
      </div>

      <Card title={INTRO[s].title} subtitle="Before the scenario starts" accent="#2f7f7b">
        <ul className="list-disc space-y-1 py-4 pl-10 pr-5 text-sm">{INTRO[s].before.map((b) => <li key={b}>{b}</li>)}</ul>
      </Card>

      <ol className="mt-6 space-y-4" data-testid="timeline">
        {steps.map((r) => (
          <li key={r.id}>
            <Card
              title={<span><span className="mr-2 rounded bg-canvas px-1.5 py-0.5 text-xs text-muted">{r.step}</span>{r.title}</span>}
              subtitle={fmt(r.at)}
              actions={<div className="flex flex-wrap gap-1">{r.codes.map((k) => <AutomationTag key={k} k={k} />)}</div>}
            >
              <dl className="grid gap-x-6 gap-y-2 px-5 py-4 text-sm md:grid-cols-[140px_1fr]">
                <dt className="text-xs font-semibold uppercase text-muted">Event</dt><dd>{r.event}</dd>
                {r.analytics && <><dt className="text-xs font-semibold uppercase text-muted">Analytics</dt><dd className="whitespace-pre-line">{r.analytics}</dd></>}
                {r.rule && <><dt className="text-xs font-semibold uppercase text-muted">Rule fired</dt><dd>{r.rule}</dd></>}
                {r.decision && <><dt className="text-xs font-semibold uppercase text-muted">Decision</dt><dd className="font-medium">{r.decision}</dd></>}
                {r.handoff && <><dt className="text-xs font-semibold uppercase text-muted">Hand-off</dt><dd>{r.handoff}</dd></>}
                {r.crmUpdates.length > 0 && <><dt className="text-xs font-semibold uppercase text-muted">CRM updated</dt><dd><ul className="list-disc pl-4 text-xs">{r.crmUpdates.map((u) => <li key={u}>{u}</li>)}</ul></dd></>}
                {r.sent.length > 0 && (
                  <><dt className="text-xs font-semibold uppercase text-emerald-700">Sent</dt>
                  <dd className="space-y-1">{r.sent.map((m, i) => <div key={i} className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs"><Chip tone="green">{m.channel} · {m.purpose}</Chip> {m.text}</div>)}</dd></>
                )}
                {r.blocked.length > 0 && (
                  <><dt className="text-xs font-semibold uppercase text-red-700">Blocked</dt>
                  <dd className="space-y-1" data-testid="blocked">{r.blocked.map((m, i) => <div key={i} className="rounded-lg bg-red-50 px-3 py-1.5 text-xs"><Chip tone="red">{m.channel} · {m.purpose}</Chip> {m.text}<div className="mt-0.5 font-medium text-red-800">Why not sent: {m.reason}</div></div>)}</dd></>
                )}
              </dl>
            </Card>
          </li>
        ))}
        {!steps.length && <li className="text-sm text-muted">Press <b>Run Scenario {s}</b>, then <b>Next step</b> — or <b>Run all</b>.</li>}
      </ol>

      {complete && (
        <Card className="mt-6" title="Final customer experience" accent="#2f7f7b">
          <ul className="grid gap-2 px-5 py-4 text-sm md:grid-cols-2" data-testid="final">{FINAL[s].map((f) => <li key={f}>✓ {f}</li>)}</ul>
        </Card>
      )}

      {s === "B" && (
        <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_360px]">
          <Card title="Resume rules" subtitle={st.ff ? `After +14 days with post-fix CSAT ${st.ff.csat}/5 — health ${st.ff.health}/100` : "Live status of each paused item"} accent="#b45309">
            {resume.length ? (
              <table className="w-full text-sm" data-testid="resume">
                <thead><tr className="text-left text-xs text-muted"><th className="px-5 py-2">Paused item</th><th>Resumes only when</th><th className="pr-5">Status now</th></tr></thead>
                <tbody>
                  {resume.map((r) => (
                    <tr key={r.item} className="border-t border-line align-top">
                      <td className="px-5 py-2.5 font-medium">{r.item}</td>
                      <td className="py-2.5 pr-4 text-xs">{r.rule}</td>
                      <td className="py-2.5 pr-5"><Chip tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Chip><div className="mt-1 text-xs text-muted">{r.detail}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="px-5 py-4 text-sm text-muted">Run Scenario B to the hold (step 3) to see the paused items.</p>
            )}
            {complete && (
              <form action={partbFastForwardAction} className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3 text-sm">
                <span className="font-semibold">Fast-forward 14 days.</span>
                <label htmlFor="csat">Post-fix CSAT Ritu gives:</label>
                <select id="csat" name="csat" defaultValue={st.ff?.csat ?? 5} className="input w-auto py-1">{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}/5</option>)}</select>
                <PendingButton className="btn-primary btn-sm" disabled={!admin} label="Fast-forward 14 days" pendingLabel="Fast-forwarding…" />
                <span className="text-xs text-muted">Try 5, then Run all and try 2.</span>
              </form>
            )}
          </Card>
          <Card title="Human responsibility" accent="#31318C">
            <ul className="divide-y divide-line">{PEOPLE_B.map((p) => <li key={p.who} className="px-5 py-2.5 text-sm"><div className="font-semibold">{p.who}</div><div className="text-xs text-muted">{p.role}</div></li>)}</ul>
          </Card>
        </div>
      )}
    </div>
  );
}
