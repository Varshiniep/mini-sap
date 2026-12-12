# Build notes

## Phases 1–3 (this build)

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

## Decisions taken

- **Schema wins over the blueprint where they differ.** The blueprint suggests table names such as
  `fg_stock_records`; the app uses the V5.1 tables. The escalation times shown come from
  `compliance.escalation_policy` (V5.1: due 10:00, Stage 1 10:00, grace end 10:30, Stage 2 11:00),
  not the blueprint's 10:01/10:31.
- **No schema changes.** The only database write outside normal app use is
  `npm run db:demo-passwords`, which replaces the mock `password_hash` values so the demo can log in.
- UI components are plain Tailwind (no shadcn/ui yet) so the app builds without extra registries.
- `D+1`/`D+2` on the last one or two plan days of a month are blank (checked: 30 Nov has no D+1 or D+2) because the database view looks ahead
  within the same plan version only. Flag to the schema owner if they should look into the next
  month's plan.

## Still open (kept configurable, not invented)

| Item | Where it lives | What the app does today |
|---|---|---|
| Approved checklist wording | `compliance.checklist_template` v2 is `DRAFT` | Shows the template status; checklist screen is phase 4 |
| T01 slot start time | `security.system_setting` `rolling_plan.t01_start_time` = null | Shows "not configured"; slot clock times will not be shown until it is set |
| Usable-stock formula | `analytics.calculation_rule_version` (not approved) | No usable stock or shortage is calculated yet |

## Next: phase 4 (Vendor Portal data entry)

FG Stock Details (actual stock buckets, coverage D+2/D+3, T01–T12 rolling plan) with plan identity
pre-filled, L2 and KD stock entry, the daily checklist, alerts and submission history. Every
submission becomes a new `vendor_ops.vendor_submission` version; nothing is overwritten.
