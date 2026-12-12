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
- **Daily checklist**: renders the active template's parameters by response type (Yes/No,
  issue checkbox, number, percentage, select, date, text); partial answers are stored and the
  unanswered items are listed back.
- **Late updates**: the first update of a module after the due time needs a delay reason; it is
  stored as late and later versions are not. Typed values are kept if a submission is refused.
- **Alerts** (read/unread, mark read) and **Submission history** (filter by module/date, version
  detail with links to the previous and next version).
- Scenario 16 (material allocated to another vendor) is rejected by the app and again by the
  database foreign keys.

Tested end to end on a freshly loaded database (`tests/vendor-entry.mjs`, 16 checks, plus the
44-check smoke test). The grace-period path (scenario 11) depends on the clock, so it relies on the
database function, which `14_tests_v5_1.sql` T03 already covers.

## Decisions taken

- **Schema wins over the blueprint where they differ.** The blueprint suggests table names such as
  `fg_stock_records`; the app uses the V5.1 tables. The escalation times shown come from
  `compliance.escalation_policy` (V5.1: due 10:00, Stage 1 10:00, grace end 10:30, Stage 2 11:00),
  not the blueprint's 10:01/10:31.
- **No schema changes.** The only database write outside normal app use is
  `npm run db:demo-passwords`, which replaces the mock `password_hash` values so the demo can log in.
- Rolling plan uses the V5.1 slots: twelve four-hour slots over 48 hours (T01–T06 on the
  reporting date, T07–T12 the next day), not the blueprint's "every two hours".
- Vendors submit for today's reporting date only (the database blocks back-dating).
- UI components are plain Tailwind (no shadcn/ui yet) so the app builds without extra registries.
- `D+1`/`D+2` on the last one or two plan days of a month are blank (checked: 30 Nov has no D+1 or D+2) because the database view looks ahead
  within the same plan version only. Flag to the schema owner if they should look into the next
  month's plan.

## Still open (kept configurable, not invented)

| Item | Where it lives | What the app does today |
|---|---|---|
| Approved checklist wording | `compliance.checklist_template` v2 is `DRAFT` | Checklist screen shows the placeholder wording and template status |
| T01 slot start time | `security.system_setting` `rolling_plan.t01_start_time` = null | Rolling plan shows slot codes and day only, no clock times |
| Usable-stock formula | `analytics.calculation_rule_version` (not approved) | No usable stock, FG shortage or rolling-plan balance is calculated yet |


## Next: phase 5 (MRP Portal) and phase 6 (automation)

MRP monitoring screens (FG stock & coverage, L2, KD, checklist 14-day matrix, vendor coverage
status report with lowest coverage, Risk Heatmap), SAP requirement Excel import, feasibility
recording, follow-ups and daily reports. Then the scheduled job that calls
`compliance.fn_run_compliance_check` and sends the Stage 1/Stage 2 emails.
