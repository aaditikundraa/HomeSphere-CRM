import Link from "next/link";
import { and, desc, eq, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { suggestReply } from "@/lib/ai";
import { findArticle, similarity } from "@/lib/kb";
import { sendAssistReplyAction } from "@/app/actions";
import { AutomationTag, Card, Chip, fmtDate } from "./ui";
import { Sparkles } from "lucide-react";

type Ticket = typeof schema.tickets.$inferSelect;

/** Agent Assist: suggested reply, 3 most similar resolved tickets, and the matching knowledge-base article. */
export async function AgentAssist({ t, customerName, entitlement, complaintNumber, canAct, back }: { t: Ticket; customerName: string; entitlement: string; complaintNumber?: number; canAct: boolean; back: string }) {
  const text = `${t.subject} ${t.description}`;
  const kb = findArticle(t.category, text);
  const pool = await db
    .select()
    .from(schema.tickets)
    .where(and(eq(schema.tickets.status, "resolved"), ne(schema.tickets.id, t.id)))
    .orderBy(desc(schema.tickets.resolvedAt))
    .limit(300);
  const similar = pool
    .map((x) => ({ x, s: similarity(text, `${x.subject} ${x.description}`) + (x.category === t.category ? 0.25 : 0) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 3);
  const reply = await suggestReply({ customerName, subject: t.subject, description: t.description, entitlement, priority: t.priority, slaHours: t.slaHours, kbTitle: kb.title, kbSteps: kb.steps, complaintNumber });

  return (
    <Card accent="#3F9A96" title={<span className="flex items-center gap-2"><Sparkles size={16} className="text-brand-teal-dark" /> Agent Assist</span>} subtitle={`Suggested reply (${reply.by === "ai" ? "AI draft" : "template"}) — edit before sending`} actions={<AutomationTag k="V2" />}>
      <div className="space-y-4 px-5 py-4 text-sm">
        {canAct && t.status !== "resolved" ? (
          <form action={sendAssistReplyAction} className="space-y-2">
            <input type="hidden" name="ticketId" value={t.id} /><input type="hidden" name="back" value={back} />
            <textarea name="body" className="input min-h-28 font-[inherit]" defaultValue={reply.text} />
            <div className="flex items-center gap-2">
              <select name="channel" className="input w-36" defaultValue={t.channel === "Email" ? "email" : "whatsapp"}>
                <option value="whatsapp">WhatsApp</option>
                <option value="email">Email</option>
              </select>
              <button className="btn-primary">Use reply</button>
            </div>
          </form>
        ) : (
          <pre className="whitespace-pre-wrap rounded-lg bg-canvas p-3 font-[inherit]">{reply.text}</pre>
        )}
        <div>
          <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Knowledge base · {kb.id}</div>
          <div className="font-medium">{kb.title}</div>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-xs text-[#46455f]">{kb.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
        </div>
        <div>
          <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Similar resolved tickets</div>
          <ul className="space-y-1.5">
            {similar.map(({ x, s }) => (
              <li key={x.id} className="text-xs">
                <Link href={`/service/tickets/${x.id}`} className="font-medium hover:text-brand-teal-dark">#{x.id} {x.subject}</Link>{" "}
                <Chip tone="slate">{Math.round(Math.min(1, s) * 100)}% match</Chip>
                <span className="text-muted"> · resolved {fmtDate(x.resolvedAt)}</span>
              </li>
            ))}
            {!similar.length && <li className="text-xs text-muted">No resolved tickets yet.</li>}
          </ul>
        </div>
      </div>
    </Card>
  );
}
