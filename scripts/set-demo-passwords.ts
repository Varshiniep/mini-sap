// Gives every mock user a real bcrypt password so the demo can log in.
// The V5.1 mock data ships with password_hash = 'mock-hash', which can never
// match. This changes DATA only (security.app_user.password_hash), not schema.
//
//   npm run db:demo-passwords            -> password "Demo@1234" for all mock users
//   DEMO_PASSWORD=... npm run db:demo-passwords
import "dotenv/config";
import bcrypt from "bcryptjs";
import { Client } from "pg";

async function main() {
  const password = process.env.DEMO_PASSWORD ?? "Demo@1234";
  const hash = await bcrypt.hash(password, 10);
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const res = await db.query(
    `UPDATE security.app_user
        SET password_hash = $1, failed_login_count = 0,
            account_status = CASE WHEN account_status = 'LOCKED' THEN 'ACTIVE' ELSE account_status END,
            updated_at = now()
      WHERE password_hash IS NULL OR password_hash NOT LIKE '$2%' OR $2::boolean`,
    [hash, process.env.RESET_ALL === "1"],
  );
  console.log(`Set demo password for ${res.rowCount} user(s).`);
  await db.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
