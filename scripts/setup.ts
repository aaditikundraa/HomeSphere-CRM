/* Runs on every deploy: applies migrations, seeds demo data on an empty database. */
// Modules that open the database are loaded only once DATABASE_URL is known to be set.

async function main() {
  if (!process.env.DATABASE_URL) {
    console.warn("[setup] DATABASE_URL not set — skipping database setup.");
    return;
  }
  // Migrations run on the direct connection (DIRECT_URL) when one is set; the app itself uses the pooler.
  process.env.HS_USE_DIRECT_URL = "1";
  if (process.env.DIRECT_URL) console.log("[setup] Using DIRECT_URL for migrations.");
  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  const { db, pool } = await import("../src/db");
  const { resetAndSeed } = await import("../src/lib/seed");
  const { ensurePartB } = await import("../src/lib/partb/seed");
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
  if (process.env.DATABASE_URL) await (await import("../src/db")).pool.end().catch(() => {});
  process.exit(1);
});
