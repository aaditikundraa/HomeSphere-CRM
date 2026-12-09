import Link from "next/link";
import { DEF_BY_KEY, TEAM_META } from "@/lib/engine/catalog";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function PageHeader({ title, subtitle, team, actions }: { title: string; subtitle?: string; team?: keyof typeof TEAM_META; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        {team && (
          <div className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider" style={{ color: TEAM_META[team].color }}>
            <span className="h-2 w-2 rounded-full" style={{ background: TEAM_META[team].color }} />
            {TEAM_META[team].label} · {TEAM_META[team].journey}
          </div>
        )}
        <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-1 max-w-3xl text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, subtitle, children, className, actions, accent }: { title?: React.ReactNode; subtitle?: string; children: React.ReactNode; className?: string; actions?: React.ReactNode; accent?: string }) {
  return (
    <section className={cx("card overflow-hidden", className)} style={accent ? { borderTop: `3px solid ${accent}` } : undefined}>
      {(title || actions) && (
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-3.5">
          <div>
            {title && <h2 className="text-[15px] font-semibold text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
          </div>
          {actions}
        </div>
      )}
      <div>{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint, color }: { label: string; value: React.ReactNode; hint?: string; color?: string }) {
  return (
    <div className="card px-5 py-4">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-1 text-2xl font-bold" style={{ color: color ?? "#1f1d3a" }}>
        {value}
      </div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </div>
  );
}

const PRIORITY: Record<string, string> = {
  P1: "bg-red-600 text-white",
  P2: "bg-amber-500 text-white",
  P3: "bg-sky-100 text-sky-800",
  P4: "bg-slate-100 text-slate-600",
};
export function PriorityBadge({ p }: { p: string }) {
  return <span className={cx("chip", PRIORITY[p])}>{p}</span>;
}

const SEG: Record<string, [string, string]> = {
  A: ["Basic Security", "bg-slate-100 text-slate-700"],
  B: ["Connected Home", "bg-[#e6eef7] text-brand-blue"],
  C: ["Premium Home", "bg-[#f1ebf9] text-brand-violet"],
  D: ["Small Business", "bg-[#e3f4f3] text-brand-teal-dark"],
};
export function SegmentBadge({ s, short }: { s: string; short?: boolean }) {
  const [label, cls] = SEG[s] ?? [s, "bg-slate-100"];
  return <span className={cx("chip", cls)}>{short ? `Seg ${s}` : `${s} · ${label}`}</span>;
}

export function Chip({ children, tone = "slate" }: { children: React.ReactNode; tone?: "slate" | "green" | "red" | "amber" | "violet" | "indigo" | "teal" | "blue" }) {
  const t = {
    slate: "bg-slate-100 text-slate-700",
    green: "bg-emerald-50 text-emerald-700",
    red: "bg-red-50 text-red-700",
    amber: "bg-amber-50 text-amber-800",
    violet: "bg-[#f1ebf9] text-brand-violet",
    indigo: "bg-[#ececf8] text-brand-indigo",
    teal: "bg-[#e3f4f3] text-brand-teal-dark",
    blue: "bg-[#e6eef7] text-brand-blue",
  }[tone];
  return <span className={cx("chip", t)}>{children}</span>;
}

export function AutomationTag({ k }: { k: string | null | undefined }) {
  if (!k) return null;
  const a = DEF_BY_KEY[k];
  if (!a) return null;
  const meta = TEAM_META[a.team];
  if (a.code === "Extra")
    return (
      <span className="chip" style={{ background: meta.soft, color: meta.color }} title={`${a.name} (extra, not one of the 15)`}>
        ★ Partner programme
      </span>
    );
  return (
    <Link href={`/automations/${k}`} className="chip hover:opacity-80" style={{ background: meta.soft, color: meta.color }} title={a.name}>
      ⚡ {k}
    </Link>
  );
}

export function ScoreBar({ value, max = 100, color = "#31318C" }: { value: number; max?: number; color?: string }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-[#ecebf4]">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
      </div>
      <span className="text-xs font-semibold tabular-nums">{value}</span>
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="px-5 py-10 text-center text-sm text-muted">{children}</div>;
}

export function ReadOnlyBanner({ team, userTeam }: { team: string; userTeam: string }) {
  if (userTeam === team || userTeam === "manager") return null;
  return (
    <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
      👀 You're viewing the <b>{TEAM_META[team as "sales"].label}</b> hub as a member of <b>{TEAM_META[userTeam as "sales"].label}</b>. Everything is visible (One HomeSphere = one shared customer view) but actions are reserved for the {TEAM_META[team as "sales"].label} team.
    </div>
  );
}

export function fmtDate(d: Date | null | undefined, withTime = false) {
  if (!d) return "—";
  return d.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : { year: undefined }),
    timeZone: "Asia/Kolkata",
  });
}

export function relTime(d: Date, now: Date) {
  const s = Math.round((now.getTime() - d.getTime()) / 1000);
  const abs = Math.abs(s);
  const fut = s < 0;
  const f = (n: number, u: string) => (fut ? `in ${n}${u}` : `${n}${u} ago`);
  if (abs < 60) return fut ? "in a moment" : "just now";
  if (abs < 3600) return f(Math.round(abs / 60), "m");
  if (abs < 86400) return f(Math.round(abs / 3600), "h");
  return f(Math.round(abs / 86400), "d");
}

export function Flash({ msg, err }: { msg?: string; err?: string }) {
  if (!msg && !err) return null;
  return (
    <div className={cx("animate-slidein mb-5 rounded-xl border px-4 py-3 text-sm", err ? "border-red-200 bg-red-50 text-red-800" : "border-emerald-200 bg-emerald-50 text-emerald-900")}>
      {err ? "⚠️ " : "✅ "}
      {err ?? msg}
    </div>
  );
}

/** Demo-clock offset as "3 days 2 h" (the offset can be fractional after +2 hours). */
export function fmtOffset(days: number) {
  const totalH = Math.round(days * 24);
  const d = Math.floor(totalH / 24);
  const h = totalH - d * 24;
  return [d ? `${d} day${d === 1 ? "" : "s"}` : "", h ? `${h} h` : ""].filter(Boolean).join(" ") || "0 h";
}
