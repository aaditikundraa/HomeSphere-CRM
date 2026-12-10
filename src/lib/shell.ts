/* Data the app shell (header + sidebar) needs on every page, fetched in one query and cached for 15 s.
   Actions that change it call revalidateTag(SHELL_TAG), so a change shows at once on the next page. */
import { unstable_cache } from "next/cache";
import { pool } from "@/db";
import { DAY, type Ctx, type Mode } from "@/lib/core";

export const SHELL_TAG = "shell";

const load = unstable_cache(
  async (teams: string[]) => {
    const { rows } = await pool.query(
      `select (select count(*)::int from approvals where status = 'pending' and team = any($1::text[])) as approvals,
              (select coalesce(json_object_agg(key, value), '{}'::json) from settings where key in ('mode', 'clock_offset_days', 'part_b')) as settings`,
      [teams],
    );
    return { approvals: Number(rows[0].approvals) || 0, settings: rows[0].settings as Record<string, string> };
  },
  ["app-shell"],
  { revalidate: 15, tags: [SHELL_TAG] },
);

export async function shellData(teams: string[]): Promise<{ approvals: number; ctx: Ctx }> {
  const { approvals, settings } = await load(teams);
  const offsetDays = Number(settings.clock_offset_days ?? 0) || 0;
  const mode: Mode = settings.mode === "legacy" ? "legacy" : "onesphere";
  // "now" is worked out per request: only the stored offset is cached.
  return { approvals, ctx: { now: new Date(Date.now() + offsetDays * DAY), mode, offsetDays, partB: mode === "onesphere" && settings.part_b !== "off" } };
}
