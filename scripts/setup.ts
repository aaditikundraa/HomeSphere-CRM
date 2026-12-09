/* Runs on every deploy: applies migrations, seeds demo data on an empty database. */
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "../src/db";
import { resetAndSeed } from "../src/lib/seed";
import { ensurePartB } from "../src/lib/partb/seed";

async function main() {
  if (!process.env.DATABASE_URL) {
    console.warn("[setup] DATABASE_URL not set — skipping database setup.");
    return;
  }
  console.log("[setup] Applying migrations…");
  await migrate(db, { migrationsFolder: "./drizzle" });
  const { rows } = await pool.query("select count(*)::int as n from users");
  const force = process.argv.includes("--reset");
  if (rows[0].n === 0 || force) {
    console.log("[setup] Seeding demo data…");
    await resetAndSeed({ includeUsers: true });
  } else {
    console.log(`[setup] Database already has ${rows[0].n} users — keeping data.`);
  }
  console.log("[setup] Ensuring Part B data (idempotent)…");
  await ensurePartB();
  await pool.end();
  console.log("[setup] Done.");
}

main().catch(async (e) => {
  console.error(e);
  await pool.end().catch(() => {});
  process.exit(1);
});
