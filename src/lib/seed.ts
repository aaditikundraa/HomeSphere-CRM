import { db, schema, pool } from "@/db";
import { eq, sql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { CATALOG } from "./engine/catalog";
import {
  CITIES,
  DAY,
  PRODUCT_LABELS,
  allocateRep,
  churnScore,
  estimateDealValue,
  isStalled,
  nextBestAction,
  pickAgent,
  recommendBundle,
  scoreLead,
  ticketPriority,
  winProbability,
  type Stage,
} from "./engine/scoring";

export const DEMO_PASSWORD = "HomeSphere@2026";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ["Aarav", "Vihaan", "Aditya", "Rohan", "Kabir", "Ishaan", "Arnav", "Siddharth", "Manish", "Gaurav", "Nitin", "Varun", "Ankit", "Sameer", "Rajiv", "Ananya", "Diya", "Saanvi", "Kavya", "Riya", "Shreya", "Nisha", "Tanvi", "Pallavi", "Swati", "Megha", "Ritu", "Sunita", "Lakshmi", "Farah", "Zoya", "Harpreet", "Gurpreet", "Tarun", "Yash", "Prakash", "Suresh", "Deepa", "Asha", "Bhavna"];
const LAST = ["Sharma", "Verma", "Gupta", "Singh", "Iyer", "Reddy", "Nair", "Menon", "Patel", "Shah", "Mehta", "Joshi", "Kulkarni", "Deshpande", "Rao", "Pillai", "Banerjee", "Chatterjee", "Khan", "Sheikh", "Bose", "Das", "Chopra", "Malhotra", "Kapoor", "Agarwal", "Bansal", "Jain", "Saxena", "Mishra"];
const BUSINESS = ["Sunrise Dental Clinic", "Green Leaf Café", "Metro Pharmacy", "Urban Threads Boutique", "Spice Garden Restaurant", "Precision Diagnostics Lab", "QuickMart Superstore", "BrightPath Coaching Centre", "Royal Bakers", "Lotus Eye Hospital", "TechNest Co-working", "FreshBasket Warehouse"];

const REPS: { name: string; role: "inside" | "field" | "enterprise" | "consultant"; city: string; expertise: string[]; conv: number; cap: number; max: number; industries?: string[] }[] = [
  { name: "Priya Sharma", role: "inside", city: "Delhi NCR", expertise: ["camera", "doorbell"], conv: 0.22, cap: 100, max: 30000 },
  { name: "Isha", role: "field", city: "Delhi NCR", expertise: ["smart_lock", "whole_home", "hub"], conv: 0.31, cap: 60, max: 250000 },
  { name: "Rahul Verma", role: "field", city: "Delhi NCR", expertise: ["camera", "lighting"], conv: 0.24, cap: 60, max: 150000 },
  { name: "Vikram Malhotra", role: "enterprise", city: "Delhi NCR", expertise: ["business_security"], conv: 0.35, cap: 40, max: 600000 , industries: ["office", "retail", "residential"] },
  { name: "Arjun Nair", role: "consultant", city: "Delhi NCR", expertise: ["whole_home", "business_security"], conv: 0, cap: 30, max: 0 },
  { name: "Neha Kulkarni", role: "inside", city: "Mumbai", expertise: ["camera", "doorbell"], conv: 0.2, cap: 100, max: 30000 },
  { name: "Karan Mehta", role: "field", city: "Mumbai", expertise: ["smart_lock", "camera"], conv: 0.27, cap: 60, max: 200000 },
  { name: "Sanjay Iyer", role: "enterprise", city: "Mumbai", expertise: ["business_security"], conv: 0.33, cap: 40, max: 600000 , industries: ["retail", "warehouse", "clinic"] },
  { name: "Rohan Desai", role: "consultant", city: "Mumbai", expertise: ["whole_home"], conv: 0, cap: 30, max: 0 },
  { name: "Ananya Rao", role: "inside", city: "Bengaluru", expertise: ["camera", "doorbell"], conv: 0.23, cap: 100, max: 30000 },
  { name: "Kiran Reddy", role: "field", city: "Bengaluru", expertise: ["whole_home", "hub", "lighting"], conv: 0.29, cap: 60, max: 300000 },
  { name: "Deepak Hegde", role: "enterprise", city: "Bengaluru", expertise: ["business_security"], conv: 0.38, cap: 40, max: 600000 , industries: ["restaurant", "retail", "office"] },
  { name: "Rekha Shetty", role: "enterprise", city: "Bengaluru", expertise: ["business_security"], conv: 0.36, cap: 40, max: 600000, industries: ["office", "warehouse"] },
  { name: "Lakshmi Pillai", role: "consultant", city: "Bengaluru", expertise: ["whole_home", "business_security"], conv: 0, cap: 30, max: 0 },
  { name: "Sneha Patil", role: "inside", city: "Pune", expertise: ["camera"], conv: 0.21, cap: 100, max: 30000 },
  { name: "Aditya Joshi", role: "field", city: "Pune", expertise: ["smart_lock", "energy"], conv: 0.26, cap: 60, max: 200000 },
  { name: "Nikhil Deshmukh", role: "enterprise", city: "Pune", expertise: ["business_security"], conv: 0.3, cap: 40, max: 500000 , industries: ["office", "warehouse", "residential"] },
  { name: "Omkar Kulkarni", role: "consultant", city: "Pune", expertise: ["whole_home"], conv: 0, cap: 30, max: 0 },
  { name: "Divya Reddy", role: "inside", city: "Hyderabad", expertise: ["camera", "doorbell"], conv: 0.22, cap: 100, max: 30000 },
  { name: "Sai Krishna", role: "field", city: "Hyderabad", expertise: ["camera", "smart_lock"], conv: 0.25, cap: 60, max: 200000 },
  { name: "Harsha Vardhan", role: "enterprise", city: "Hyderabad", expertise: ["business_security"], conv: 0.32, cap: 40, max: 500000 , industries: ["clinic", "office"] },
  { name: "Fatima Begum", role: "consultant", city: "Hyderabad", expertise: ["whole_home"], conv: 0, cap: 30, max: 0 },
  { name: "Priyanka Iyer", role: "inside", city: "Chennai", expertise: ["camera"], conv: 0.21, cap: 100, max: 30000 },
  { name: "Karthik Subramanian", role: "field", city: "Chennai", expertise: ["whole_home", "lighting"], conv: 0.27, cap: 60, max: 250000 },
  { name: "Lakshmi Narayanan", role: "enterprise", city: "Chennai", expertise: ["business_security"], conv: 0.34, cap: 40, max: 500000 , industries: ["clinic", "restaurant"] },
  { name: "Vignesh Kumar", role: "consultant", city: "Chennai", expertise: ["whole_home"], conv: 0, cap: 30, max: 0 },
];

export const SEED_USERS = [
  { name: "Professor (Demo)", email: "professor@homesphere.demo", team: "manager" as const },
  { name: "Ashna", email: "ashna@homesphere.demo", team: "marketing" as const },
  { name: "Isha", email: "isha@homesphere.demo", team: "sales" as const },
  { name: "Aditi", email: "aditi@homesphere.demo", team: "service" as const },
];

const DEVICE_NAMES: Record<string, { type: string; locs: string[] }> = {
  camera: { type: "Security camera", locs: ["Main gate", "Living room", "Backyard", "Parking", "Terrace"] },
  doorbell: { type: "Video doorbell", locs: ["Front door"] },
  smart_lock: { type: "Smart lock", locs: ["Main entrance"] },
  sensor: { type: "Motion sensor", locs: ["Hallway", "Balcony"] },
  lighting: { type: "Smart lighting", locs: ["Living room"] },
  energy: { type: "Energy monitor", locs: ["Distribution board"] },
  hub: { type: "Home automation hub", locs: ["Study"] },
};

const TABLES = [
  "settings", "reps", "customers", "leads", "web_events", "deals", "tickets", "devices", "appointments",
  "communications", "activities", "automations", "automation_runs", "approvals", "notifications", "campaigns",
  "chat_messages", "once_flags", "service_agents", "stakeholders",
  // Part B
  "identities", "consents", "merge_reviews", "merge_log", "handoffs", "health_scores", "priority_log", "source_events", "score_overrides", "partb_steps",
];

export const SERVICE_AGENTS: { name: string; skills: string[]; city: string; capacity: number; level: "agent" | "lead" | "manager" }[] = [
  { name: "Aditi Rao", skills: ["complaints", "billing", "app"], city: "Delhi NCR", capacity: 8, level: "agent" },
  { name: "Mohit Sinha", skills: ["network", "app"], city: "Delhi NCR", capacity: 10, level: "agent" },
  { name: "Ritika Menon", skills: ["locks", "network", "business"], city: "Bengaluru", capacity: 8, level: "agent" },
  { name: "Joseph D'Souza", skills: ["network", "installation", "business"], city: "Mumbai", capacity: 10, level: "agent" },
  { name: "Shalini Gupta", skills: ["billing", "app"], city: "Pune", capacity: 12, level: "agent" },
  { name: "Venkat Raman", skills: ["installation", "locks"], city: "Hyderabad", capacity: 8, level: "agent" },
  { name: "Ayesha Khan", skills: ["complaints", "network"], city: "Chennai", capacity: 8, level: "agent" },
  { name: "Prakash Nair", skills: ["network", "locks", "installation"], city: "Bengaluru", capacity: 10, level: "agent" },
  { name: "Gurleen Kaur", skills: ["complaints", "business", "billing", "network", "locks", "installation", "app"], city: "Delhi NCR", capacity: 6, level: "lead" },
  { name: "Rajesh Bhatia", skills: ["complaints", "business"], city: "Delhi NCR", capacity: 4, level: "manager" },
];

export async function resetAndSeed(opts: { includeUsers: boolean }) {
  const tables = opts.includeUsers ? [...TABLES, "users"] : TABLES;
  // Email settings entered in the app are kept, so a reset never loses the SMTP login.
  const kept = await pool.query<{ key: string; value: string }>(`select key, value from settings where key like 'email\\_%'`).catch(() => ({ rows: [] as { key: string; value: string }[] }));
  await pool.query(`TRUNCATE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`);
  await seed(opts.includeUsers);
  if (kept.rows.length) await db.insert(schema.settings).values(kept.rows).onConflictDoNothing();
  const { ensurePartB } = await import("./partb/seed");
  await ensurePartB();
}

async function seed(includeUsers: boolean) {
  const r = rng(20261203);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)];
  const between = (a: number, b: number) => Math.round(a + r() * (b - a));
  const now = new Date();
  const ago = (days: number, hours = 0) => new Date(now.getTime() - days * DAY - hours * 3600_000);
  const ahead = (days: number) => new Date(now.getTime() + days * DAY);

  await db.insert(schema.settings).values([
    { key: "mode", value: "onesphere" },
    { key: "clock_offset_days", value: "0" },
    { key: "seeded_at", value: now.toISOString() },
  ]);
  await db.insert(schema.automations).values(CATALOG.map((a) => ({ key: a.key, enabled: true })));

  const repRows = await db
    .insert(schema.reps)
    .values(REPS.map((x) => ({ name: x.name, role: x.role, city: x.city, expertise: x.expertise, conversionRate: x.conv, capacity: x.cap, maxDealValue: x.max, industries: x.industries ?? (x.role === "enterprise" ? [] : ["residential"]) })))
    .returning();
  const isha = repRows.find((x) => x.name === "Isha")!;

  if (includeUsers) {
    const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
    await db.insert(schema.users).values(
      SEED_USERS.map((u) => ({ name: u.name, email: u.email, team: u.team, passwordHash: hash, repId: u.team === "sales" ? isha.id : null })),
    );
  } else {
    // keep registered users; re-create a rep for each registered sales user
    await db.update(schema.users).set({ repId: isha.id }).where(eq(schema.users.email, "isha@homesphere.demo"));
    const others = await db.select().from(schema.users).where(sql`${schema.users.team} = 'sales' and ${schema.users.email} <> 'isha@homesphere.demo'`);
    for (const u of others) {
      const [rep] = await db.insert(schema.reps).values({ name: u.name, role: "field", city: "Delhi NCR", expertise: ["camera", "smart_lock"], conversionRate: 0.25, capacity: 60, maxDealValue: 200000, industries: ["residential"] }).returning();
      await db.update(schema.users).set({ repId: rep.id }).where(eq(schema.users.id, u.id));
    }
  }
  const agentRows = await db.insert(schema.serviceAgents).values(SERVICE_AGENTS).returning();
  const allReps = await db.select().from(schema.reps);
  const sellers = allReps.filter((x) => x.role !== "consultant");
  const repByName = (n: string) => allReps.find((x) => x.name === n)!;

  /* ── Named demo customers (one per brief scenario) ── */
  type C = typeof schema.customers.$inferInsert;
  const named: (C & { devices?: [string, string, string?][] })[] = [
    { name: "Sumidha Kapoor", email: "sumidha.kapoor@example.com", phone: "+919810000001", city: "Delhi NCR", segment: "C", propertyType: "Independent villa", status: "customer", lifetimeValue: 250000, products: ["camera", "doorbell", "sensor", "lighting"], referralsCount: 3, careStatus: "active", entitlement: "care", careRenewalDate: ahead(10), warrantyEndDate: ahead(120), lastCsat: 4, appUsageChange: 5, deviceUsageChange: 0, accountOwnerId: isha.id, appActivatedAt: ago(397), lastPreventiveVisitAt: ago(200), createdAt: ago(400) },
    { name: "Meera Iyer", email: "meera.iyer@example.com", phone: "+919845000002", city: "Bengaluru", segment: "C", propertyType: "Villa", status: "customer", lifetimeValue: 240000, products: ["camera", "smart_lock", "sensor", "hub", "lighting"], referralsCount: 3, careStatus: "active", entitlement: "care", careRenewalDate: ahead(140), warrantyEndDate: ahead(200), lastCsat: 5, appUsageChange: 10, accountOwnerId: repByName("Kiran Reddy").id, appActivatedAt: ago(296), lastPreventiveVisitAt: ago(150), createdAt: ago(300) },
    { name: "Farhan Qureshi", businessName: "The Spice Route Restaurant", email: "farhan@spiceroute.example.com", phone: "+919845000003", city: "Bengaluru", segment: "D", propertyType: "Restaurant", status: "customer", lifetimeValue: 185000, products: ["camera", "sensor", "smart_lock"], careStatus: "active", entitlement: "amc", entitlementEndsAt: ahead(115), careRenewalDate: ahead(90), warrantyEndDate: ahead(180), lastCsat: 4, accountOwnerId: repByName("Deepak Hegde").id, appActivatedAt: ago(246), lastPreventiveVisitAt: ago(85), createdAt: ago(250) },
    { name: "Amit Shah", email: "amit.shah@example.com", phone: "+919822000004", city: "Pune", segment: "A", propertyType: "Apartment", status: "customer", lifetimeValue: 9500, products: ["camera"], careStatus: "none", warrantyEndDate: ahead(200), lastCsat: 4, accountOwnerId: repByName("Sneha Patil").id, appActivatedAt: ago(158), createdAt: ago(160) },
    { name: "Pooja Nair", email: "pooja.nair@example.com", phone: "+919849000005", city: "Hyderabad", segment: "B", propertyType: "Apartment", status: "customer", lifetimeValue: 48000, products: ["camera", "doorbell", "smart_lock"], careStatus: "active", entitlement: "care", careRenewalDate: ahead(340), warrantyEndDate: ahead(350), lastCsat: 2, accountOwnerId: repByName("Sai Krishna").id, lastPreventiveVisitAt: ago(5), createdAt: ago(25) },
    { name: "Vivek Bansal", email: "vivek.bansal@example.com", phone: "+919811000006", city: "Delhi NCR", segment: "B", propertyType: "Apartment", status: "customer", lifetimeValue: 52000, products: ["camera", "doorbell", "lighting"], careStatus: "expired", careRenewalDate: ago(20), warrantyEndDate: ago(30), lastCsat: 3, appUsageChange: -65, deviceUsageChange: -50, offerNonResponses: 3, accountOwnerId: repByName("Rahul Verma").id, appActivatedAt: ago(415), createdAt: ago(420) },
    { name: "Neha Joshi", email: "neha.joshi@example.com", phone: "+919822000007", city: "Pune", segment: "B", propertyType: "Apartment", status: "customer", lifetimeValue: 41000, products: ["camera", "smart_lock", "sensor"], careStatus: "active", entitlement: "care", careRenewalDate: ahead(200), warrantyEndDate: ahead(220), lastCsat: 5, appUsageChange: 15, accountOwnerId: repByName("Aditya Joshi").id, appActivatedAt: ago(148), lastPreventiveVisitAt: ago(140), createdAt: ago(150) },
    { name: "Dr. Kavita Rao", businessName: "Rao Dental Clinic", email: "kavita@raodental.example.com", phone: "+919884000008", city: "Chennai", segment: "D", propertyType: "Clinic", status: "customer", lifetimeValue: 120000, products: ["camera", "sensor", "smart_lock"], careStatus: "none", warrantyEndDate: ahead(20), lastCsat: 5, accountOwnerId: repByName("Lakshmi Narayanan").id, appActivatedAt: ago(340), createdAt: ago(345) },
    { name: "Arjun Mehta", email: "arjun.mehta@example.com", phone: "+919820000009", city: "Mumbai", segment: "B", propertyType: "Apartment", status: "customer", lifetimeValue: 22000, products: ["camera", "doorbell"], careStatus: "active", entitlement: "care", careRenewalDate: ahead(180), warrantyEndDate: ahead(240), lastCsat: 5, appUsageChange: 20, accountOwnerId: repByName("Karan Mehta").id, appActivatedAt: ago(117), lastPreventiveVisitAt: ago(110), createdAt: ago(120) },
    { name: "Rakesh Agarwal", email: "rakesh.agarwal@example.com", phone: "+919811000010", city: "Delhi NCR", segment: "A", propertyType: "Apartment", status: "customer", lifetimeValue: 13500, products: ["camera", "doorbell"], careStatus: "none", warrantyEndDate: ahead(150), lastCsat: 4, accountOwnerId: repByName("Priya Sharma").id, appActivatedAt: ago(205), createdAt: ago(210) },
  ];
  const namedDevices: Record<string, [string, string][]> = {
    "Sumidha Kapoor": [["Security camera", "Main gate"], ["Security camera", "Garden"], ["Security camera", "Garage"], ["Video doorbell", "Front door"], ["Motion sensor", "Hallway"], ["Smart lighting", "Living room"]],
    "Meera Iyer": [["Smart lock", "Main entrance"], ["Security camera", "Main gate"], ["Security camera", "Backyard"], ["Motion sensor", "Balcony"], ["Home automation hub", "Study"]],
    "Farhan Qureshi": [["Security camera", "Entrance"], ["Security camera", "Dining hall"], ["Security camera", "Kitchen"], ["Security camera", "Cash counter"], ["Security camera", "Store room"], ["Security camera", "Parking"], ["Motion sensor", "Back door"], ["Smart lock", "Store room"]],
    "Amit Shah": [["Security camera", "Living room"]],
    "Pooja Nair": [],
    "Vivek Bansal": [["Security camera", "Living room"], ["Video doorbell", "Front door"], ["Smart lighting", "Bedroom"]],
    "Neha Joshi": [["Security camera", "Living room"], ["Smart lock", "Main door"], ["Motion sensor", "Hallway"]],
    "Dr. Kavita Rao": [["Security camera", "Reception"], ["Security camera", "Pharmacy"], ["Smart lock", "Main door"], ["Motion sensor", "Records room"]],
    "Arjun Mehta": [["Security camera", "Living room"], ["Video doorbell", "Front door"]],
    "Rakesh Agarwal": [["Security camera", "Living room"], ["Video doorbell", "Front door"]],
  };
  const namedRows = await db.insert(schema.customers).values(named).returning();
  const byName = (n: string) => namedRows.find((x) => x.name === n)!;
  await db.insert(schema.devices).values(namedRows.flatMap((c) => (namedDevices[c.name] ?? []).map(([type, location]) => ({ customerId: c.id, type, location, status: "online" as const, lastSeenAt: now }))));
  // Vivek removed a device
  await db.insert(schema.devices).values({ customerId: byName("Vivek Bansal").id, type: "Security camera", location: "Balcony", status: "removed", lastSeenAt: ago(12) });

  /* ── Generated customers ── */
  const gen: C[] = [];
  for (let i = 0; i < 120; i++) {
    const x = r();
    const segment = (x < 0.4 ? "A" : x < 0.75 ? "B" : x < 0.9 ? "C" : "D") as "A" | "B" | "C" | "D";
    const city = pick(CITIES);
    const first = pick(FIRST);
    const last = pick(LAST);
    const products =
      segment === "A" ? (r() < 0.6 ? ["camera"] : ["camera", "doorbell"])
      : segment === "B" ? ["camera", "doorbell", ...(r() < 0.5 ? ["smart_lock"] : []), ...(r() < 0.5 ? ["lighting"] : []), ...(r() < 0.3 ? ["sensor"] : [])]
      : segment === "C" ? ["camera", "doorbell", "smart_lock", "sensor", "lighting", ...(r() < 0.7 ? ["hub"] : []), ...(r() < 0.4 ? ["energy"] : [])]
      : ["camera", "sensor", ...(r() < 0.6 ? ["smart_lock"] : [])];
    const ltv = segment === "A" ? between(8000, 15000) : segment === "B" ? between(30000, 60000) : segment === "C" ? between(100000, 300000) : between(75000, 500000);
    const care = segment === "A" ? (r() < 0.2 ? "active" : "none") : r() < 0.65 ? "active" : r() < 0.5 ? "expired" : "none";
    const owners = sellers.filter((s) => s.city === city && (segment === "D" ? s.role === "enterprise" : segment === "A" ? s.role === "inside" : s.role === "field"));
    const churny = r() < 0.08;
    gen.push({
      name: segment === "D" ? `${first} ${last}` : `${first} ${last}`,
      businessName: segment === "D" ? pick(BUSINESS) : null,
      email: `${first}.${last}${i}@example.com`.toLowerCase(),
      phone: `+9198${String(10000000 + Math.floor(r() * 89999999)).slice(0, 8)}`,
      city,
      segment,
      propertyType: segment === "D" ? pick(["Clinic", "Retail outlet", "Restaurant", "Office", "Small warehouse"]) : segment === "C" ? pick(["Villa", "Independent house", "Penthouse"]) : pick(["Apartment", "Apartment", "Independent house"]),
      homeOwner: r() < 0.8,
      locations: segment === "D" ? between(1, 3) : 1,
      status: "customer",
      lifetimeValue: ltv,
      products,
      referralsCount: segment === "C" ? between(0, 3) : r() < 0.15 ? 1 : 0,
      careStatus: care as "active" | "none" | "expired",
      careRenewalDate: care === "active" ? ahead(between(5, 330)) : care === "expired" ? ago(between(5, 60)) : null,
      warrantyEndDate: ahead(between(-60, 360)),
      lastCsat: churny ? between(2, 3) : between(3, 5),
      appUsageChange: churny ? between(-70, -40) : between(-20, 25),
      deviceUsageChange: churny ? between(-60, -30) : between(-15, 20),
      offerNonResponses: churny ? between(2, 4) : between(0, 1),
      accountOwnerId: owners.length ? pick(owners).id : pick(sellers).id,
      entitlement: segment === "D" && care === "active" && r() < 0.5 ? "amc" : care === "active" ? "care" : "none",
      appActivatedAt: ago(between(20, 25)),
      lastPreventiveVisitAt: care === "active" ? ago(between(20, 300)) : null,
      createdAt: ago(between(30, 900)),
    });
  }
  const genRows = await db.insert(schema.customers).values(gen).returning();
  const devs: (typeof schema.devices.$inferInsert)[] = [];
  for (const c of genRows) {
    for (const p of c.products) {
      const d = DEVICE_NAMES[p];
      if (!d) continue;
      const n = p === "camera" ? (c.segment === "A" ? 1 : c.segment === "D" ? between(3, 8) : between(2, 4)) : 1;
      for (let k = 0; k < n; k++) devs.push({ customerId: c.id, type: d.type, location: d.locs[k % d.locs.length], status: "online", lastSeenAt: now });
    }
  }
  await db.insert(schema.devices).values(devs);
  const amc = genRows.filter((x) => x.entitlement === "amc").map((c) => ({ id: c.id, ends: ahead(between(60, 330)), visit: ago(between(10, 80)) }));
  if (amc.length)
    await db.execute(sql`update customers set entitlement_ends_at = v.ends, last_preventive_visit_at = v.visit
      from (values ${sql.join(amc.map((a) => sql`(${a.id}::int, ${a.ends.toISOString()}::timestamp, ${a.visit.toISOString()}::timestamp)`), sql`, `)}) as v(id, ends, visit)
      where customers.id = v.id`);

  /* ── Historical tickets ── */
  const cats = ["password", "wifi", "camera_offline", "billing", "subscription", "installation_status", "cloud_storage", "technician_visit", "lock_malfunction", "complaint"];
  const tix: (typeof schema.tickets.$inferInsert)[] = [];
  const allCustomers = [...namedRows, ...genRows];
  const agentLoad = new Map<number, number>();
  for (let i = 0; i < 170; i++) {
    const c = pick(genRows);
    const category = pick(cats);
    const open = i < 14;
    const createdAt = open ? ago(0, between(1, 20)) : ago(between(1, 85), between(0, 23));
    const p = ticketPriority({ category, segment: c.segment, lifetimeValue: c.lifetimeValue, deviceCount: c.products.length, createdAt, complaints30: 0, sentiment: category === "complaint" ? "negative" : "neutral", entitlement: c.entitlement });
    const ag = pickAgent({ category, city: c.city, segment: c.segment }, agentRows.map((a) => ({ ...a, openLoad: agentLoad.get(a.id) ?? 0 })));
    if (ag && open) agentLoad.set(ag.agent.id, (agentLoad.get(ag.agent.id) ?? 0) + 1);
    tix.push({
      customerId: c.id,
      channel: pick(["App", "WhatsApp", "Phone", "Email", "Website"]),
      category,
      subject: { password: "Forgot app password", wifi: "Doorbell not connecting to Wi-Fi", camera_offline: "Camera showing offline", billing: "Question about my invoice", subscription: "What does Care include?", installation_status: "When is my installation?", cloud_storage: "Cannot see old recordings", technician_visit: "Need a technician to realign camera", lock_malfunction: "Smart lock battery warning", complaint: "Technician left without finishing" }[category]!,
      description: "Logged via " + pick(["app", "call", "WhatsApp"]) + ".",
      priority: p.priority,
      priorityScore: p.score,
      priorityReasons: p.reasons,
      status: open ? pick(["open", "in_progress"] as const) : "resolved",
      sentiment: category === "complaint" ? "negative" : "neutral",
      isComplaint: category === "complaint",
      queue: p.queue,
      slaDueAt: new Date(createdAt.getTime() + p.slaHours * 3600_000),
      slaHours: p.slaHours,
      assignedAgentId: ag?.agent.id ?? null,
      agentReason: ag?.reasons ?? [],
      firstResponseAt: open ? null : new Date(createdAt.getTime() + between(10, 240) * 60_000),
      csat: open ? null : between(3, 5),
      createdAt,
      resolvedAt: open ? null : new Date(createdAt.getTime() + between(1, 40) * 3600_000),
    });
  }
  // Vivek — repeated technical complaints & negative sentiment
  const vivek = byName("Vivek Bansal");
  tix.push(
    { customerId: vivek.id, channel: "Phone", category: "camera_offline", subject: "Camera keeps going offline", description: "Same problem again, very disappointed.", priority: "P3", priorityScore: 30, priorityReasons: ["Partial loss of function (+20)", "Connected Home customer (+5)", "Negative sentiment (+5)"], status: "resolved", sentiment: "negative", isComplaint: false, queue: "Technical support", createdAt: ago(40), resolvedAt: ago(38) },
    { customerId: vivek.id, channel: "App", category: "wifi", subject: "Doorbell disconnected again", description: "Not working again after the fix. Disappointed.", priority: "P3", priorityScore: 30, priorityReasons: ["Partial loss of function (+20)", "Connected Home customer (+5)", "Negative sentiment (+5)"], status: "resolved", sentiment: "negative", isComplaint: false, queue: "Technical support", createdAt: ago(18), resolvedAt: ago(16) },
  );
  // Pooja — two missed installations + 2 complaints this month (Case 4 setup)
  const pooja = byName("Pooja Nair");
  tix.push(
    { customerId: pooja.id, channel: "Phone", category: "complaint", subject: "Installation team did not come", description: "Waited the whole morning, nobody came.", priority: "P2", priorityScore: 50, priorityReasons: ["Complaint (+25)"], status: "resolved", sentiment: "negative", isComplaint: true, queue: "Complaints desk", createdAt: ago(18), resolvedAt: ago(17) },
    { customerId: pooja.id, channel: "WhatsApp", category: "complaint", subject: "Technician missed the slot again", description: "Second time the technician did not arrive.", priority: "P2", priorityScore: 60, priorityReasons: ["Complaint (+25)", "2nd complaint in 30 days (+10)"], status: "resolved", sentiment: "very_negative", isComplaint: true, queue: "Complaints desk", createdAt: ago(8), resolvedAt: ago(7) },
  );
  // Sumidha — the brief's §8 example: three earlier complaints (resolved) over the last four months
  const sumidha = byName("Sumidha Kapoor");
  tix.push(
    { customerId: sumidha.id, channel: "Phone", category: "complaint", subject: "Garden camera night vision not working after installation", description: "The garden camera shows a black image at night.", priority: "P2", priorityScore: 55, priorityReasons: ["Complaint (+25)", "Premium Home customer (+15)", "Care: priority support (+10)", "Lifetime value ₹2,50,000 (+5)"], status: "resolved", sentiment: "negative", isComplaint: true, queue: "Complaints desk", slaHours: 4, firstResponseAt: ago(118, 23), csat: 7, createdAt: ago(119), resolvedAt: ago(117) },
    { customerId: sumidha.id, channel: "Email", category: "complaint", subject: "Doorbell chime stopped — technician came late", description: "The doorbell stopped ringing inside and the technician arrived three hours late.", priority: "P2", priorityScore: 55, priorityReasons: ["Complaint (+25)", "Premium Home customer (+15)", "Care: priority support (+10)", "Lifetime value ₹2,50,000 (+5)"], status: "resolved", sentiment: "negative", isComplaint: true, queue: "Complaints desk", slaHours: 4, firstResponseAt: ago(74, 22), csat: 6, createdAt: ago(75), resolvedAt: ago(72) },
    { customerId: sumidha.id, channel: "WhatsApp", category: "complaint", subject: "Motion alerts firing all night — fix didn't hold", description: "Hallway sensor keeps sending false alerts; the last fix didn't hold.", priority: "P2", priorityScore: 55, priorityReasons: ["Complaint (+25)", "Premium Home customer (+15)", "Care: priority support (+10)", "Lifetime value ₹2,50,000 (+5)"], status: "resolved", sentiment: "negative", isComplaint: true, queue: "Complaints desk", slaHours: 4, firstResponseAt: ago(34, 23), csat: 7, createdAt: ago(35), resolvedAt: ago(33) },
  );
  await db.insert(schema.tickets).values(tix);
  await db.insert(schema.appointments).values([
    { customerId: pooja.id, type: "installation", technician: "Imran Khan", scheduledAt: ago(19), status: "missed", createdAt: ago(25) },
    { customerId: pooja.id, type: "installation", technician: "Imran Khan", scheduledAt: ago(9), status: "missed", createdAt: ago(18) },
    { customerId: pooja.id, type: "installation", technician: "Ravi Teja", scheduledAt: ahead(0.2), status: "scheduled", createdAt: ago(7) },
    { customerId: byName("Sumidha Kapoor").id, type: "repair", technician: "Suresh Yadav", scheduledAt: ahead(4), status: "scheduled", createdAt: ago(1) },
  ]);

  /* ── Churn scores for everyone ── */
  const allTickets = await db.select().from(schema.tickets);
  const allDevices = await db.select().from(schema.devices);
  const churn: { id: number; score: number; reasons: string[] }[] = [];
  for (const c of allCustomers) {
    const ct = allTickets.filter((t) => t.customerId === c.id);
    const since60 = now.getTime() - 60 * DAY;
    const ch = churnScore({
      appUsageChange: c.appUsageChange,
      deviceUsageChange: c.deviceUsageChange,
      techComplaints60: ct.filter((t) => t.createdAt.getTime() >= since60 && !["password", "billing", "installation_status"].includes(t.category)).length,
      lastCsat: c.lastCsat,
      careStatus: c.careStatus,
      offerNonResponses: c.offerNonResponses,
      negativeSentimentRecent: ct.some((t) => t.createdAt.getTime() >= since60 && t.sentiment.includes("negative")),
      devicesRemoved: allDevices.filter((d) => d.customerId === c.id && d.status === "removed").length,
    });
    if (ch.score) churn.push({ id: c.id, score: ch.score, reasons: ch.reasons });
  }
  if (churn.length)
    await db.execute(sql`update customers set churn_score = v.score, churn_reasons = v.reasons
      from (values ${sql.join(churn.map((x) => sql`(${x.id}::int, ${x.score}::int, ${JSON.stringify(x.reasons)}::jsonb)`), sql`, `)}) as v(id, score, reasons)
      where customers.id = v.id`);

  /* ── Prospects, leads, web behaviour ── */
  const interests = ["camera", "doorbell", "smart_lock", "lighting", "hub", "whole_home", "business_security", "energy"];
  const enquiries = Object.keys(await import("./engine/scoring").then((m) => m.ENQUIRY_TYPES)).filter((e) => e !== "existing_customer");
  const sources = ["Google search ad", "Instagram / Facebook", "Website", "Comparison website", "Exhibition / society event", "Customer referral", "Architect / interior designer", "Online marketplace", "Inbound phone", "Business prospect list"];
  // Rows are built in memory in the same order (and with the same random draws) as before, then
  // written in a few bulk inserts instead of several round trips per prospect.
  type CustIns = typeof schema.customers.$inferInsert;
  const pCust: CustIns[] = [];
  const pEvents: { ci: number; row: Omit<typeof schema.webEvents.$inferInsert, "customerId"> }[] = [];
  const pLeads: { ci: number; row: Omit<typeof schema.leads.$inferInsert, "customerId"> }[] = [];
  const pDeals: { ci: number; li: number; row: Omit<typeof schema.deals.$inferInsert, "customerId" | "leadId"> }[] = [];
  const pStake: { di: number; row: Omit<typeof schema.stakeholders.$inferInsert, "dealId"> }[] = [];
  for (let i = 0; i < 70; i++) {
    const x = r();
    const segment = (x < 0.45 ? "A" : x < 0.75 ? "B" : x < 0.9 ? "C" : "D") as "A" | "B" | "C" | "D";
    const city = pick(CITIES);
    const first = pick(FIRST);
    const last = pick(LAST);
    const interest = segment === "D" ? "business_security" : segment === "C" ? pick(["whole_home", "smart_lock", "hub"]) : pick(interests.slice(0, 5));
    const source = segment === "D" ? pick(["Business prospect list", "Google search ad", "Inbound phone", "Exhibition / society event"]) : pick(sources.slice(0, 9));
    const enquiry = segment === "D" ? "business_quote" : source === "Architect / interior designer" ? "partner_referral" : source === "Customer referral" ? "customer_referral" : source === "Exhibition / society event" ? "event_scan" : source === "Inbound phone" ? "phone_call" : pick(enquiries.filter((e) => !["partner_referral", "customer_referral", "event_scan", "phone_call", "business_quote"].includes(e)));
    const budget = r() < 0.6 ? (segment === "A" ? between(8, 15) * 1000 : segment === "B" ? between(30, 60) * 1000 : segment === "C" ? between(100, 300) * 1000 : between(75, 500) * 1000) : null;
    const createdAt = ago(between(0, 120), between(0, 23));
    const cRow = { name: `${first} ${last}`, businessName: segment === "D" ? pick(BUSINESS) : null, email: `${first}.${last}.p${i}@example.com`.toLowerCase(), phone: `+9197${String(10000000 + Math.floor(r() * 89999999)).slice(0, 8)}`, city, segment, propertyType: segment === "D" ? "Office" : segment === "C" ? "Villa" : "Apartment", homeOwner: r() < 0.75, status: "prospect" as const, createdAt };
    const ci = pCust.push(cRow) - 1;
    const c = cRow;
    const nViews = between(0, 6);
    const evs: Omit<typeof schema.webEvents.$inferInsert, "customerId">[] = [];
    for (let k = 0; k < nViews; k++) evs.push({ type: "page_view", detail: r() < 0.3 ? `/pricing/${interest}` : `/products/${interest}`, createdAt: new Date(createdAt.getTime() + k * 3600_000) });
    if (r() < 0.5) evs.push({ type: "email_open", detail: "Newsletter", createdAt });
    for (const e of evs) pEvents.push({ ci, row: e });
    const s = scoreLead({ segment, budget, homeOwner: c.homeOwner, propertyType: c.propertyType, city, enquiry, source }, evs.map((e) => ({ type: e.type, detail: e.detail ?? null, createdAt: e.createdAt! })));
    const stage = s.band === "mql" ? "mql" : "nurture";
    const lastActivity = i % 9 === 0 ? ago(between(50, 110)) : createdAt;
    const leadRow: Omit<typeof schema.leads.$inferInsert, "customerId"> = {
        source,
        productInterest: interest,
        enquiry,
        budget,
        fitScore: s.fit,
        intentScore: s.intent,
        score: s.total,
        stage,
        nurtureTrack: stage === "nurture" ? (segment === "D" ? "Business security" : segment === "C" ? "Premium whole-home" : interest === "smart_lock" ? "Smart lock" : ["lighting", "hub", "energy"].includes(interest) ? "Connected home" : "Security starter") : null,
        partnerName: source === "Architect / interior designer" ? pick(["Studio Anagram Architects", "Kumar & Rao Interiors", "Design Habitat"]) : null,
        handoffPriority: stage === "mql" ? (s.total >= 80 ? "Hot · call within 2 h" : "Warm · call within 24 h") : null,
        handoffSummary: stage === "mql" ? `${c.name}, ${city}, Segment ${segment}. Interested in ${PRODUCT_LABELS[interest]}.` : null,
        createdAt,
        lastActivityAt: lastActivity,
      };
    const li = pLeads.push({ ci, row: leadRow }) - 1;
    if (stage === "mql") {
      const value = estimateDealValue(segment, budget);
      const res = allocateRep({ segment, value, city, interest }, sellers.map((sx) => ({ ...sx, openLoad: 0 })));
      if (!res) continue;
      const stageList: Stage[] = ["contact", "contact", "needs", "recommendation", "site_visit", "proposal", "proposal", "negotiation", "won", "lost"];
      const st = pick(stageList);
      const repId = i % 4 === 0 ? isha.id : res.rep.id;
      const stageEnteredAt = ago(between(0, 14));
      const quoteSentAt = st === "proposal" || st === "negotiation" ? ago(between(1, 12)) : null;
      const d = {
        stage: st,
        value,
        segment,
        stageEnteredAt,
        lastContactAt: ago(between(0, 15)),
        quoteSentAt,
        quoteExpiresAt: quoteSentAt ? new Date(quoteSentAt.getTime() + 14 * DAY) : null,
        decisionMakers: segment === "D" && r() < 0.5 ? ["Owner"] : [],
        consultantId: st === "site_visit" || st === "proposal" ? allReps.find((x) => x.role === "consultant" && x.city === city)?.id ?? null : null,
        decisionMakerContacted: segment === "D" && i % 2 === 0,
        stakeholders: segment === "D" ? (i % 2 === 0 ? 2 : 1) : 0,
        propertyType: c.propertyType,
        siteVisitAt: st === "proposal" || st === "negotiation" ? ago(between(3, 10)) : null,
        discountPct: st === "negotiation" ? between(0, 12) : 0,
        serviceHold: false,
      };
      const nba = nextBestAction(d, now);
      Object.assign(leadRow, { assignedRepId: repId, stage: st === "won" ? "converted" : st === "contact" ? "mql" : "accepted" });
      const rec = recommendBundle({ segment, interest, owned: [], propertyType: c.propertyType, value, flats: null });
      const di = pDeals.push({ ci, li, row: {
        repId,
        title: `${PRODUCT_LABELS[interest]} — ${c.businessName ?? c.name}`,
        value,
        stage: st,
        probability: winProbability(d, now),
        expectedClose: ahead(between(3, 40)),
        stageEnteredAt,
        lastContactAt: d.lastContactAt,
        quoteSentAt,
        quoteExpiresAt: d.quoteExpiresAt,
        discountPct: d.discountPct,
        discountStatus: d.discountPct ? "approved" : null,
        lostReason: st === "lost" ? pick(["Price too high", "Chose a competitor", "Project postponed", "Not the decision maker"]) : null,
        decisionMakers: d.decisionMakers,
        consultantId: d.consultantId,
        siteVisitAt: d.siteVisitAt,
        recommendedBundle: rec.bundle,
        bundleWhy: rec.why,
        amcIncluded: rec.amc,
        firstContactAt: new Date(createdAt.getTime() + between(1, 30) * 3600_000),
        nextBestAction: nba?.action ?? null,
        nbaReason: nba?.reason ?? null,
        nbaStatus: nba ? (i % 5 === 0 ? "accepted" : i % 7 === 0 ? "overridden" : "suggested") : null,
        stalled: isStalled(d, now),
        createdAt,
      } }) - 1;
      if (segment === "D") {
        pStake.push({ di, row: { name: `${pick(FIRST)} ${last}`, role: "owner", influence: "decision_maker", contacted: i % 2 === 0, createdAt } });
        if (i % 2 === 0) pStake.push({ di, row: { name: `${pick(FIRST)} ${pick(LAST)}`, role: "operations", influence: "influencer", contacted: true, createdAt } });
      }
      if (st === "won") Object.assign(cRow, { status: "customer", lifetimeValue: value, products: [interest], appActivatedAt: ago(1), entitlement: segment === "D" ? "amc" : "none", entitlementEndsAt: segment === "D" ? ahead(360) : null });
    }
  }
  // Flush: ids are assigned in insert order, so sorting the returned ids keeps rows matched to their buffer index.
  const ids = (rows: { id: number }[]) => rows.map((x) => x.id).sort((a, b) => a - b);
  const custIds = ids(await db.insert(schema.customers).values(pCust).returning({ id: schema.customers.id }));
  if (pEvents.length) await db.insert(schema.webEvents).values(pEvents.map((e) => ({ ...e.row, customerId: custIds[e.ci] })));
  const leadIds = ids(await db.insert(schema.leads).values(pLeads.map((l) => ({ ...l.row, customerId: custIds[l.ci] }))).returning({ id: schema.leads.id }));
  if (pDeals.length) {
    const dealIds = ids(await db.insert(schema.deals).values(pDeals.map((d) => ({ ...d.row, customerId: custIds[d.ci], leadId: leadIds[d.li] }))).returning({ id: schema.deals.id }));
    if (pStake.length) await db.insert(schema.stakeholders).values(pStake.map((x) => ({ ...x.row, dealId: dealIds[x.di] })));
  }

  // Sumidha — sales is cross-selling a smart lock while service relationship is ongoing
  const sum = byName("Sumidha Kapoor");
  const sumDeal = { stage: "proposal" as Stage, value: 38000, segment: "C", stageEnteredAt: ago(4), lastContactAt: ago(4), quoteSentAt: ago(4), quoteExpiresAt: ahead(10), decisionMakers: [], consultantId: null, siteVisitAt: ago(6), discountPct: 0, serviceHold: false, propertyType: "Independent villa" };
  const sumNba = nextBestAction(sumDeal, now);
  const [sumLead] = await db.insert(schema.leads).values({ customerId: sum.id, source: "Website", productInterest: "smart_lock", enquiry: "existing_customer", fitScore: 45, intentScore: 30, score: 75, stage: "accepted", isExistingCustomer: true, assignedRepId: isha.id, createdAt: ago(9), lastActivityAt: ago(4) }).returning();
  await db.insert(schema.deals).values({ customerId: sum.id, leadId: sumLead.id, repId: isha.id, title: "Smart lock add-on — Sumidha Kapoor", value: 38000, stage: "proposal", probability: winProbability(sumDeal, now), stageEnteredAt: ago(4), lastContactAt: ago(4), quoteSentAt: ago(4), quoteExpiresAt: ahead(10), siteVisitAt: ago(6), recommendedBundle: "Smart Lock Add-on (works with your existing cameras)", proposalDraft: "Proposal for Sumidha Kapoor\n\nWe recommend two HomeSphere smart locks (main door and garden gate) integrated with your existing cameras and doorbell, at ₹38,000 including installation.", nextBestAction: sumNba?.action, nbaReason: sumNba?.reason, nbaStatus: "suggested", expectedClose: ahead(12), firstContactAt: ago(9), bundleWhy: ["Already owns cameras but no smart lock — the lock works in the same app", "Premium home: main door + garden gate"], createdAt: ago(9) });

  // Residential society prospect (brief §3 — society events · bulk quote)
  await db.insert(schema.customers).values({
    name: "Col. Anil Deshpande",
    businessName: "Green Meadows Co-operative Housing Society",
    email: "secretary@greenmeadows-society.example.com",
    phone: "+919822000099",
    city: "Pune",
    segment: "B",
    propertyType: "Residential society",
    homeOwner: true,
    locations: 1,
    flats: 120,
    status: "prospect",
    createdAt: ago(6),
  });

  /* ── A little history on named customers ── */
  const hist: (typeof schema.activities.$inferInsert)[] = [];
  const comms: (typeof schema.communications.$inferInsert)[] = [];
  for (const c of namedRows) {
    hist.push({ customerId: c.id, team: "sales", type: "purchase", title: `Purchased ${c.products.map((p) => PRODUCT_LABELS[p]).join(", ")}`, detail: `Lifetime value ₹${c.lifetimeValue.toLocaleString("en-IN")}`, createdAt: c.createdAt! });
    hist.push({ customerId: c.id, team: "service", type: "installation", title: "Installation completed", detail: "Installed by certified technician", createdAt: new Date(c.createdAt!.getTime() + 3 * DAY) });
    comms.push({ customerId: c.id, channel: "email", subject: "Welcome to HomeSphere", body: "Welcome to the HomeSphere family! Your devices are installed and your app is ready.", status: "logged", statusNote: "Historical", automationKey: null, sentBy: "Onboarding", createdAt: new Date(c.createdAt!.getTime() + 3 * DAY) });
  }
  hist.push({ customerId: sum.id, team: "marketing", type: "referral", title: "Referred 3 friends who purchased", detail: "Referral credits applied", createdAt: ago(60) });
  await db.insert(schema.activities).values(hist);
  await db.insert(schema.communications).values(comms);

  await db.insert(schema.notifications).values([
    { team: "all", title: "Welcome to One HomeSphere", body: "Open the Demo Control Panel to run the brief's scenarios.", severity: "success", link: "/demo", createdAt: now },
  ]);
}
