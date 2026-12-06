import { NextResponse } from "next/server";
import { pool } from "@/db";
import { emailConfigured } from "@/lib/email";
import { aiEnabled } from "@/lib/ai";

export const dynamic = "force-dynamic";

/** Open /api/health before class to wake the database and check integrations. */
export async function GET() {
  try {
    const { rows } = await pool.query("select (select count(*) from customers)::int as customers, (select count(*) from users)::int as users");
    return NextResponse.json({ ok: true, database: "connected", ...rows[0], email: (await emailConfigured()) ? "SMTP configured" : "in-app outbox only", ai: aiEnabled() ? "Anthropic API" : "rule-based fallback" });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
