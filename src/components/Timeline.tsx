import { desc, eq } from "drizzle-orm";
import { getSession } from "@/lib/auth";
import { activityView, roleOf } from "@/lib/engine/shared/access";
import { NOT_SENT } from "@/lib/engine/shared/contactPolicy";
import { db, schema } from "@/db";
import { TEAM_META } from "@/lib/engine/catalog";
import { AutomationTag, Chip, fmtDate } from "./ui";
import { Mail, MessageCircle, Phone, Activity, Ban } from "lucide-react";
import { customerRepliedAction } from "@/app/actions";

export async function Timeline({ customerId, team, limit = 60, back }: { customerId: number; team?: string; limit?: number; back?: string }) {
  // Field access is enforced here, on the server: service case notes are masked for Marketing and Sales.
  const role = roleOf((await getSession())?.team ?? "marketing");
  const [rawActs, comms] = await Promise.all([
    db.select().from(schema.activities).where(eq(schema.activities.customerId, customerId)).orderBy(desc(schema.activities.createdAt), desc(schema.activities.id)).limit(limit),
    db.select().from(schema.communications).where(eq(schema.communications.customerId, customerId)).orderBy(desc(schema.communications.createdAt), desc(schema.communications.id)).limit(limit),
  ]);
  const acts = rawActs.map((a) => activityView(a, role));
  type Item = { at: Date; id: string; kind: "act" | "comm"; a?: (typeof acts)[number]; c?: (typeof comms)[number] };
  const items: Item[] = [
    ...acts.filter((a) => !team || a.team === team).map((a) => ({ at: a.createdAt, id: `a${a.id}`, kind: "act" as const, a })),
    ...(team ? [] : comms.map((c) => ({ at: c.createdAt, id: `c${c.id}`, kind: "comm" as const, c }))),
  ].sort((x, y) => y.at.getTime() - x.at.getTime() || y.id.localeCompare(x.id)).slice(0, limit);

  if (!items.length) return <div className="px-5 py-8 text-center text-sm text-muted">Nothing yet.</div>;
  return (
    <ol className="relative px-5 py-4">
      {items.map((it) => {
        if (it.kind === "act") {
          const a = it.a!;
          const color = TEAM_META[a.team as "sales"]?.color ?? "#6b6a86";
          return (
            <li key={it.id} className="relative flex gap-3 pb-4 pl-1">
              <span className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white" style={{ background: color }}>
                <Activity size={12} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  {a.title} <AutomationTag k={a.automationKey} />
                  {a.mode === "legacy" && <Chip tone="amber">before</Chip>}
                </div>
                {a.detail && <div className="mt-0.5 whitespace-pre-line text-xs text-muted">{a.detail}</div>}
                <div className="mt-0.5 text-[11px] text-[#a3a2b8]">{fmtDate(a.createdAt, true)} · {TEAM_META[a.team as "sales"]?.label ?? a.team}</div>
              </div>
            </li>
          );
        }
        const c = it.c!;
        const Icon = NOT_SENT.has(c.status) ? Ban : c.channel === "email" ? Mail : c.channel === "whatsapp" ? MessageCircle : Phone;
        const bg = NOT_SENT.has(c.status) ? "#d97706" : c.channel === "whatsapp" ? "#25a35a" : c.channel === "email" ? "#35619A" : "#5C2F8C";
        return (
          <li key={it.id} className="relative flex gap-3 pb-4 pl-1">
            <span className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white" style={{ background: bg }}>
              <Icon size={12} />
            </span>
            <div className={`min-w-0 flex-1 rounded-lg border p-2.5 ${NOT_SENT.has(c.status) ? "border-amber-200 bg-amber-50/60" : "border-line bg-[#fbfbfe]"}`}>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-semibold capitalize">{c.channel === "call" ? "Call" : c.channel}</span>
                {c.subject && <span className="font-medium text-ink">· {c.subject}</span>}
                <AutomationTag k={c.automationKey} />
                <Chip tone={NOT_SENT.has(c.status) ? "amber" : c.status === "sent" ? "green" : c.status === "failed" ? "red" : "slate"}>
                  {c.status === "blocked" ? "not sent — blocked by contact policy" : NOT_SENT.has(c.status) ? "not sent — suppressed" : c.status === "sent" ? "delivered to inbox" : c.status}
                </Chip>
                {c.mode === "legacy" && <Chip tone="amber">before</Chip>}
              </div>
              <div className={`mt-1 whitespace-pre-line text-xs ${NOT_SENT.has(c.status) ? "text-amber-900 line-through decoration-amber-400" : "text-[#46455f]"}`}>{c.body.length > 320 ? c.body.slice(0, 320) + "…" : c.body}</div>
              {c.statusNote && <div className="mt-1 text-[11px] text-muted">{c.statusNote}</div>}
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#a3a2b8]">
                <span>{fmtDate(c.createdAt, true)} · {c.sentBy}</span>
                {c.repliedAt ? (
                  <Chip tone="green">customer replied {fmtDate(c.repliedAt, true)}</Chip>
                ) : back && c.status === "sent" && (c.kind === "offer" || c.kind === "survey" || c.kind === "onboarding") ? (
                  <form action={customerRepliedAction}>
                    <input type="hidden" name="communicationId" value={c.id} />
                    <input type="hidden" name="back" value={back} />
                    <button className="font-semibold text-brand-teal-dark hover:underline">Customer replied</button>
                  </form>
                ) : null}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
