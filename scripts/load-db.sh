#!/usr/bin/env bash
# Builds a fresh Mini-SAP database from the V5.1 SQL files (fresh-install order
# from PostgreSQL_Test_Results_v5_1.md). The SQL files are the source of truth;
# this script only runs them.
#
#   scripts/load-db.sh [schema_dir] [database_url]
#   scripts/load-db.sh ../schema/v5.1 postgresql://minisap:minisap@localhost:5432/minisap
set -euo pipefail
DIR="${1:-../schema/v5.1}"
URL="${2:-${DATABASE_URL:-postgresql://minisap:minisap@localhost:5432/minisap}}"
for f in 01_schema.sql 02_reference_data.sql 10_migration_v5_1.sql 11_reference_data_v5_1.sql 12_reporting_views_v5_1.sql 13_mock_data_v5_1.sql 15_material_master_v5_1.sql 16_fg_stock_details_v5_1.sql 17_fg_coverage_report_v5_1.sql 18_fg_coverage_days_v5_1.sql 19_kd_subparts_v5_1.sql 20_kd_weekly_only_v5_1.sql 21_material_requirement_plan_v5_1.sql 22_mrp_demo_data_v5_1.sql 23_mrp_names_v5_1.sql 24_mrp_22_vendors_v5_1.sql 25_mrp_data_gaps_v5_1.sql 26_hvf_every_day_v5_1.sql; do
  echo "== $f"
  psql "$URL" -v ON_ERROR_STOP=1 -q -f "$DIR/$f" > /dev/null
done
echo "Done. Optional: psql \"$URL\" -f $DIR/14_tests_v5_1.sql  (111 schema checks)"
