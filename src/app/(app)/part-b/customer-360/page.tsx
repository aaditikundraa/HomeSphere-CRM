import Link from "next/link";
import { and, desc, eq, isNull, isNotNull, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx, inr } from "@/lib/core";
import { DATA_GROUPS, MASK, accessTo, holdText, roleOf, ticketView, type Role } from "@/lib/engine/shared/access";
import { maskMobile } from "@/lib/engine/shared/identity";
import { PRODUCT_LABELS } from "@/lib/engine/scoring";
import { Card, Chip, PageHeader, fmtDate, relTime } from "@/components/ui";

export const dynamic = "force-dynamic";

const ROLES: { key: Role; label: string; color: string }[] = [
  { key: "marketing", label: "Marketing", color: "#5C2F8C" },
  { key: "sales", label: "Sales", color: "#31318C" },
  { key: "service", label: "Service", color: "#3F9A96" },
];
const ACCESS_LABEL = { full: "Full", summary: "Summary", hidden: "Hidden" } as const;
const ACCESS_TONE = { full: "green", summary: "amber", hidden: "red" } as const;

type Row = [label: string, value: React.ReactNode];

export default async function Customer360ByRolePage({ searchParams }: { searchParams: Promise<{ as?: string; id?: string }> }) {
  const session = await requireSession();
  const ctx = await getCtx();
  const sp = await searchParams;
  // Server-side rule: only the manager/professor may preview another team's view; everyone else sees their own.
  const own = roleOf(session.team);
  const role: Role = own === "manager" && ROLES.some((r) => r.key === sp.as) ? (sp.as as Role) : own === "manager" ? "service" : own;

  const picks = await db
    .select({ id: schema.customers.id, name: schema.customers.name, partbKey: schema.customers.partbKey })
    .from(schema.customers)
    .where(and(isNull(schema.customers.mergedIntoId), or(isNotNull(schema.customers.partbKey), eq(schema.customers.serviceHold, true), eq(schema.customers.segment, "C"))))
    .limit(12);
  const id = Number(sp.id) || picks.find((p) => p.partbKey === "scenario-b")?.id || picks[0]?.id;
  const [c] = id ? await db.select().from(schema.customers).where(eq(schema.customers.id, id)) : [];
  if (!c) return <PageHeader title="Customer 360 by role" subtitle="No customers yet." />;

  const [ids, consents, events, leads, deals, tickets, devices] = await Promise.all([
    db.select().from(schema.identities).where(eq(schema.identities.customerId, c.id)),
    db.select().from(schema.consents).where(eq(schema.consents.customerId, c.id)),
    db.select().from(schema.webEvents).where(eq(schema.webEvents.customerId, c.id)).orderBy(desc(schema.webEvents.id)).limit(5),
    db.select().from(schema.leads).where(eq(schema.leads.customerId, c.id)).orderBy(desc(schema.leads.id)),
    db.select().from(schema.deals).where(eq(schema.deals.customerId, c.id)).orderBy(desc(schema.deals.id)),
    db.select().from(schema.tickets).where(eq(schema.tickets.customerId, c.id)).orderBy(desc(schema.tickets.id)).limit(5),
    db.select().from(schema.devices).where(eq(schema.devices.customerId, c.id)),
  ]);
  // Account relationships: who referred them, whom they referred, their account owner and any records merged into this one.
  const [referrer, referred, owner, absorbed] = await Promise.all([
    c.referredById ? db.select({ id: schema.customers.id, name: schema.customers.name }).from(schema.customers).where(eq(schema.customers.id, c.referredById)).then((r) => r[0]) : null,
    db.select({ name: schema.customers.name }).from(schema.customers).where(eq(schema.customers.referredById, c.id)),
    c.accountOwnerId ? db.select({ name: schema.reps.name }).from(schema.reps).where(eq(schema.reps.id, c.accountOwnerId)).then((r) => r[0]) : null,
    db.select({ hsId: schema.customers.hsId, name: schema.customers.name }).from(schema.customers).where(eq(schema.customers.mergedIntoId, c.id)),
  ]);
  const open = deals.filter((d) => !["won", "lost"].includes(d.stage));
  const lead = leads.find((l) => l.stage !== "merged") ?? leads[0];
  const latest = (...ds: (Date | null | undefined)[]) => ds.filter(Boolean).sort((a, b) => b!.getTime() - a!.getTime())[0] ?? null;

  // Real last-change time per group; values that have not changed since the record was seeded say so.
  const freshness = (at: Date | null, update: string) => {
    if (!at || at.getTime() <= c.createdAt.getTime() + 60_000) return update === "batch" ? "nightly batch · seeded, no change yet" : "seeded · no change since the record was created";
    return `updated ${fmtDate(at)} (${relTime(at, ctx.now)})`;
  };

  // Each group's rows are built only when the role may see them, so masked data never reaches the page.
  const build: Record<string, () => { rows: Row[]; at: Date | null }> = {
    identity: () => ({
      rows: [["HS-ID", c.hsId ?? "—"], ["Name · city", `${c.name} · ${c.city}`], ["Verified mobile", maskMobile(c.phone)], ["Emails", ids.filter((i) => i.kind === "email").map((i) => i.value).join(", ") || c.email], ["Linked web / app IDs", ids.filter((i) => ["cookie", "app_id", "session_token"].includes(i.kind)).map((i) => `${i.kind}: ${i.value}`).join(", ") || "—"],
        ["Account type", c.businessName ? `Business — ${c.businessName} · ${c.locations} location${c.locations === 1 ? "" : "s"}` : `Household · ${c.propertyType}`],
        ["Referred by · referrals", `${referrer?.name ?? "—"} · ${Math.max(c.referralsCount, referred.length)} made${referred.length ? ` (${referred.map((r) => r.name).join(", ")})` : ""}`],
        ["Account owner", owner?.name ?? (c.ownerUser ? `${c.ownerUser} (${c.ownerTeam})` : "—")],
        ["Merged records", absorbed.length ? absorbed.map((a) => `${a.hsId ?? "—"} (${a.name})`).join(", ") : "none"]],
      at: latest(...ids.map((i) => i.createdAt), c.createdAt),
    }),
    consent: () => ({
      rows: consents.length ? consents.map((k): Row => [`${k.channel} · ${k.purpose}`, `${k.granted ? "✓ granted" : "✗ withdrawn"} — ${k.changedBy}`]) : [["Marketing consent (legacy flag)", c.consentMarketing ? "✓ yes" : "✗ no"]],
      at: latest(...consents.map((k) => k.updatedAt)),
    }),
    engagement: () => ({ rows: events.length ? events.map((e): Row => [fmtDate(e.createdAt), `${e.type} · ${e.detail}`]) : [["Events", "none recorded"]], at: latest(...events.map((e) => e.createdAt)) }),
    scores: () => ({
      rows: [["Segment · value tier", `${c.segment} · ${c.valueTier ?? "—"}`], ["Lead score", lead ? `${lead.score} (fit ${lead.fitScore} + intent ${lead.intentScore}) · ${lead.stage}` : "—"]],
      at: latest(lead?.createdAt),
    }),
    sales: () => ({
      rows: [["Owner", c.ownerTeam ? `${c.ownerTeam}${c.ownerUser ? ` · ${c.ownerUser}` : ""}` : "—"], ...open.map((d): Row => [d.title, `${d.stage}${d.holdStatus ? ` · ${d.holdStatus}` : ""} · ${accessTo(role, "sales") === "full" ? inr(d.value) : MASK}`])],
      at: latest(...deals.map((d) => d.stageEnteredAt)),
    }),
    billing: () => ({
      rows: [["Products", c.products.map((p) => PRODUCT_LABELS[p] ?? p).join(", ") || "—"], ...(accessTo(role, "billing") === "full" ? ([["Lifetime spend", inr(c.lifetimeValue)], ["Care", `${c.careStatus}${c.careRenewalDate ? ` · renews ${fmtDate(c.careRenewalDate)}` : ""}`], ["Referrals", String(c.referralsCount)]] as Row[]) : ([["Spend · Care · renewal", MASK]] as Row[]))],
      at: null,
    }),
    devices: () => ({ rows: [...devices.map((d): Row => [`${d.type} · ${d.location}`, `${d.status} · last seen ${relTime(d.lastSeenAt, ctx.now)}`]), ["App usage (30 days)", `${c.appUsageChange}%`]], at: latest(...devices.map((d) => d.lastSeenAt)) }),
    service: () => ({
      rows: [...tickets.map((t): Row => { const v = ticketView(t, role); return [`#${t.id} ${v.subject}`, `${t.priority} · ${t.status} · notes: ${v.description.slice(0, 80)}`]; }), ["Last CSAT", c.lastCsat != null ? `${c.lastCsat}/5` : "—"]],
      at: latest(...tickets.map((t) => t.createdAt)),
    }),
    health: () => ({
      rows: [
        ["Service hold", holdText(role, c.serviceHold, c.serviceHoldReason)],
        ...(accessTo(role, "health") === "full" ? ([["Health", c.health != null ? `${c.health}/100${c.healthStale ? " · stale" : ""}` : "—"], ["Reasons", (c.healthReasons ?? []).join(" · ") || "—"]] as Row[]) : ([["Health score & reasons", MASK]] as Row[])),
      ],
      at: c.healthUpdatedAt,
    }),
  };

  return (
    <div>
      <PageHeader title="Customer 360 by role" subtitle="The nine data groups, their minimum fields, system of record, update type, who may edit and who may read — and the same customer as each team sees it." />

      <Card title="The nine data groups" accent="#2f7f7b">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-muted"><th className="px-5 py-2">Group & minimum fields</th><th>System of record</th><th>Update</th><th>Who may edit</th>{ROLES.map((r) => <th key={r.key} className="pr-3">{r.label}</th>)}</tr></thead>
            <tbody>
              {DATA_GROUPS.map((g) => (
                <tr key={g.key} className="border-t border-line align-top">
                  <td className="px-5 py-2"><div className="text-sm font-semibold">{g.title}</div><div className="text-muted">{g.fields.join(" · ")}</div></td>
                  <td className="py-2 pr-3">{g.systemOfRecord}</td>
                  <td className="py-2 pr-3">{g.update}</td>
                  <td className="py-2 pr-3">{g.editors}</td>
                  {ROLES.map((r) => <td key={r.key} className="py-2 pr-3" title={g.note?.[r.key] ?? ""}><Chip tone={ACCESS_TONE[g.access[r.key]]}>{ACCESS_LABEL[g.access[r.key]]}</Chip></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="mb-4 mt-8 flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-bold">View as</h2>
        <div className="flex rounded-xl bg-canvas p-1 text-xs font-semibold" role="tablist">
          {ROLES.map((r) => {
            const on = r.key === role;
            const allowed = own === "manager" || own === r.key;
            return allowed ? (
              <Link key={r.key} href={`?as=${r.key}&id=${c.id}`} role="tab" aria-selected={on} className={`rounded-lg px-3 py-1.5 ${on ? "text-white shadow" : "text-muted hover:text-ink"}`} style={on ? { background: r.color } : undefined}>{r.label}</Link>
            ) : (
              <span key={r.key} className="cursor-not-allowed rounded-lg px-3 py-1.5 text-muted/50" title="Only the manager login can preview other teams">{r.label}</span>
            );
          })}
        </div>
        <form className="flex items-center gap-2 text-xs">
          <input type="hidden" name="as" value={role} />
          <select name="id" defaultValue={c.id} className="input w-auto py-1 text-xs" aria-label="Customer">
            {picks.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button className="btn-secondary btn-sm">Show</button>
        </form>
      </div>

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {DATA_GROUPS.map((g) => {
          const a = accessTo(role, g.key);
          const data = a === "hidden" ? null : build[g.key]();
          return (
            <Card key={g.key} title={g.title} subtitle={`Source: ${g.systemOfRecord} · ${freshness(data?.at ?? null, g.update)}`} actions={<Chip tone={ACCESS_TONE[a]}>{ACCESS_LABEL[a]}</Chip>}>
              {data ? (
                <dl className="divide-y divide-line text-xs">
                  {data.rows.map(([k, v], i) => (
                    <div key={i} className="grid grid-cols-[40%_60%] gap-2 px-5 py-1.5"><dt className="text-muted">{k}</dt><dd className="break-words">{v}</dd></div>
                  ))}
                </dl>
              ) : (
                <p className="px-5 py-4 text-sm text-muted">{MASK} — {g.note?.[role] ?? "not visible to this team"}</p>
              )}
              {data && g.note?.[role] && <p className="border-t border-line px-5 py-2 text-[11px] text-muted">{g.note[role]}</p>}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
