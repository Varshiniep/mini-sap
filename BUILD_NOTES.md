# Build notes

## Phases 1–3

**Phase 1 – setup.** Next.js 16 + TypeScript + Tailwind, Prisma 7 introspected from the V5.1
database (58 tables across the `core`, `security`, `planning`, `vendor_ops`, `compliance`,
`integration`, `analytics` schemas; reporting views are queried with SQL).

**Phase 2 – master data, users and roles.**
- Login with user ID + password, lockout after the configured failed-login limit, every attempt
  written to `security.login_history`, lockouts and denied access written to `security.audit_log`.
- Role-based portals: Vendor, MRP, Chief MRP, Admin, plus Planning (the V5.1 master-data role).
  Each portal has the blueprint's full sidebar; screens for later phases show which phase builds them.
- Data scope: a vendor sees only its own records; an MRP sees only assigned vendors (effective-dated
  `core.mrp_vendor_assignment`); opening another MRP's vendor shows *Access denied* (scenario 19).
- Planning portal: vendors, materials, plants & shops, vendor-material allocations (with versions),
  MRP-vendor assignments. Admin portal: users, MRP accounts, system settings (read-only for now).
- Vendor and MRP profiles with mapped plants, shops, materials and assigned MRP.

**Phase 3 – production plan.**
- Plan, version, date, plant, shop, material and vendor filters; D+0, D+1, D+2 and the three-day
  requirement come from `reporting.fact_plan_requirement`.
- Version comparison (e.g. PLAN-2026-12 v1 → v2) shows original vs revised quantity and the
  difference; both versions stay in the database.
- Dashboards show today's module update status from `vendor_ops.vendor_submission` and
  `compliance.vendor_daily_compliance`, plus revised-plan feasibility checks assigned to the MRP.

## Phase 4 – Vendor Portal data entry

Every save creates a new `vendor_ops.vendor_submission` version that points at the one it
supersedes; detail rows are insert-only (the database blocks UPDATE/DELETE). After each save the app
calls `compliance.fn_evaluate_vendor_day`, so the daily status (on time / in grace / after grace /
late / missed) and Stage 2 suppression are worked out by the database, not by screen code.

- **FG Stock Details** (one page, three sections, blueprint 8.4):
  A. actual stock in six separate buckets (HMI, vendor warehouse, T1, vendor transit, T1 transit, WIP)
  with the plan identity and D+0/D+1/D+2/three-day requirement pre-filled from the active plan;
  B. D+2/D+3 coverage quantities plus vendor-reported coverage days (needed for the module to count
  as complete); C. T01–T12 rolling plan per material: planned, actual, expected, status, remarks.
- **L2 stock**: mapped L2 parts and sub-vendors pre-filled; required, available, transit, expected
  replenishment, coverage days. The "reference" figure (FG three-day × usage) is shown but never
  copied into the L2 requirement (blueprint 6.3).
- **KD stock**: weekly position banded with the database norm (`analytics.fn_band`, 45/35 days).
- **Daily checklist**: the HMIL "Vendor Daily Confirmation Points" (15 points, template v3) grouped
  as Vendor Stocks, Vendor Prodn and Other Logistics, with each point's factor and norm. Plan vs
  actual points take two numbers. A coloured dot turns red as soon as an answer misses its norm
  (same rule as `compliance.fn_checklist_indicator`; KD 45 / 35). All 15 must be answered: the
  browser, the server action and the database (`vendor_ops.trg_checklist_complete`) all refuse a
  partial checklist.
- **Late updates**: the first update of a module after the due time needs a delay reason; it is
  stored as late and later versions are not. Typed values are kept if a submission is refused.
- **Alerts** (read/unread, mark read) and **Submission history** (filter by module/date, version
  detail with links to the previous and next version).
- Scenario 16 (material allocated to another vendor) is rejected by the app and again by the
  database foreign keys.

Tested end to end on a freshly loaded database (`tests/vendor-entry.mjs`, plus the smoke test). The grace-period path (scenario 11) depends on the clock, so it relies on the
database function, which `14_tests_v5_1.sql` T03 already covers.

## Decisions taken

- **Schema wins over the blueprint where they differ.** The blueprint suggests table names such as
  `fg_stock_records`; the app uses the V5.1 tables. The escalation times come from
  `compliance.escalation_policy`: due 10:00, Stage 1 10:01, grace to 10:30, Stage 2 10:31.
- **No schema changes from the app.** Schema changes go into the V5.1 SQL files (`schema/v5.1`), then
  `npm run db:pull`. The only database write outside normal app use is `npm run db:demo-passwords`,
  which replaces the mock `password_hash` values so the demo can log in.
- Rolling plan uses the V5.1 slots: twelve four-hour slots over 48 hours (T01–T06 on the
  reporting date, T07–T12 the next day), not the blueprint's "every two hours".
- Vendors submit for today's reporting date only (the database blocks back-dating).
- UI components are plain Tailwind (no shadcn/ui yet) so the app builds without extra registries.
- `D+1`/`D+2` on the last days of a month come from the next month's plan (the current
  `12_reporting_views_v5_1.sql` carries the plan across the month end).

## Still open (kept configurable, not invented)

