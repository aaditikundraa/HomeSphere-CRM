# One HomeSphere CRM — class prototype

An integrated Marketing · Sales · Service CRM for **HomeSphere** (fictional smart-home company from the CRM course brief). It implements **15 automations — 5 per sub-group** — each with a trigger, decision rules, automated actions, a human checkpoint, goal, data and success metrics. The header switch has three tabs — **Before** (the initial problem statement), **Part 1 · One HomeSphere** (the 15 automations) and **Part 2 · Integrated** (the same automations running as one system on five shared engines) — so the class can see the problem, the first fix and the integrated system side by side.

## Demo accounts (password `HomeSphere@2026`)

| Role | Email |
|---|---|
| Professor / Manager (sees and can do everything) | professor@homesphere.demo |
| Marketing | ashna@homesphere.demo |
| Sales | isha@homesphere.demo |
| Service | aditi@homesphere.demo |

Team members can also **register** and pick their sub-group. Everyone can *see* every hub (one shared customer view), but only the owning team (or a manager) can *act* in it — enforced on the server.

## What's inside

- **Marketing hub**: lead scoring & MQL definition (M1), behaviour-based nurture (M2), campaigns with suppression and frequency caps (M3), MQL hand-off to Sales with priority & SLA (M4), Sales feedback loop (M5); the partner/event/referral programme is an unnumbered extra
- **Sales hub**: smart allocation (S1), site assessment & AI proposals with discount control (S2), follow-up cadence (S3), daily Top 5 & self-updating pipeline (S4), next-best action with override (S5)
- **Service hub**: omnichannel priority queue + Customer 360 (V1), WhatsApp self-service bot (V2), installation reliability and missed-visit recovery (V3), risk escalation and cross-team service hold (V4), churn prediction and health-gated growth (V5)
- **Customer 360** with the full relationship timeline, including messages the automations chose *not* to send
- **Approvals inbox** (human in the loop), **Automation studio** (slide-ready flow per automation), **Automation log** (audit trail)
- **Demo control panel**: one-click scenarios for every case in the brief, fast-forward clock, reset
- **Brief coverage**: every item in the brief mapped to an automation and a live demo
- **Success metrics** (`/metrics`): brief §9 KPIs for all 15 automations, measured from the CRM's own records and split legacy vs One HomeSphere, plus "Projected impact at HomeSphere scale" (85,000 customers · 18,000 enquiries/month · 22,000 service interactions/month — every projection labelled as an estimate from demo data). **Compare before vs after** resets the data, runs one fixed workload in legacy mode, then the identical workload in One HomeSphere mode (≈ 5 s). Rep and agent capacity are simulated and are the same in both passes.

### Sales & Service upgrade
- **Sales**: 7 stages including *Product recommendation* with a "why this bundle" list. Allocation now scores industry experience (+20, still out of 100). First-contact SLA: Hot 2 h, Warm 24 h, existing customer 4 h; the rep is alerted at the deadline, and at 2× the deal is reassigned and the manager notified. Deals have a stakeholder map that drives the "call the decision maker" rule. Segment D and societies get a Business AMC (12% of deal value per year); a won deal sets the AMC entitlement for a year. Residential-society bulk quotes get a volume discount of up to 10% without approval. Site-assessment notes feed a handover pack that goes to the installer.
- **Service**: Care / AMC entitlements add +10 / +15 priority points, and AMC caps the SLA at 4 h. 10 service agents are assigned by skill, then load, with a "why this agent" explanation and reassignment. Escalation matrix (75% of SLA → agent, breach → L2 lead, 2× SLA → L3 manager approval) runs hourly; use **+2 hours** on the Demo page. Agent Assist on every ticket gives a suggested reply (AI, or a template without an API key), the 3 most similar resolved tickets and a knowledge-base article.
- **Lifecycle**: onboarding after installation (day 3 / 7 / 30). An automatic CSAT/NPS survey on resolve routes detractors to a callback and promoters to referral and review asks. Care win-back runs only for healthy customers. Preventive visits: Care yearly, AMC quarterly. A low-battery smart lock gets a visit or advice, not a fault ticket. Live churn signals on Customer 360. A global contact guard defers S3 / S5 / V5 messages when another team contacted the customer today.
- New scenarios: `society-bulk`, `pooja-onboarding`, `vivek-winback`, `low-battery`, `survey-detractor`, `ff-2h`, and the renamed "Brief §8 example: Sumidha's 4th complaint".

### Part 2 · Integrated system
Switch the header to **Part 2 · Integrated**. Five shared engines in `src/lib/engine/shared/` make the cross-team decisions that the 15 automations used to make separately:
1. **Identity & Customer 360** (`identity.ts`): verified mobile (E.164) is the person key, every person gets an HS-ID, many emails per person. Same verified mobile → automatic merge (oldest HS-ID survives); email-only or name + city → merge review. Every merge is logged and can be undone.
2. **Contact policy** (`contactPolicy.ts`): `canContact({ customerId, team, channel, purpose })` checks consent → service hold → single owner → weekly cap of 2 promotional → 48-hour duplicate. Blocked messages are logged with their reason.
3. **Ownership & hand-off** (`ownership.ts`): one owner per customer; hand-offs carry priority, SLA and a context pack.
4. **Health score & gate** (`health.ts`): 0–100 from V5 churn signals; offers, cross-sell and personalised campaigns need the gate (no open ticket or hold, CSAT ≥ 4/5, no offer in 14 days, health ≥ 60).
5. **Priority resolver** (`priority.ts`): Safety → Service recovery → Retention → Sales → Marketing, with every decision logged.

