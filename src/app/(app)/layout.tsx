import { fmtOffset } from "@/components/ui";
import { Suspense } from "react";
import { and, eq, inArray, sql } from "drizzle-orm";
import { LogOut, CalendarClock } from "lucide-react";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx, stageOf } from "@/lib/core";
import { Sidebar, MobileNav } from "@/components/Sidebar";
import { NotificationBell } from "@/components/NotificationBell";
import { FlashFromUrl } from "@/components/FlashFromUrl";
import { TEAM_META } from "@/lib/engine/catalog";
import { logoutAction, setModeAction } from "../actions";
import { ModeSwitch } from "@/components/ModeSwitch";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const ctx = await getCtx();
  const teams = session.team === "manager" ? ["marketing", "sales", "service", "manager"] : [session.team];
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.approvals)
    .where(and(eq(schema.approvals.status, "pending"), inArray(schema.approvals.team, teams)));
  const meta = TEAM_META[session.team];

  return (
    <div className="flex min-h-screen">
      <Sidebar team={session.team} approvals={Number(n)} stage={stageOf(ctx)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-line bg-white/90 px-5 py-2.5 backdrop-blur">
          <ModeSwitch stage={stageOf(ctx)} action={setModeAction} />
          <div className="hidden items-center gap-1.5 rounded-lg bg-canvas px-2.5 py-1.5 text-xs text-muted md:flex" title="Demo clock — fast-forward from the Demo control panel">
            <CalendarClock size={14} />
            {ctx.now.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}
            {ctx.offsetDays > 0 && <span className="rounded bg-amber-100 px-1 font-semibold text-amber-800">+{fmtOffset(ctx.offsetDays)}</span>}
          </div>
          <div className="flex-1" />
          <NotificationBell />
          <div className="flex items-center gap-2.5 rounded-xl border border-line px-2.5 py-1.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold text-white" style={{ background: meta.color }}>
              {session.name.slice(0, 1).toUpperCase()}
            </div>
            <div className="hidden leading-tight sm:block">
              <div className="text-sm font-semibold">{session.name}</div>
              <div className="text-[11px] font-medium" style={{ color: meta.color }}>{meta.label} team</div>
            </div>
            <form action={logoutAction}>
              <button className="ml-1 rounded-md p-1.5 text-muted hover:bg-canvas hover:text-ink" title="Sign out" aria-label="Sign out">
                <LogOut size={16} />
              </button>
            </form>
          </div>
        </header>
        <MobileNav />
        {stageOf(ctx) === "before" && (
          <div className="border-b border-amber-200 bg-amber-50 px-5 py-2 text-center text-xs font-medium text-amber-900">
            BEFORE — how HomeSphere worked before the project: no scoring, round-robin allocation, first-come-first-served service, broad campaigns. <a href="/before" className="underline">Read the problem statement</a>
          </div>
        )}
        {stageOf(ctx) === "part1" && (
          <div className="border-b border-[#dcd6ee] bg-[#f4f1fb] px-5 py-2 text-center text-xs font-medium text-brand-indigo">
            PART 1 — One HomeSphere: 15 automations, each team runs its own rules. <a href="/part-1" className="underline">What Part 1 changed</a>
          </div>
        )}
        {stageOf(ctx) === "part2" && (
          <div className="border-b border-teal-200 bg-teal-50 px-5 py-2 text-center text-xs font-medium text-teal-900">
            PART 2 — Integrated system: the same 15 automations now share one identity, one contact policy, one owner, one health score and one priority order. <a href="/part-b" className="underline">What Part 2 changed</a>
          </div>
        )}
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-5 py-6 lg:px-8">
          <Suspense>
            <FlashFromUrl />
          </Suspense>
          {children}
        </main>
      </div>
    </div>
  );
}