| Item | Where it lives | What the app does today |
|---|---|---|
| T01 slot start time | `security.system_setting` `rolling_plan.t01_start_time` = null | Rolling plan shows slot codes and day only, no clock times |
| Usable-stock formula | `analytics.calculation_rule_version` (not approved) | No usable stock, FG shortage or rolling-plan balance is calculated yet; FG stock shows grey on the heatmap |
| Brevo sender | `.env` `BREVO_API_KEY`, `MAIL_FROM_EMAIL` | Until set, vendor e-mails stay queued (PENDING) and the job reports `mailConfigured: false` |

## Checklist escalation (the only thing that sends alerts)

| Time (IST) | What happens |
|---|---|
| by 10:00 | Vendor fills all 15 points and submits |
| 10:01 | Not submitted: e-mail to the vendor ("complete and submit") and a portal alert to the assigned MRP. The Chief MRP is not alerted yet |
| 10:01 to 10:30 | Grace period. Any submission after 10:00 needs a delay remark |
| 10:31 | Still not submitted: e-mail to the vendor ("IMMEDIATE ACTION REQUIRED") and portal alerts to the MRP and Chief MRP |
| after 10:31 | Late submission still accepted with a remark. The moment the vendor submits, every open alert for that day turns green, "Vendor submitted at HH:MM" |

FG stock, FG coverage, rolling plan, L2 and KD never escalate. They only colour the heatmap:
GREEN, YELLOW, ORANGE (potential shortage), RED, and GREY for missing or pending data.

- **Only vendors get e-mail; MRP and Chief MRP get portal alerts only.** Enforced in the database
  policy (`email_recipient_roles` = VENDOR, `portal_recipient_roles` = MRP, CHIEF_MRP).
- **The database decides, the app delivers.** `compliance.fn_run_compliance_check(today, now())`
  creates each stage once (unique per vendor/day/stage), writes the portal alerts, and queues the
  vendor e-mails as PENDING rows in `compliance.escalation_recipient`. `src/lib/checklist-job.ts`
  then sends those through Brevo (`src/lib/mailer.ts`) and marks each SENT or FAILED. A failed send
  is retried on the next run; an e-mail whose vendor submitted before it went out is not sent.
- **When it runs.** `src/instrumentation.ts` starts a timer with the server: 10:01, 10:31, then every
  5 minutes to 23:55. For a server that is not always up at 10:01, schedule `npm run job:checklist`
  (Windows Task Scheduler or cron) at 10:01 and 10:31; it calls `POST /api/jobs/checklist` with
  `Authorization: Bearer $CRON_SECRET`. Running both is safe.
- **14-day history.** `reporting.fn_checklist_compliance_history` drives the MRP's and Chief MRP's
  "last 14 days" table: status, submit time, delay remark, 10:01 / 10:31 alerts, when the alert
  closed, and the red points.

## Phases 5 to 9 (this build)

**Vendor Portal (finished).** 15-point checklist (above) with today's status, the e-mails sent to
the vendor, the answers last submitted and the vendor's own 14-day history; FG Stock Coverage
Report (lowest coverage, missing parts, colour and reason per part and category).

**MRP Portal.** Everything is limited to the MRP's assigned vendors.
- Vendor Stock Coverage Status Report: lowest FG coverage per vendor, KD coverage, missing parts,
  heatmap counts, vendor heatmap, drill-down by part.
- FG Stock & Coverage, L2 Sub-Part and KD Part monitoring: latest figures per part with colour
  and reason; unreported parts show as not reported.
- Daily Checklist Monitoring: today's counts (on time, in grace, after 10:31, not submitted, red
  points), the 14-day table, and any vendor's answers for any day with the norm colours.
- Alerts & Escalations: the MRP's own checklist alerts, red while open, green once submitted.
- Vendor Follow-up: create, update and close follow-ups (audited).
- Daily Reports: today's figures built from live data; submitting stores a versioned
  `analytics.report_snapshot` (a second submit the same day is a corrected version) and shows the
  Chief MRP's comments.
- History & Analytics: vendor performance over 7 to 90 days (worst first) and day-by-day figures.

**Chief MRP Portal.** Department-wide, filterable by MRP.
- Individual MRP Reports with accept / ask-for-clarification review (comment stored, audited), and
  which MRPs have not submitted.
- Consolidated MRP Reports (department total and each MRP), 15-Parameter Checklist Alerts (the
  Chief's 10:31 escalations plus the all-vendor 14-day table and answers), Consolidated Risk
  Heatmap with drill-down, Production Plan Change Reports (changed lines and feasibility checks
  with review), Day-wise Management Reports, Vendor Performance Analysis, Report History &
  Archive, and a Power BI page listing the reporting views and their grain.

**Admin.** Roles (each role, its portal, active users, its screens) and Audit Logs (filter by
action, portal, date and record; read-only).

**Tests.** `tests/smoke.mjs` opens every screen for every role and checks scope (81 checks).
`tests/vendor-entry.mjs` covers data entry, including the partial-checklist refusal, the live red
indicator and plan vs actual. `tests/checklist-timer.mjs` covers the timer: secret required, the
second run sends nothing, red alerts for a missing checklist, the delay remark, and the alerts
turning green after a late submission.
