import Link from "next/link";
import { desc, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { getCtx } from "@/lib/core";
import { AutomationTag, Card, Chip, Empty, PageHeader, ReadOnlyBanner, fmtDate, relTime } from "@/components/ui";
import { apptDoneAction, apptMissedAction } from "../../../actions";

export default async function Visits() {
  const session = await requireSession();
  const ctx = await getCtx();
  const appts = await db.select().from(schema.appointments).orderBy(desc(schema.appointments.scheduledAt)).limit(80);
  const cust = appts.length ? await db.select().from(schema.customers).where(inArray(schema.customers.id, appts.map((a) => a.customerId))) : [];
  const cmap = new Map(cust.map((c) => [c.id, c]));
  const canAct = session.team === "service" || session.team === "manager";
  const upcoming = appts.filter((a) => a.status === "scheduled").sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
  const past = appts.filter((a) => a.status !== "scheduled");

  return (
    <div>
      <PageHeader team="service" title="Installation & field visits" subtitle="Reminders and ETAs before every visit; an apology, a priority slot and escalating recovery when a visit is missed." actions={<AutomationTag k="V3" />} />
      <ReadOnlyBanner team="service" userTeam={session.team} />
      <Card title="Upcoming visits" accent="#3F9A96">
        {upcoming.length ? (
          <table className="table">
            <thead><tr><th>When</th><th>Customer</th><th>Type</th><th>Technician</th><th /></tr></thead>
            <tbody>
              {upcoming.map((a) => (
                <tr key={a.id}>
                  <td>{fmtDate(a.scheduledAt, true)}<div className="text-xs text-muted">{relTime(a.scheduledAt, ctx.now)}</div></td>
                  <td><Link href={`/customers/${a.customerId}`} className="font-medium hover:text-brand-teal-dark">{cmap.get(a.customerId)?.name}</Link></td>
                  <td className="capitalize">{a.type.replace("_", " ")} {a.priority && <Chip tone="red">priority</Chip>}</td>
                  <td>{a.technician}</td>
                  <td>
                    {canAct && (
                      <div className="flex gap-2">
                        <form action={apptDoneAction}><input type="hidden" name="appointmentId" value={a.id} /><input type="hidden" name="back" value="/service/visits" /><button className="btn-secondary btn-sm">Completed</button></form>
                        <form action={apptMissedAction}><input type="hidden" name="appointmentId" value={a.id} /><input type="hidden" name="back" value="/service/visits" /><button className="btn-danger btn-sm">Technician missed it</button></form>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>No upcoming visits.</Empty>
        )}
      </Card>
      <Card className="mt-6" title="History">
        <table className="table">
          <thead><tr><th>When</th><th>Customer</th><th>Type</th><th>Technician</th><th>Status</th></tr></thead>
          <tbody>
            {past.map((a) => (
              <tr key={a.id}>
                <td>{fmtDate(a.scheduledAt, true)}</td>
                <td><Link href={`/customers/${a.customerId}`} className="hover:text-brand-teal-dark">{cmap.get(a.customerId)?.name}</Link></td>
                <td className="capitalize">{a.type.replace("_", " ")}</td>
                <td>{a.technician}</td>
                <td><Chip tone={a.status === "missed" ? "red" : "green"}>{a.status}</Chip></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
