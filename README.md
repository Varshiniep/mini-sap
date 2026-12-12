# HMIL Mini-SAP — application

Standalone prototype of the Material Control Monitoring and Automation System,
built on the shared **V5.1 PostgreSQL schema** (`../schema/v5.1/`). Mock data only.

**Stack** (from the blueprint, Part 9): Next.js 16 (App Router) · React 19 · TypeScript ·
Tailwind CSS 4 · Prisma 7 (with the `pg` driver adapter) · PostgreSQL 16 · Zod · jose (sessions) · bcryptjs.

## Golden rule: the SQL files own the schema

Two people build on the same database, so **never** run `prisma migrate` or `prisma db push`.
`prisma/schema.prisma` is generated *from* the database:

```bash
npm run db:pull      # re-introspect after the SQL schema changes, then regenerate the client
```

Calculations that already exist as database views (for example D+0/D+1/D+2 and the three-day
requirement in `reporting.fact_plan_requirement`) are read from the view, not re-implemented in
TypeScript.

## Run it locally

Prerequisites: Node.js 22+, PostgreSQL 16, `psql` on the PATH.

```bash
# 1. Create a database (once)
psql -U postgres -c "CREATE USER minisap WITH PASSWORD 'minisap' SUPERUSER;"
psql -U postgres -c "CREATE DATABASE minisap OWNER minisap;"

# 2. Load the V5.1 schema + mock data (runs the SQL files in the tested order)
npm run db:load -- ../schema/v5.1 postgresql://minisap:minisap@localhost:5432/minisap

# 3. Configure and install
cp .env.example .env          # set DATABASE_URL and a random SESSION_SECRET (32+ chars)
npm install                   # also runs prisma generate

# 4. Give the mock users a real password (mock data ships with 'mock-hash')
npm run db:demo-passwords     # password: Demo@1234  (override with DEMO_PASSWORD=...)

# 5. Start
npm run dev                   # http://localhost:3000
```

Demo logins (all use the demo password):

| Login | Portal |
|---|---|
| `V001` … `V030` | Vendor Portal |
| `MRP001`, `MRP002`, `MRP003` | MRP Portal |
| `CHIEF01` | Chief MRP Portal |
| `ADMIN01` | Admin Portal |
| `PLAN01` | Planning & Master Data (the V5.1 "operational authority" role) |

## Checklist timer and vendor e-mail (Brevo)

The daily checklist is the only thing that sends alerts: 10:01 IST (vendor e-mail + MRP portal
alert) and 10:31 IST (vendor "immediate action required" e-mail + MRP and Chief MRP portal alerts).
The app runs this itself while the server is up. To send real e-mail:

1. Create a free Brevo account, verify a sender address, and create an API key
   (Brevo: SMTP & API → API keys).
2. In `.env` set `BREVO_API_KEY`, `MAIL_FROM_EMAIL` (the verified sender), `MAIL_FROM_NAME`,
   `APP_URL` (the link in the e-mail) and a random `CRON_SECRET`.
3. To try it without e-mail, set `MAIL_MODE=log`: e-mails are printed to the server console.

If the server is not always running at 10:01, schedule `npm run job:checklist` at 10:01 and 10:31
(Windows Task Scheduler: Action "Start a program" `npm`, arguments `run job:checklist`, start in
the app folder). Running it twice is harmless. `CHECKLIST_TIMER=off` turns the built-in timer off.

Five wrong passwords lock an account (`auth.max_failed_logins`). Unlock everyone with
`RESET_ALL=1 npm run db:demo-passwords`.

## Production plan from Excel

Planning portal > Production Plan > **Upload plan from Excel** (`/planning/production-plan/upload`).
Only the PLANNING role can upload; vendors, MRPs and Chief MRP see the plan read-only.

- First sheet, headings in row 1. Mandatory: S.No, Required Date, Plant, Shop, Material, Part Description, Requirement Qty.
  Material is the 6-digit material number (e.g. 100001). Optional 4-Hour Plan column: qty per 4-hour slot of the day
  from 12 AM (not more than the day qty; blank = day qty / 6 rounded up), stored in `planning.slot_demand` for all six slots.
  Template: `public/templates/Production_Plan_Template.xlsx`.
- Screen (all portals, read-only): Period dropdown (3-month plan by default, or one month); columns S.No, Required date,
  Plant, Shop, Material, Part description, Three-day plan (D+0 + D+1 + D+2), 4-hour plan, D+0 ... D+9.
- Material numbers are 6 digits (FG 1xxxxx, L2 2xxxxx, KD 3xxxxx) with real part names: `schema/v5.1/15_material_master_v5_1.sql`
  (run after 13 on a fresh build, or once on an existing database).
- One month per file; the month picks the plan (Jan 2027 -> PLAN-2027-01).
- Qty is whole-material demand; dual-sourced parts are split by supply share into plan lines.
- Every row is staged in `integration.import_batch` / `import_row`. If any row is wrong, nothing is published.
- A month that already has a plan gets the next version (revision reason required); the old version is kept as SUPERSEDED.
- Mock file: `schema/v5.1/Mock_Production_Plan_Jan2027.xlsx` (401 materials x 26 working days = 10,426 rows, with the 4-Hour Plan).
- Test (writes to the DB): `node tests/plan-upload.mjs` with the dev server running.

## Checks

```bash
npm run typecheck
npm run lint
npm run build && npm start      # then, in another terminal:
npm run test:smoke              # Playwright: every built screen + access rules (needs Google Chrome)
node tests/vendor-entry.mjs     # vendor data entry; WRITES new submissions, use a disposable database
TIMER_VENDOR=V0xx node tests/checklist-timer.mjs   # after 10:31, a vendor with no checklist today; WRITES
```

## Project layout

```
prisma/schema.prisma        generated from the V5.1 database (do not edit by hand)
src/proxy.ts                optimistic redirects (no session -> /login, wrong portal -> own portal)
src/lib/
  db.ts                     Prisma client
  session.ts, session-cookie.ts   signed HTTP-only session cookie
  dal.ts                    requireRole(): the real authorisation check, used on every page
  scope.ts                  which vendors a user may see (vendor: own; MRP: assigned; others: all)
  auth-actions.ts           login / logout (lockout, login_history, audit_log)
  portals.ts                the four portals' sidebars (+ Planning), with build phase per screen
  settings.ts               reads security.system_setting
  checklist.ts              checklist norm colours and the 10:00 / 10:01 / 10:31 timing text
  checklist-job.ts          the checklist timer: evaluates all vendors, sends queued vendor e-mails
  mailer.ts                 Brevo transactional e-mail
  reports.ts                daily report figures (MRP and Chief MRP)
src/instrumentation.ts      starts the checklist timer with the server
src/app/api/jobs/checklist  POST endpoint for an external scheduler (CRON_SECRET)
src/components/screens/     screens shared across portals (production plan, profile, vendor views,
                            checklist history and alerts, heatmap, monitoring, reports, analysis)
src/app/<portal>/...        vendor, mrp, chief, admin, planning routes
tests/smoke.mjs             end-to-end smoke test
scripts/                    load-db.sh, set-demo-passwords.ts
```

## Build status

See `BUILD_NOTES.md` for what each phase delivered, the decisions taken, and the open items.
