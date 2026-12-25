// EduShield v7.3 — Auto Store & Storage Factory (PostgreSQL RLS khi co DATABASE_URL, mac dinh MemoryRlsStore cuc bo)
import path from "node:path";
import { MemoryRlsStore, PostgresRlsStore } from "./store-rls.js";
import { LocalCasStorage, S3CompatibleStorage } from "./storage-adapter.js";
import { runSqlMigrations } from "./migrate.js";

export async function createConfiguredStore({ databaseUrl = process.env.DATABASE_URL || "", autoMigrate = false } = {}) {
  if (!databaseUrl) {
    return { mode: "memory_rls", store: new MemoryRlsStore(), close: async () => {} };
  }
  const pgMod = await import("pg");
  const Pool = pgMod.Pool || (pgMod.default && pgMod.default.Pool);
  const pool = new Pool({ connectionString: databaseUrl });
  if (autoMigrate) await runSqlMigrations(pool);
  return {
    mode: "postgres_rls",
    store: new PostgresRlsStore(pool),
    pool,
    close: async () => { await pool.end(); }
  };
}

export function createConfiguredStorage(env = process.env) {
  if (env.S3_ENDPOINT && env.S3_BUCKET && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY) {
    return new S3CompatibleStorage({
      endpoint: env.S3_ENDPOINT,
      bucket: env.S3_BUCKET,
      region: env.S3_REGION || "auto",
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY
    });
  }
  const dir = env.LOCAL_STORAGE_DIR || path.resolve(process.cwd(), "_data/cas_storage");
  return new LocalCasStorage(dir);
}