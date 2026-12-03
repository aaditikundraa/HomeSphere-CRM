import { NextResponse } from "next/server";
import { desc, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { getSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const s = await getSession();
  if (!s) return NextResponse.json([], { status: 401 });
  const teams = s.team === "manager" ? ["all", "manager", "marketing", "sales", "service"] : ["all", s.team];
  const rows = await db.select().from(schema.notifications).where(inArray(schema.notifications.team, teams)).orderBy(desc(schema.notifications.id)).limit(30);
  return NextResponse.json(rows);
}
