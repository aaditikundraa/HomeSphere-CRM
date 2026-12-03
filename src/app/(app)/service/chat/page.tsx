import Link from "next/link";
import { asc, desc, eq, and } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { aiEnabled } from "@/lib/ai";
import { AutomationTag, Card, PageHeader } from "@/components/ui";
import { ChatWindow } from "@/components/ChatWindow";

export default async function ChatPage({ searchParams }: { searchParams: Promise<{ c?: string; s?: string }> }) {
  await requireSession();
  const sp = await searchParams;
  const customers = await db.select().from(schema.customers).where(eq(schema.customers.status, "customer")).orderBy(asc(schema.customers.name));
  const featured = ["Amit Shah", "Meera Iyer", "Pooja Nair", "Arjun Mehta", "Sumidha Kapoor", "Vivek Bansal"];
  const cid = Number(sp.c) || customers.find((c) => c.name === "Amit Shah")?.id || customers[0]?.id;
  const customer = customers.find((c) => c.id === cid);
  const sessionId = sp.s || `chat-${cid}-1`;
  const msgs = await db.select().from(schema.chatMessages).where(and(eq(schema.chatMessages.sessionId, sessionId))).orderBy(asc(schema.chatMessages.id));
  const runs = await db.select().from(schema.automationRuns).where(and(eq(schema.automationRuns.automationKey, "V2"), eq(schema.automationRuns.customerId, cid))).orderBy(desc(schema.automationRuns.id)).limit(6);
  const nextSession = `chat-${cid}-${Date.now().toString(36)}`;

  return (
    <div>
      <PageHeader
        team="service"
        title="WhatsApp self-service bot"
        subtitle="Answers repetitive questions instantly from the customer's real data, and hands over to a human — with the transcript — for security faults, frustration, or when it can't help."
        actions={<AutomationTag k="V2" />}
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_440px_1fr]">
        <Card title="Chat as customer">
          <ul className="divide-y divide-line">
            {customers
              .filter((c) => featured.includes(c.name))
              .map((c) => (
                <li key={c.id}>
                  <Link href={`/service/chat?c=${c.id}`} className={`block px-5 py-2.5 text-sm hover:bg-canvas ${c.id === cid ? "bg-[#e3f4f3] font-semibold" : ""}`}>
                    {c.businessName ?? c.name} <span className="text-xs text-muted">· Seg {c.segment}</span>
                  </Link>
                </li>
              ))}
          </ul>
          <div className="border-t border-line p-4">
            <Link href={`/service/chat?c=${cid}&s=${nextSession}`} className="btn-secondary w-full">Start a new conversation</Link>
            <p className="mt-3 text-xs text-muted">Replies: {aiEnabled() ? "generative AI grounded in account facts" : "knowledge templates (add an Anthropic key for generative replies)"}.</p>
          </div>
        </Card>
        {customer && <ChatWindow customerId={customer.id} sessionId={sessionId} customerName={customer.name} messages={msgs.map((m) => ({ id: m.id, role: m.role, body: m.body, createdAt: m.createdAt.toISOString() }))} />}
        <Card title="What the automation decided">
          <ul className="divide-y divide-line">
            {runs.map((r) => (
              <li key={r.id} className="px-5 py-3 text-xs">
                <div className="flex flex-wrap gap-1">
                  {r.conditions.map((c, i) => (
                    <span key={i} className={`chip ${c.passed ? "bg-amber-50 text-amber-800" : "bg-[#e3f4f3] text-brand-teal-dark"}`}>{c.label}: {c.value}</span>
                  ))}
                </div>
                <div className="mt-1.5 font-medium text-ink">{r.actions.join(" · ")}</div>
                {r.humanStep && <div className="mt-1 font-semibold text-brand-violet">👤 {r.humanStep}</div>}
              </li>
            ))}
            {!runs.length && <li className="px-5 py-8 text-center text-sm text-muted">Send a message to see the bot's decision.</li>}
          </ul>
        </Card>
      </div>
    </div>
  );
}
