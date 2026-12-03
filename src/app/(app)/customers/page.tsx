import Link from "next/link";
import { asc, ilike, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { inr } from "@/lib/core";
import { Card, Chip, PageHeader, ScoreBar, SegmentBadge } from "@/components/ui";

export default async function Customers({ searchParams }: { searchParams: Promise<{ q?: string; seg?: string; status?: string }> }) {
  await requireSession();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  let rows = await db
    .select()
    .from(schema.customers)
    .where(q ? or(ilike(schema.customers.name, `%${q}%`), ilike(schema.customers.email, `%${q}%`), ilike(schema.customers.businessName, `%${q}%`), ilike(schema.customers.city, `%${q}%`)) : undefined)
    .orderBy(asc(schema.customers.id));
  if (sp.seg) rows = rows.filter((r) => r.segment === sp.seg);
  if (sp.status) rows = rows.filter((r) => r.status === sp.status);

  return (
    <div>
      <PageHeader title="Customer 360" subtitle="One record per person or business — shared by Marketing, Sales and Service. Enquiries from existing customers are matched to this record, never duplicated." />
      <form className="mb-4 flex flex-wrap gap-2">
        <input name="q" defaultValue={q} className="input max-w-sm" placeholder="Search name, business, email or city…" />
        <select name="seg" defaultValue={sp.seg ?? ""} className="input w-44">
          <option value="">All segments</option>
          <option value="A">A · Basic Security</option>
          <option value="B">B · Connected Home</option>
          <option value="C">C · Premium Home</option>
          <option value="D">D · Small Business</option>
        </select>
        <select name="status" defaultValue={sp.status ?? ""} className="input w-40">
          <option value="">Customers & prospects</option>
          <option value="customer">Customers</option>
          <option value="prospect">Prospects</option>
        </select>
        <button className="btn-primary">Filter</button>
      </form>
      <Card>
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr><th>Name</th><th>Segment</th><th>City</th><th>Status</th><th>Lifetime value</th><th>Care</th><th>Churn risk</th><th>Flags</th></tr>
            </thead>
            <tbody>
              {rows.slice(0, 250).map((c) => (
                <tr key={c.id} className="hover:bg-[#fbfaff]">
                  <td>
                    <Link href={`/customers/${c.id}`} className="font-semibold hover:text-brand-indigo">{c.businessName ?? c.name}</Link>
                    <div className="text-xs text-muted">{c.businessName ? c.name : c.email}</div>
                  </td>
                  <td><SegmentBadge s={c.segment} short /></td>
                  <td className="text-sm">{c.city}</td>
                  <td><Chip tone={c.status === "customer" ? "teal" : "violet"}>{c.status}</Chip></td>
                  <td className="tabular-nums">{inr(c.lifetimeValue)}</td>
                  <td className="text-xs">{c.careStatus}</td>
                  <td>{c.status === "customer" ? <ScoreBar value={c.churnScore} color={c.churnScore >= 50 ? "#dc2626" : c.churnScore >= 30 ? "#d97706" : "#3F9A96"} /> : "—"}</td>
                  <td>{c.serviceHold && <Chip tone="red">hold</Chip>} {!c.consentMarketing && <Chip tone="slate">no consent</Chip>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="border-t border-line px-5 py-2.5 text-xs text-muted">{rows.length} records</div>
      </Card>
    </div>
  );
}
