import Link from "next/link";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { DAY, inr } from "@/lib/core";
import { OPEN_STAGES, PRODUCT_LABELS, STAGE_LABEL, type Stage } from "@/lib/engine/scoring";
import { Card, Chip, SegmentBadge, fmtDate } from "./ui";
import { getSession } from "@/lib/auth";
import { MASK, canSeeServiceHistory, canSeeSpend, holdText, roleOf } from "@/lib/engine/shared/access";

/** The "complete relationship" view the brief says agents are missing. */
const ORD = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

export async function Customer360Panel({ customerId, now, ticketId }: { customerId: number; now: Date; ticketId?: number }) {
  const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, customerId));
  if (!c) return null;
  const role = roleOf((await getSession())?.team ?? "marketing");
  const spend = canSeeSpend(role);
  const svc = canSeeServiceHistory(role);
  const since30 = new Date(now.getTime() - 30 * DAY);
  const [allComplaints, deals, owner] = await Promise.all([
    db.select().from(schema.tickets).where(and(eq(schema.tickets.customerId, c.id), eq(schema.tickets.isComplaint, true))).orderBy(asc(schema.tickets.createdAt), asc(schema.tickets.id)),
    db.select().from(schema.deals).where(and(eq(schema.deals.customerId, c.id), inArray(schema.deals.stage, [...OPEN_STAGES]))),
    c.accountOwnerId ? db.select().from(schema.reps).where(eq(schema.reps.id, c.accountOwnerId)) : Promise.resolve([]),
  ]);
  const complaints = allComplaints.filter((t) => t.createdAt >= since30);
  const ordinal = ticketId ? allComplaints.findIndex((t) => t.id === ticketId) + 1 : 0;
  const renewalDays = c.careRenewalDate ? Math.ceil((c.careRenewalDate.getTime() - now.getTime()) / DAY) : null;
  const Row = ({ k, v, warn }: { k: string; v: React.ReactNode; warn?: boolean }) => (
    <div className="flex items-start justify-between gap-3 py-1.5 text-sm">
      <span className="text-muted">{k}</span>
      <span className={`text-right font-medium ${warn ? "text-red-700" : ""}`}>{v}</span>
    </div>
  );
  return (
    <Card title="Customer 360" subtitle="Everything the agent needs, on one screen" accent="#35619A">
      <div className="px-5 py-3">
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <Link href={`/customers/${c.id}`} className="font-semibold hover:text-brand-indigo">{c.businessName ?? c.name}</Link>
          <SegmentBadge s={c.segment} />
          {c.serviceHold && <Chip tone="red">service hold</Chip>}
          {c.hsId && <Chip tone="slate">{c.hsId}</Chip>}
        </div>
        {role !== "service" && role !== "manager" && <div className="mb-1 rounded bg-canvas px-2 py-1 text-[11px] text-muted">Viewing as {role}: {role === "marketing" ? "spend, service history and case notes are masked" : "case notes are masked"}.</div>}
        <Row k="Lifetime spend" v={spend ? inr(c.lifetimeValue) : MASK} />
        {c.serviceHold && <Row k="Hold" v={holdText(role, true, c.serviceHoldReason)} warn />}
        <Row k="Referrals made" v={c.referralsCount} />
        <Row k="Complaints (lifetime · 30 days)" v={svc ? `${allComplaints.length} · ${complaints.length}` : MASK} warn={svc && (complaints.length >= 2 || allComplaints.length >= 3)} />
        {ordinal >= 2 && (
          <div className="my-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-sm font-semibold text-red-800">
            This is the customer&apos;s {ORD(ordinal)} complaint
          </div>
        )}
        <Row k="Entitlement" v={!spend ? MASK : c.entitlement === "amc" ? `Business AMC · 4 h SLA${c.entitlementEndsAt ? ` · until ${fmtDate(c.entitlementEndsAt)}` : ""}` : c.entitlement === "care" ? "HomeSphere Care · priority support" : "None"} />
        <Row k="HomeSphere Care" v={!spend ? MASK : c.careStatus === "active" ? `Active · renews ${renewalDays != null && renewalDays >= 0 ? `in ${renewalDays} days` : fmtDate(c.careRenewalDate)}` : c.careStatus} warn={renewalDays != null && renewalDays >= 0 && renewalDays <= 15} />
        <Row k="Products" v={c.products.map((p) => PRODUCT_LABELS[p] ?? p).join(", ") || "—"} />
        <Row k="Last CSAT" v={!svc ? MASK : c.lastCsat != null ? `${c.lastCsat}/5` : "—"} warn={c.lastCsat != null && c.lastCsat <= 3} />
        <Row k="Churn risk" v={svc ? `${c.churnScore}/100` : MASK} warn={svc && c.churnScore >= 50} />
        <Row k="Health" v={!svc ? MASK : c.health != null ? `${c.health}/100${c.healthStale ? " (stale)" : ""}` : "—"} warn={svc && c.health != null && c.health < 60} />
        <Row k="Owner" v={c.ownerTeam ? `${c.ownerTeam}${c.ownerUser ? ` · ${c.ownerUser}` : ""}` : "—"} />
        <Row k="Account owner" v={owner[0]?.name ?? "—"} />
        <div className="mt-2 rounded-lg bg-canvas p-2.5 text-xs">
          <div className="font-semibold text-ink">Sales activity</div>
          {deals.length ? (
            deals.map((d) => (
              <div key={d.id} className="mt-1">
                <Link href={`/sales/deals/${d.id}`} className="hover:text-brand-indigo">{d.title}</Link> · {STAGE_LABEL[d.stage as Stage]} · {spend ? inr(d.value) : MASK}
                {c.serviceHold && <span className="font-semibold text-amber-700"> — paused</span>}
              </div>
            ))
          ) : (
            <div className="mt-1 text-muted">No open sales opportunities.</div>
          )}
        </div>
      </div>
    </Card>
  );
}
