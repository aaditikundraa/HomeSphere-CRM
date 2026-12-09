/** Part 2 success metrics, computed live from the CRM's own records. */
import { pool } from "@/db";
import { HEALTH_GATE_MIN } from "@/lib/engine/shared/health";

export const BLOCK_RULES = [
  { key: "consent", label: "No consent", match: /^(No consent|Customer withdrew)/ },
  { key: "hold", label: "Service hold", match: /^Service hold/ },
  { key: "owner", label: "Single owner", match: /^Single owner/ },
  { key: "cap", label: "Weekly cap (2 promotional)", match: /^Weekly cap/ },
  { key: "duplicate", label: "48-hour duplicate", match: /^Duplicate/ },
] as const;

export type PartBMetrics = {
  records: number;
  active: number;
  merged: number;
  duplicatesBefore: number;
  duplicatesAfter: number;
  dupRateBefore: number;
  dupRateAfter: number;
  blocked: { key: string; label: string; n: number }[];
  blockedTotal: number;
  holdResponse: { n: number; avgMin: number | null; withinSla: number };
  gate: { pass: number; total: number; rate: number };
};

export async function partBMetrics(): Promise<PartBMetrics> {
  const q = async <T,>(sql: string) => (await pool.query(sql)).rows as T[];
  // A record is a duplicate when another record shares its mobile or email (blank values ignored).
  const dupSql = (where: string) => `
    select count(*)::int as n from customers c where ${where} and exists (
      select 1 from customers o where o.id <> c.id and ${where.replace(/\bc\./g, "o.")}
        and ((c.phone <> '' and o.phone = c.phone) or (c.email <> '' and lower(o.email) = lower(c.email))))`;
  const [[tot], [dupActive], [dupAllActive], blockedRows, [hold], [gate]] = await Promise.all([
    q<{ records: number; active: number; merged: number }>(`select count(*)::int as records, count(*) filter (where merged_into_id is null)::int as active, count(*) filter (where merged_into_id is not null)::int as merged from customers`),
    q<{ n: number }>(dupSql("c.merged_into_id is null")),
    q<{ n: number }>(dupSql("true")),
    q<{ note: string | null }>(`select status_note as note from communications where status = 'blocked'`),
    q<{ n: number; avg: number | null; within: number }>(`select count(*)::int as n, avg(extract(epoch from (first_response_at - created_at)) / 60)::float as avg,
        count(*) filter (where first_response_at - created_at <= interval '15 minutes')::int as within
        from tickets where first_response_at is not null and (status = 'escalated' or priority = 'P1' or escalation_level > 0)`),
    q<{ pass: number; total: number }>(`select count(*) filter (where not c.service_hold and coalesce(c.last_csat, 0) >= 4 and coalesce(c.health, 0) >= ${HEALTH_GATE_MIN}
        and not coalesce(c.health_stale, false) and not exists (select 1 from tickets t where t.customer_id = c.id and t.status in ('open','in_progress','escalated')))::int as pass,
        count(*)::int as total from customers c where c.status = 'customer' and c.merged_into_id is null`),
  ]);
  // "Before merge": every absorbed record was a duplicate, plus those still duplicated today.
  const duplicatesBefore = Math.max(dupAllActive.n, tot.merged + dupActive.n);
  const blocked: { key: string; label: string; n: number }[] = BLOCK_RULES.map((r) => ({ key: r.key, label: r.label, n: blockedRows.filter((b) => r.match.test(b.note ?? "")).length }));
  const other = blockedRows.length - blocked.reduce((n, b) => n + b.n, 0);
  if (other > 0) blocked.push({ key: "other", label: "Other (Part 1 suppression)", n: other });
  return {
    records: tot.records,
    active: tot.active,
    merged: tot.merged,
    duplicatesBefore,
    duplicatesAfter: dupActive.n,
    dupRateBefore: tot.records ? duplicatesBefore / tot.records : 0,
    dupRateAfter: tot.active ? dupActive.n / tot.active : 0,
    blocked,
    blockedTotal: blockedRows.length,
    holdResponse: { n: hold.n, avgMin: hold.avg == null ? null : Math.round(hold.avg * 10) / 10, withinSla: hold.within },
    gate: { pass: gate.pass, total: gate.total, rate: gate.total ? gate.pass / gate.total : 0 },
  };
}
