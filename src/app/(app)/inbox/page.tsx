import Link from "next/link";
import { NOT_SENT } from "@/lib/engine/shared/contactPolicy";
import { desc, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx } from "@/lib/core";
import { emailConfigured } from "@/lib/email";
import { AutomationTag, Card, Chip, PageHeader, Stat, relTime } from "@/components/ui";

export default async function Inbox({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  await requireSession();
  const ctx = await getCtx();
  const { f } = await searchParams;
  let rows = await db.select().from(schema.communications).orderBy(desc(schema.communications.id)).limit(300);
  const all = rows;
  if (f === "suppressed") rows = rows.filter((r) => NOT_SENT.has(r.status));
  else if (f === "blocked") rows = rows.filter((r) => r.status === "blocked");
  else if (f === "email") rows = rows.filter((r) => r.channel === "email" && !NOT_SENT.has(r.status));
  else if (f === "whatsapp") rows = rows.filter((r) => r.channel === "whatsapp" && !NOT_SENT.has(r.status));
  const cust = rows.length ? await db.select().from(schema.customers).where(inArray(schema.customers.id, Array.from(new Set(rows.map((r) => r.customerId))))) : [];
  const cmap = new Map(cust.map((c) => [c.id, c]));
  const tabs: [string, string][] = [["", "All"], ["email", "Email"], ["whatsapp", "WhatsApp"], ["suppressed", "Not sent"], ["blocked", "Blocked by policy"]];

  return (
    <div>
      <PageHeader
        title="Message centre"
        subtitle={`Every outbound message from every team and automation. ${(await emailConfigured()) ? "Email is live: messages to real addresses are delivered." : "Email isn't configured, so messages are kept here in the outbox."} WhatsApp is simulated in-app.`}
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <Stat label="Messages (latest 300)" value={all.length} />
        <Stat label="Delivered to real inboxes" value={all.filter((r) => r.status === "sent").length} color="#059669" />
        <Stat label="WhatsApp (simulated)" value={all.filter((r) => r.channel === "whatsapp").length} color="#25a35a" />
        <Stat label="Suppressed by rules" value={all.filter((r) => NOT_SENT.has(r.status)).length} color="#b45309" hint="messages that would have hurt the relationship" />
      </div>
      <Card
        actions={
          <div className="flex gap-1">
            {tabs.map(([k, l]) => (
              <Link key={k} href={k ? `/inbox?f=${k}` : "/inbox"} className={`chip ${(f ?? "") === k ? "bg-brand-indigo text-white" : "bg-canvas text-muted"}`}>{l}</Link>
            ))}
          </div>
        }
        title="Outbox"
      >
        <ul className="divide-y divide-line">
          {rows.map((m) => {
            const c = cmap.get(m.customerId);
            return (
              <li key={m.id} className={`px-5 py-3 ${NOT_SENT.has(m.status) ? "bg-amber-50/50" : ""}`}>
                <div className="flex flex-wrap items-center gap-1.5 text-sm">
                  <Link href={`/customers/${m.customerId}`} className="font-semibold hover:text-brand-indigo">{c?.businessName ?? c?.name}</Link>
                  <span className="text-xs text-muted">{m.channel === "email" ? c?.email : c?.phone}</span>
                  <Chip tone={m.channel === "whatsapp" ? "green" : m.channel === "email" ? "blue" : "violet"}>{m.channel}</Chip>
                  <AutomationTag k={m.automationKey} />
                  <Chip tone={NOT_SENT.has(m.status) ? "amber" : m.status === "sent" ? "green" : m.status === "failed" ? "red" : "slate"}>{m.status}</Chip>
                  {m.mode === "legacy" && <Chip tone="amber">before</Chip>}
                  <span className="ml-auto text-xs text-muted">{relTime(m.createdAt, ctx.now)} · {m.sentBy}</span>
                </div>
                {m.subject && <div className="mt-1 text-sm font-medium">{m.subject}</div>}
                <div className={`mt-0.5 line-clamp-2 text-xs ${NOT_SENT.has(m.status) ? "text-amber-900" : "text-muted"}`}>{m.body}</div>
                {m.statusNote && <div className="mt-0.5 text-[11px] text-[#9a99b0]">{m.statusNote}</div>}
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
