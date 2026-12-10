import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { PendingButton } from "@/components/PendingButton";
import { getCtx } from "@/lib/core";
import { emailStatus } from "@/lib/email";
import { aiEnabled } from "@/lib/ai";
import { SCENARIOS } from "@/lib/scenarios";
import { TEAM_META } from "@/lib/engine/catalog";
import { AutomationTag, Card, Chip, PageHeader, fmtOffset } from "@/components/ui";
import { clearEmailSettingsAction, compareAction, resetClockAction, resetDemoAction, saveEmailSettingsAction, scenarioAction, setModeAction, testEmailAction } from "../../actions";

const GROUPS: { id: "marketing" | "sales" | "service" | "cross"; title: string; color: string }[] = [
  { id: "marketing", title: "Marketing scenarios", color: TEAM_META.marketing.color },
  { id: "sales", title: "Sales scenarios", color: TEAM_META.sales.color },
  { id: "service", title: "Service scenarios", color: TEAM_META.service.color },
  { id: "cross", title: "Cross-team & time", color: "#35619A" },
];


export default async function Demo() {
  const session = await requireSession();
  const [ctx, mail] = await Promise.all([getCtx(), emailStatus()]);
  const isManager = session.team === "manager";
  return (
    <div>
      <PageHeader
        title="Demo control panel"
        subtitle="Each button plays a situation from the professor's brief through the real automations. Toggle Before / One HomeSphere to replay the same situation the old way."
      />

      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <Card title="1 · Choose the mode">
          <form action={setModeAction} className="flex gap-2 p-4">
            <input type="hidden" name="back" value="/demo" />
            <button name="mode" value="legacy" className={`flex-1 rounded-xl border-2 p-3 text-left ${ctx.mode === "legacy" ? "border-amber-500 bg-amber-50" : "border-line"}`}>
              <div className="font-semibold text-amber-700">Before</div>
              <div className="text-xs text-muted">HomeSphere today: no scoring, FIFO queue, broad campaigns</div>
            </button>
            <button name="mode" value="onesphere" className={`flex-1 rounded-xl border-2 p-3 text-left ${ctx.mode === "onesphere" ? "border-brand-indigo bg-[#f5f5fc]" : "border-line"}`}>
              <div className="font-semibold text-brand-indigo">One HomeSphere</div>
              <div className="text-xs text-muted">All 15 automations with human checkpoints</div>
            </button>
          </form>
        </Card>
        <Card title="2 · Demo clock">
          <div className="space-y-3 p-4 text-sm">
            <div>Today in the demo: <b>{ctx.now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" })}</b> {ctx.offsetDays > 0 && <Chip tone="amber">+{fmtOffset(ctx.offsetDays)}</Chip>}</div>
            <div className="flex gap-2">
              <form action={scenarioAction}><input type="hidden" name="id" value="ff-2h" /><button className="btn-secondary btn-sm">+2 hours</button></form>
              <form action={scenarioAction}><input type="hidden" name="id" value="ff-3" /><button className="btn-secondary btn-sm">+3 days</button></form>
              <form action={scenarioAction}><input type="hidden" name="id" value="ff-7" /><button className="btn-secondary btn-sm">+7 days</button></form>
              <form action={resetClockAction}><input type="hidden" name="back" value="/demo" /><button className="btn-ghost btn-sm">Back to today</button></form>
            </div>
            <p className="text-xs text-muted">+2 hours runs the hourly checks (SLA escalation matrix, first-contact SLA). The day buttons run the daily automations: follow-ups, stalled deals, dormant leads, onboarding, churn, renewals, win-back, preventive visits and offers.</p>
          </div>
        </Card>
        <Card title="3 · Integrations & reset">
          <div className="space-y-2 p-4 text-sm">
            <div className="flex items-center justify-between">Email delivery {mail.configured ? <Chip tone="green">live SMTP</Chip> : <Chip tone="slate">in-app outbox</Chip>}</div>
            <a href="#email" className="block text-xs text-brand-indigo underline">{mail.configured ? "Email settings" : "Add email details to send real emails →"}</a>
            <div className="flex items-center justify-between">AI (sentiment, bot, proposals) {aiEnabled() ? <Chip tone="green">Anthropic API</Chip> : <Chip tone="slate">rule-based</Chip>}</div>
            <div className="flex items-center justify-between">WhatsApp <Chip tone="slate">simulated</Chip></div>
            <form action={resetDemoAction} className="flex items-center gap-2 border-t border-line pt-3">
              <input type="hidden" name="back" value="/demo" />
              <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" required /> I want to reset</label>
              <button className="btn-danger btn-sm ml-auto">Reset demo data</button>
            </form>
            <p className="text-[11px] text-muted">Restores all demo customers, deals and tickets. Team accounts are kept.</p>
            <form action={compareAction} className="border-t border-line pt-3">
              <PendingButton className="btn-secondary btn-sm w-full" label="▶ Compare before vs after (resets data, 10–20 s)" pendingLabel="Running both passes… (about 10–20 s)" />
            </form>
          </div>
        </Card>
      </div>


      <div id="email" className="mb-6 scroll-mt-20">
        <Card title="4 · Email settings" accent="#31318C" subtitle={mail.configured ? `Live: sending from ${mail.user} via ${mail.host}${mail.source === "env" ? " (from environment variables)" : ""}` : "Not set up — every email is kept in the in-app outbox (Message centre)."}>
          <div className="grid gap-6 p-5 lg:grid-cols-[1.4fr_1fr]">
            {isManager ? (
              <form action={saveEmailSettingsAction} className="grid gap-3 text-sm sm:grid-cols-2">
                <label className="sm:col-span-2">
                  <span className="mb-1 block text-xs font-semibold text-muted">Provider</span>
                  <select name="preset" defaultValue={mail.host === "smtp.gmail.com" || !mail.host ? "gmail" : mail.host === "smtp.office365.com" ? "outlook" : "custom"} className="input w-full">
                    <option value="gmail">Gmail (smtp.gmail.com, port 465)</option>
                    <option value="outlook">Outlook / Microsoft 365 (smtp.office365.com, port 587)</option>
                    <option value="custom">Other SMTP server (fill in host and port)</option>
                  </select>
                </label>
                <label>
                  <span className="mb-1 block text-xs font-semibold text-muted">SMTP host (other only)</span>
                  <input name="host" defaultValue={mail.host} placeholder="smtp.example.org" className="input w-full" />
                </label>
                <label>
                  <span className="mb-1 block text-xs font-semibold text-muted">Port (other only)</span>
                  <input name="port" type="number" defaultValue={mail.port} className="input w-full" />
                </label>
                <label>
                  <span className="mb-1 block text-xs font-semibold text-muted">Login email</span>
                  <input name="user" type="email" required defaultValue={mail.user} placeholder="you@gmail.com" className="input w-full" />
                </label>
                <label>
                  <span className="mb-1 block text-xs font-semibold text-muted">Password / app password</span>
                  <input name="pass" type="password" autoComplete="new-password" placeholder={mail.hasPassword ? (mail.passwordUnreadable ? "Saved password can't be read — enter it again" : "•••••••• saved (leave blank to keep)") : "16-character app password"} className="input w-full" />
                </label>
                <label>
                  <span className="mb-1 block text-xs font-semibold text-muted">“From” name (optional)</span>
                  <input name="from" defaultValue={mail.from} placeholder="HomeSphere <you@gmail.com>" className="input w-full" />
                </label>
                <label>
                  <span className="mb-1 block text-xs font-semibold text-muted">Demo inbox (optional)</span>
                  <input name="demoInbox" type="email" defaultValue={mail.demoInbox ?? ""} placeholder="where demo customers' emails go" className="input w-full" />
                </label>
                <label className="sm:col-span-2">
                  <span className="mb-1 block text-xs font-semibold text-muted">Allowlist — real addresses that may receive emails (comma-separated)</span>
                  <input name="allowlist" defaultValue={mail.allowlist.join(", ")} placeholder="you@gmail.com, classmate@gmail.com" className="input w-full" />
                </label>
                <div className="flex gap-2 sm:col-span-2">
                  <button className="btn-primary btn-sm">Save email settings</button>
                </div>
              </form>
            ) : (
              <p className="text-sm text-muted">Only a manager account can change the email settings (sign in as professor@homesphere.demo).</p>
            )}
            <div className="space-y-3 text-xs text-[#46455f]">
              {isManager && mail.configured && (
                <form action={testEmailAction} className="flex gap-2">
                  <input name="to" type="email" placeholder={session.email} defaultValue={mail.demoInbox ?? ""} className="input flex-1" />
                  <button className="btn-secondary btn-sm whitespace-nowrap">Send test email</button>
                </form>
              )}
              <p><b>Gmail:</b> turn on 2-Step Verification, then create an <b>app password</b> at myaccount.google.com → Security → App passwords, and paste it here. Your normal Gmail password will not work.</p>
              <p><b>Who receives what:</b> a customer with a real address gets the email only if that address is on the <b>allowlist</b> (your login and the demo inbox always are). Demo customers (example.com / homesphere.demo) are only copied to the <b>demo inbox</b>, at most 3 per run and 15 per 10 minutes, so a fast-forward stays quick.</p>
              <p>The password is encrypted before it is stored and is never shown again. Settings survive “Reset demo data”.</p>
              {isManager && mail.source === "app" && (
                <form action={clearEmailSettingsAction}><button className="btn-ghost btn-sm text-red-600">Remove email settings</button></form>
              )}
            </div>
          </div>
        </Card>
      </div>

      <div className="mb-6 rounded-2xl border border-line bg-white p-5">
        <div className="text-sm font-semibold">Suggested 7-minute presentation flow</div>
        <ol className="mt-2 grid gap-1.5 text-sm text-[#46455f] md:grid-cols-2">
          <li>1. <b>Before</b> mode → “Run Cases 1–4 together” → show the FIFO queue.</li>
          <li>2. Switch to <b>One HomeSphere</b> → reset → run Cases 1–4 again → queue reorders (P1 lock first).</li>
          <li>3. “Guide download vs ₹2 lakh consultation” → Marketing hub scores + MQL handoff.</li>
          <li>4. “₹3 lakh small-business enquiry” → Sales routing log + approval.</li>
          <li>5. “Sumidha complains…” → Customer 360: hold, renewal held, deal paused.</li>
          <li>6. Launch the camera campaign → see Sumidha suppressed in the preview.</li>
          <li>7. “Resolve Sumidha's complaint” → hold lifted, renewal with goodwill, referral ask.</li>
          <li>8. Fast-forward 7 days → churn, warranty → Care, quote follow-ups. End on Brief coverage.</li>
        </ol>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {GROUPS.map((g) => (
          <Card key={g.id} title={<span style={{ color: g.color }}>{g.title}</span>} accent={g.color}>
            <ul className="divide-y divide-line">
              {SCENARIOS.filter((s) => s.team === g.id && !s.id.startsWith("ff-")).map((s) => (
                <li key={s.id} className="flex items-center gap-3 px-5 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold">{s.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted">
                      {s.brief}
                      {s.automations.map((k) => <AutomationTag key={k} k={k} />)}
                    </div>
                  </div>
                  <form action={scenarioAction}>
                    <input type="hidden" name="id" value={s.id} />
                    <button className="btn-primary btn-sm whitespace-nowrap">▶ Run</button>
                  </form>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
      <p className="mt-6 text-center text-xs text-muted">
        Tip: change a demo customer's email to a real inbox on their <Link href="/customers" className="underline">Customer 360</Link> page to receive the automated emails live during the presentation.
      </p>
    </div>
  );
}
