import Link from "next/link";
import { PART1 } from "@/lib/story";
import { AutomationTag, Card, PageHeader } from "@/components/ui";
import { StoryNav } from "@/components/StoryNav";

export default function Part1Page() {
  return (
    <div>
      <PageHeader title="Part 1: what One HomeSphere changed" subtitle="Fifteen automations — five per team — each answering one problem from the brief. Each team runs its own rules." />
      <StoryNav current="part1" />
      <div className="space-y-6">
        {PART1.map((g) => (
          <Card key={g.team} title={g.team} accent={g.color}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted"><th className="px-5 py-2">Automation</th><th>Problem (before)</th><th className="pr-5">What changed</th></tr>
              </thead>
              <tbody>
                {g.changes.map((c) => (
                  <tr key={c.code} className="border-t border-line align-top">
                    <td className="px-5 py-2.5"><Link href={`/automations/${c.code}`}><AutomationTag k={c.code} /></Link></td>
                    <td className="py-2.5 pr-4 text-muted">{c.problem}</td>
                    <td className="py-2.5 pr-5">{c.change}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        ))}
      </div>
      <div className="mt-6 flex flex-wrap gap-2 text-sm">
        <Link href="/automations" className="btn-secondary">Open the Automation studio</Link>
        <Link href="/demo" className="btn-secondary">Run Part 1 scenarios</Link>
        <Link href="/part-b" className="btn-primary">Next: what Part 2 changed →</Link>
      </div>
    </div>
  );
}
