import { requireSession } from "@/lib/auth";
import { PendingButton } from "@/components/PendingButton";
import { liveMetrics, loadComparison, projections, sections, SCALE, type MetricRow, type RawMetrics } from "@/lib/metrics";
import { AutomationTag, Card, Chip, PageHeader, Stat } from "@/components/ui";
import { compareAction } from "../../actions";
import { partBMetrics } from "@/lib/partb/metrics";

function Delta({ r }: { r: MetricRow }) {
  if (!r.better || r.lv == null || r.ov == null || r.lv === r.ov) return null;
  const good = r.better === "higher" ? r.ov > r.lv : r.ov < r.lv;
  return <Chip tone={good ? "green" : "red"}>{good ? "better" : "worse"}</Chip>;
}

function Table({ L, O, left = "Before (legacy)", right = "After (One HomeSphere)" }: { L: RawMetrics; O: RawMetrics; left?: string; right?: string }) {
  return (
    <div className="space-y-4">
      {sections(L, O).map((s) => (
        <Card key={s.key} title={<span className="flex items-center gap-2">{s.automations.map((k) => <AutomationTag key={k} k={k} />)} {s.title}</span>}>
          <table className="table">
            <thead>
              <tr><th className="w-[44%]">Metric</th><th className="w-[18%]">{left}</th><th className="w-[18%]">{right}</th><th /></tr>
            </thead>
            <tbody>
              {s.rows.map((r) => (
                <tr key={r.label}>
                  <td className="text-sm">{r.label}{r.note && <div className="text-[11px] text-muted">{r.note}</div>}</td>
                  <td className="tabular-nums text-muted">{r.legacy}</td>
                  <td className="font-semibold tabular-nums">{r.onesphere}</td>
                  <td><Delta r={r} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}
    </div>
  );
}

export default async function MetricsPage() {
  await requireSession();
  const [cmp, live, pb] = await Promise.all([loadComparison(), liveMetrics(), partBMetrics()]);
  const proj = cmp ? projections(cmp.legacy, cmp.onesphere) : [];

  return (
    <div>
      <PageHeader
        title="Success metrics"
        subtitle="Brief §9 KPIs for every automation, measured from the CRM's own records — legacy (before) vs One HomeSphere (after)."
        actions={
          <form action={compareAction}>
            <PendingButton className="btn-primary" label="▶ Compare before vs after" pendingLabel="Running both passes… (about 10–20 s)" />
          </form>
        }
      />

      <div className="mb-6 rounded-xl border border-line bg-white p-4 text-sm text-[#46455f]">
        <b>How the comparison works.</b> “Compare before vs after” resets the demo data, runs a fixed workload in legacy mode (16 new enquiries, 3 repeat enquiries, 3 returning customers, 12 service tickets, 3 telemetry alerts, 8 chats, 3 missed visits and one campaign, followed by 8 simulated days) and measures it. It then resets again and runs the identical workload in One HomeSphere mode. Both passes use the same simulated human capacity: reps make 8 first calls per session and agents handle 2 tickets an hour. One HomeSphere only changes the order of work and what the automations do. <i>The simulated rep and agent behaviour is an assumption; every other number comes from the records the run creates.</i>
      </div>

      {cmp ? (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <Chip tone="indigo">Last comparison {new Date(cmp.ranAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</Chip>
            <Chip tone="slate">ran in {cmp.seconds} s</Chip>
          </div>

          <Card accent="#31318C" className="mb-6" title="Projected impact at HomeSphere scale" subtitle={`${SCALE.customers.toLocaleString("en-IN")} customers · ${SCALE.enquiriesPerMonth.toLocaleString("en-IN")} enquiries/month · ${SCALE.serviceInteractionsPerMonth.toLocaleString("en-IN")} service interactions/month`}>
            <div className="grid gap-4 px-5 py-4 sm:grid-cols-2 xl:grid-cols-3">
              {proj.map((p) => (
                <div key={p.label}>
                  <Stat label={p.label} value={p.value} hint={`Estimate from demo data · ${p.basis}`} />
                </div>
              ))}
            </div>
            <p className="border-t border-line px-5 py-3 text-[11px] text-muted">Every projection is an estimate scaled linearly from a small demo run. It is not a forecast and should be validated with a pilot.</p>
          </Card>

          <Table L={cmp.legacy} O={cmp.onesphere} />
        </>
      ) : (
        <Card className="mb-6" title="No comparison yet">
          <div className="px-5 py-6 text-sm text-muted">Press <b>Compare before vs after</b> to measure both modes on the same workload. It takes about 10–20 seconds and resets the demo data.</div>
        </Card>
      )}

      <h2 className="mb-3 mt-10 text-lg font-semibold">Part 2 — the integrated system</h2>
      <p className="mb-4 text-sm text-muted">Live from the CRM's records. Run Scenarios A and B (Part 2 → Scenarios) or approve a merge review to watch these move.</p>
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="partb-metrics">
        <Stat label="Duplicate rate before → after merge" value={`${(pb.dupRateBefore * 100).toFixed(1)}% → ${(pb.dupRateAfter * 100).toFixed(1)}%`} hint={`${pb.duplicatesBefore} duplicate records of ${pb.records} before · ${pb.duplicatesAfter} of ${pb.active} after (${pb.merged} merged)`} color="#2f7f7b" />
        <Stat label="Messages blocked by the contact policy" value={pb.blockedTotal} hint="Not sent, each logged with its reason" color="#b91c1c" />
        <Stat label="P1 first response (created → first reply)" value={pb.holdResponse.avgMin == null ? "—" : `${pb.holdResponse.avgMin} min`} hint={pb.holdResponse.n ? `${pb.holdResponse.withinSla} of ${pb.holdResponse.n} answered within 15 min${pb.holdResponse.unanswered ? ` · ${pb.holdResponse.unanswered} P1 not answered yet (excluded)` : ""}` : pb.holdResponse.unanswered ? `${pb.holdResponse.unanswered} P1 not answered yet — excluded until a first response is logged` : "No P1 tickets yet — run Scenario B"} />
        <Stat label="Health-gate pass rate" value={pb.gate.scored ? `${Math.round(pb.gate.rate * 100)}%` : "not scored yet"} hint={pb.gate.scored ? `${pb.gate.pass} of ${pb.gate.scored} scored customers may receive offers now` : "The daily health job has not run — use +3 days on the Demo page or reset the demo data"} />
      </div>
      <Card className="mb-6" title="Messages blocked, by reason" accent="#b91c1c">
        <ul className="divide-y divide-line">
          {pb.blocked.map((b) => (
            <li key={b.key} className="flex items-center gap-3 px-5 py-2 text-sm">
              <span className="w-56">{b.label}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-canvas"><div className="h-full rounded-full bg-red-400" style={{ width: `${pb.blockedTotal ? (b.n / pb.blockedTotal) * 100 : 0}%` }} /></div>
              <span className="w-10 text-right tabular-nums">{b.n}</span>
            </li>
          ))}
        </ul>
      </Card>

      <h2 className="mb-3 mt-10 text-lg font-semibold">Live — current data, split by mode</h2>
      <p className="mb-4 text-sm text-muted">Computed now from every record created in the app since the last reset (seeded history is excluded). Switch modes on the Demo page and run scenarios to watch these move.</p>
      {live.hasData ? <Table L={live.legacy} O={live.onesphere} left="Legacy records" right="One HomeSphere records" /> : <Card><div className="px-5 py-6 text-sm text-muted">No activity yet — run a scenario.</div></Card>}
    </div>
  );
}
