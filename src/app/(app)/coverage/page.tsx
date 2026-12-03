import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { COVERAGE } from "@/lib/coverage";
import { AutomationTag, Card, PageHeader } from "@/components/ui";
import { scenarioAction } from "../../actions";

export default async function Coverage() {
  await requireSession();
  const total = COVERAGE.reduce((s, c) => s + c.items.length, 0);
  return (
    <div>
      <PageHeader
        title="Brief coverage"
        subtitle={`Every requirement and example in the professor's brief, mapped to the automation that handles it and a way to see it live. ${total} items covered.`}
      />
      <div className="space-y-6">
        {COVERAGE.map((s) => (
          <Card key={s.section} title={s.section}>
            <table className="table">
              <thead>
                <tr><th className="w-[38%]">Brief item</th><th>Automations</th><th>Where in the product</th><th className="w-32">Live</th></tr>
              </thead>
              <tbody>
                {s.items.map((it) => (
                  <tr key={it.item}>
                    <td className="text-sm"><span className="mr-1.5 text-emerald-600">✓</span>{it.item}</td>
                    <td><div className="flex flex-wrap gap-1">{it.automations.map((k) => <AutomationTag key={k} k={k} />)}</div></td>
                    <td className="text-xs text-muted">{it.where}</td>
                    <td>
                      {it.scenario ? (
                        <form action={scenarioAction}>
                          <input type="hidden" name="id" value={it.scenario} />
                          <button className="btn-secondary btn-sm">▶ Run</button>
                        </form>
                      ) : it.link ? (
                        <Link href={it.link} className="btn-ghost btn-sm">Open →</Link>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        ))}
      </div>
    </div>
  );
}
