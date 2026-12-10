import { NextResponse } from "next/server";
import { timingOn, totalQueries } from "@/lib/timing";

export const dynamic = "force-dynamic";

// Dev-only: total query count, so a measuring script can diff it around each request.
export function GET() {
  if (!timingOn()) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ queries: totalQueries() });
}