Stale data: telemetry silent > 7 days marks health stale (no offers, a check-in task); billing older than 24 h pauses renewals and alerts the admin. Field access is enforced on the server: Marketing never sees case notes or spend, Sales sees everything but case notes, Service and the manager see everything. Consent changes need "customer requested" plus a reason; score overrides need a reason; both are audited.

Pages: `/before`, `/part-1`, `/part-b` (overview + live counts), `/part-b/journey`, `/part-b/customer-360` (view as Marketing / Sales / Service), `/part-b/data-flow`, `/part-b/merge-review`, `/part-b/scenarios` (Scenario A: identity merge → hand-off to Arjun; Scenario B: P1 lock → service hold → recovery, with a 14-day fast-forward). `/metrics` and `/coverage` have Part 2 sections. Scenario data lives in `src/lib/partb/fixtures.ts`.

## Deploy (free): Neon or Supabase + Vercel

1. **Database:** create a free Postgres project on **Neon** (neon.tech) or **Supabase** (supabase.com).
   - Choose region **Asia Pacific (Mumbai) / ap-south-1**. This matters: the app is pinned to Vercel's Mumbai region (`vercel.json`), so the database must be close.
   - Copy the connection string:
     - Neon: *Connection string*
     - Supabase: *Connect → Transaction pooler* URI (port **6543**) for `DATABASE_URL`, and the *Direct connection* or *Session pooler* URI (port 5432) for `DIRECT_URL`
2. **Code:** push this folder to a GitHub repository.
3. **Vercel:** *Add New → Project* → import the repository. Under **Environment Variables**, add:
   - `DATABASE_URL`: the connection string (on Supabase, the transaction pooler on port 6543)
   - *(Supabase, recommended)* `DIRECT_URL`: the port-5432 connection, used only to run migrations during the build
   - `AUTH_SECRET`: any long random text
   - *(optional)* `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` for real emails. You can skip these and enter the details in the app instead (see *Real emails*).
   - *(optional)* `ANTHROPIC_API_KEY` for generative AI
4. Click **Deploy**. The build creates the tables and loads the demo data automatically on the first deploy.
5. Open `https://<your-app>.vercel.app/api/health`. It should show `"ok": true`.

**Measuring speed (developers):** run the app with `DEBUG_TIMING=1` to log each action's duration and query count (`[timing] …`); `GET /api/debug/timing` then returns the running query total (404 otherwise). `DEBUG_DB_LATENCY_MS=5` adds a delay to every query locally to imitate a hosted database.

### Real emails
The easiest way: sign in as the manager (`professor@homesphere.demo`), open the **Demo control panel → 4 · Email settings** and fill in:
- **Provider:** Gmail, Outlook, or another SMTP server (host and port).
- **Login email** and **app password.** For Gmail, turn on 2-Step Verification, then go to *Google Account → Security → App passwords*. Your normal Gmail password will not work.
- **Demo inbox** *(optional)*: demo customers use `@example.com` addresses, which are never emailed. If you set a demo inbox, their automated emails are copied there, marked *[Demo → customer name]*. There are at most 3 copies per run and 15 per 10 minutes, so fast-forwarding stays quick and Gmail limits are not hit.

Click **Save**, then **Send test email**.
- The password is encrypted with `AUTH_SECRET` before it is stored and is never shown again. If you change `AUTH_SECRET`, enter the password again.
- The settings survive **Reset demo data**. **Remove email settings** goes back to the in-app outbox.
- Settings saved in the app take priority over the `SMTP_*` environment variables.

To show direct delivery, open a customer (e.g. *Sumidha Kapoor*) → *Contact details* and change the email to a real inbox. Only use addresses of people who agreed. Send a test the day before the class, and check spam.

### Speed
- Automations batch their audit writes: activities, notifications, run logs, outbox and approvals are written in a few multi-row inserts per run. Emails in a run are sent in parallel over one pooled SMTP connection.
- A +7-day fast-forward makes about 50 database round trips (it was about 370).
- On Vercel, keep the database in the same region as the functions: Mumbai / ap-south-1, matching `vercel.json`. Each round trip across regions adds about 100–200 ms.

### Before the presentation
- Open `/api/health` to wake the free database.
- Go to the *Demo control panel* and click **Reset demo data**.
- Follow the 7-minute flow shown on that page.

## Run locally
```bash
npm install
cp .env.example .env.local   # fill DATABASE_URL and AUTH_SECRET
npm run db:setup             # migrate + seed
npm run dev
npm test                     # 209 tests: decision logic, every scenario in both modes, Part 2 engines and Scenarios A/B, coverage links, email settings
npm run build && npm run e2e -- --trace off   # Playwright: both Part 2 scenarios, Marketing masking, metrics
```

## Tech
Next.js 15 (App Router, server actions) · TypeScript · Tailwind CSS · PostgreSQL + Drizzle ORM · jose sessions + bcrypt · Nodemailer · Anthropic API (optional, with rule-based fallback) · Vitest + Playwright.
