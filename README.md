# One HomeSphere CRM — class prototype

An integrated Marketing · Sales · Service CRM for **HomeSphere** (fictional smart-home company from the CRM course brief). It implements **15 automations — 5 per sub-group** — each with a trigger, decision rules, automated actions, a human checkpoint, goal, data and success metrics. A **Before / One HomeSphere** switch replays any situation the old way for comparison.

## Demo accounts (password `HomeSphere@2026`)

| Role | Email |
|---|---|
| Professor / Manager (sees and can do everything) | professor@homesphere.demo |
| Marketing | ashna@homesphere.demo |
| Sales | isha@homesphere.demo |
| Service | aditi@homesphere.demo |

Team members can also **register** and pick their sub-group. Everyone can *see* every hub (one shared customer view), but only the owning team (or a manager) can *act* in it — enforced on the server.

## What's inside

- **Marketing hub**: lead scoring & MQL definition (M1), behaviour-based nurture (M2), campaigns with suppression and frequency caps (M3), partner/event/referral programme (M4), prioritised handoff and Sales feedback loop (M5)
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

## Deploy (free): Neon or Supabase + Vercel

1. **Database:** create a free Postgres project on **Neon** (neon.tech) or **Supabase** (supabase.com).
   - Choose region **Asia Pacific (Mumbai) / ap-south-1**. This matters: the app is pinned to Vercel's Mumbai region (`vercel.json`), so the database must be close.
   - Copy the connection string:
     - Neon: *Connection string*
     - Supabase: *Connect → Session pooler* URI
2. **Code:** push this folder to a GitHub repository.
3. **Vercel:** *Add New → Project* → import the repository. Under **Environment Variables**, add:
   - `DATABASE_URL`: the connection string
   - `AUTH_SECRET`: any long random text
   - *(optional)* `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` for real emails
   - *(optional)* `ANTHROPIC_API_KEY` for generative AI
4. Click **Deploy**. The build creates the tables and loads the demo data automatically on the first deploy.
5. Open `https://<your-app>.vercel.app/api/health`. It should show `"ok": true`.

### Real emails
- Use a Gmail account with an **App password** (requires 2-step verification).
- Demo customers use `@example.com` addresses, which are never emailed and only appear in the in-app outbox.
- To show real delivery, open a customer (e.g. *Sumidha Kapoor*) → *Contact details* → change the email to a real inbox. Only use addresses of people who agreed.
- Send a test the day before the class, and check spam.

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
npm test                     # 161 tests: decision logic, every scenario in both modes, coverage links, before/after comparison
```

## Tech
Next.js 15 (App Router, server actions) · TypeScript · Tailwind CSS · PostgreSQL + Drizzle ORM · jose sessions + bcrypt · Nodemailer · Anthropic API (optional, with rule-based fallback) · Vitest + Playwright.
