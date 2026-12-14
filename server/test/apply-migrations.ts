import { env } from "cloudflare:workers";

// One batch, without the d1_migrations bookkeeping: this file runs once per test file, and
// applyD1Migrations spent over a second on each one.
// No test reads d1_migrations, so nothing misses the table.
const db = (env as any).DB as D1Database;
const migrations = (env as any).TEST_MIGRATIONS as { queries: string[] }[];
await db.batch(migrations.flatMap((m) => m.queries).map((q) => db.prepare(q)));
