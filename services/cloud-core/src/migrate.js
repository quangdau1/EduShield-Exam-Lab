// EduShield v7.3 — Idempotent PostgreSQL Migration Runner (001 -> 002 -> 003)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SQL_DIR = path.resolve(__dirname, "../sql");

export function listSqlMigrations(sqlDir = SQL_DIR) {
  return fs.readdirSync(sqlDir)
    .filter(f => /^\d+_.*\.sql$/i.test(f))
    .sort()
    .map(name => ({
      name,
      fullPath: path.join(sqlDir, name),
      sql: fs.readFileSync(path.join(sqlDir, name), "utf8")
    }));
}

export async function runSqlMigrations(pgPool, sqlDir = SQL_DIR) {
  const client = await pgPool.connect();
  const applied = [];
  const skipped = [];
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        migration_name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
    const existingRes = await client.query("SELECT migration_name FROM schema_migrations");
    const doneSet = new Set((existingRes.rows || []).map(r => r.migration_name));

    for (const mig of listSqlMigrations(sqlDir)) {
      if (doneSet.has(mig.name)) {
        skipped.push(mig.name);
        continue;
      }
      await client.query("BEGIN");
      try {
        await client.query(mig.sql);
        await client.query("INSERT INTO schema_migrations (migration_name) VALUES ($1)", [mig.name]);
        await client.query("COMMIT");
        applied.push(mig.name);
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      }
    }
    return { applied, skipped };
  } finally {
    client.release();
  }
}