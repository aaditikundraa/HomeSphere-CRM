import Link from "next/link";
import { getCtx, stageOf } from "@/lib/core";
import { BEFORE, COMPANY } from "@/lib/story";
import { Card, PageHeader } from "@/components/ui";
import { StoryNav } from "@/components/StoryNav";

export default async function BeforePage() {
  const ctx = await getCtx();
  return (
    <div>
      <PageHeader title="Before: the initial problem statement" subtitle="How HomeSphere worked before the One HomeSphere project — the brief we were given." />
      <StoryNav current="before" />
      {stageOf(ctx) !== "before" && (
        <p className="mb-4 rounded-lg bg-amber-50 px-4 py-2 text-xs text-amber-900">Tip: pick <b>Before</b> in the header to make every hub behave the old way (no scoring, round-robin, first-come-first-served, broad campaigns).</p>
      )}
      <Card title="The company and the question" accent="#d97706">
        <div className="space-y-2 px-5 py-4 text-sm">
          <p>{COMPANY.summary}</p>
          <p className="font-medium">{COMPANY.ask}</p>
        </div>
      </Card>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        {BEFORE.map((g) => (
          <Card key={g.team} title={`${g.team} problems`} accent={g.color}>
            <ul className="divide-y divide-line">
              {g.problems.map((p) => (
                <li key={p.problem} className="px-5 py-3 text-sm">
                  <div className="font-medium">{p.problem}</div>
                  {p.example && <div className="mt-0.5 text-xs text-muted">e.g. {p.example}</div>}
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
      <div className="mt-6 text-sm">
        <Link href="/part-1" className="btn-primary">Next: what Part 1 changed →</Link>
      </div>
    </div>
  );
}
