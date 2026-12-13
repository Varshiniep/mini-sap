// Loads the mock 4-hour plan (scripts/mock-4h-plan.sql) into the database in DATABASE_URL.
//   npm run db:mock-4h            fill slot quantities for ACTIVE plan versions that have none
//   npm run db:mock-4h -- --undo  remove what the last run added (versions listed in scripts/.mock-4h-plan.last.json)
import "dotenv/config";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = (f) => fileURLToPath(new URL(f, import.meta.url));
const LAST = here("./.mock-4h-plan.last.json");
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  if (process.argv.includes("--undo")) {
    if (!existsSync(LAST)) throw new Error("Nothing to undo: no previous run recorded.");
    const { versions } = JSON.parse(readFileSync(LAST, "utf8"));
    const res = await client.query("DELETE FROM planning.slot_demand WHERE plan_version_id = ANY($1::uuid[])", [versions.map((v) => v.id)]);
    console.log(`Removed ${res.rowCount} slot quantities from ${versions.map((v) => v.label).join(", ")}.`);
  } else {
    await client.query("BEGIN");
    const { rows: before } = await client.query(`
      SELECT pv.plan_version_id AS id, p.plan_code || ' v' || pv.version_no AS label
      FROM planning.production_plan_version pv JOIN planning.production_plan p ON p.production_plan_id = pv.production_plan_id
      WHERE pv.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM planning.slot_demand sd WHERE sd.plan_version_id = pv.plan_version_id)
      ORDER BY p.horizon_start_date`);
    const res = await client.query(readFileSync(here("./mock-4h-plan.sql"), "utf8"));
    await client.query("COMMIT");
    if (before.length) writeFileSync(LAST, JSON.stringify({ at: new Date().toISOString(), versions: before }, null, 2));
    console.log(before.length
      ? `Added ${res.rowCount} 4-hour slot quantities for ${before.map((v) => v.label).join(", ")}.`
      : "Every active plan version already has 4-hour slot quantities; nothing added.");
  }
} catch (e) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
