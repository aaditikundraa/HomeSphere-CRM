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
npm test                     # 59 tests: decision logic + every scenario in both modes
```

## Tech
Next.js 15 (App Router, server actions) · TypeScript · Tailwind CSS · PostgreSQL + Drizzle ORM · jose sessions + bcrypt · Nodemailer · Anthropic API (optional, with rule-based fallback) · Vitest + Playwright.
