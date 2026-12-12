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

Five wrong passwords lock an account (`auth.max_failed_logins`). Unlock everyone with
`RESET_ALL=1 npm run db:demo-passwords`.

## Checks

```bash
npm run typecheck
npm run lint
npm run build && npm start      # then, in another terminal:
npm run test:smoke              # Playwright: every built screen + access rules (needs Google Chrome)
node tests/vendor-entry.mjs     # phase 4 data entry; WRITES new submissions, use a disposable database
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
src/components/screens/     screens shared across portals (production plan, profile, vendor views)
src/app/<portal>/...        vendor, mrp, chief, admin, planning routes
tests/smoke.mjs             end-to-end smoke test
scripts/                    load-db.sh, set-demo-passwords.ts
```

## Build status

See `BUILD_NOTES.md` for what each phase delivered, the decisions taken, and the open items.
