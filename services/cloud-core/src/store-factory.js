// EduShield v7.5 — Auto Store & Storage Factory (PostgreSQL RLS + SSL cho Neon/Supabase, mac dinh MemoryRlsStore cuc bo)
import path from "node:path";
import os from "node:os";
import { MemoryRlsStore, PostgresRlsStore } from "./store-rls.js";
import { LocalCasStorage, S3CompatibleStorage } from "./storage-adapter.js";
import { runSqlMigrations } from "./migrate.js";

export async function createConfiguredStore({
  databaseUrl = process.env.DATABASE_URL || "",
  autoMigrate = false,
  sslMode = process.env.DATABASE_SSL || "auto"
} = {}) {
  if (!databaseUrl) {
    return { mode: "memory_rls", store: new MemoryRlsStore(), close: async () => {} };
  }
  const pgMod = await import("pg");
  const Pool = pgMod.Pool || (pgMod.default && pgMod.default.Pool);
  const cleanUrl = String(databaseUrl).trim().replace(/([?&])channel_binding=[^&]*&?/i, "$1").replace(/[?&]$/, "");
  const isLocal = /@(?:localhost|127\.0\.0\.1|postgres)(?::|\/)/i.test(cleanUrl);
  const useSsl = sslMode === "require" || sslMode === "true" || (sslMode === "auto" && !isLocal);
  const pool = new Pool({
    connectionString: cleanUrl,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
    max: Number(process.env.PG_POOL_MAX || 15)
  });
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
  const dir = env.LOCAL_STORAGE_DIR || path.join(os.tmpdir(), "edushield_cas_storage");
  return new LocalCasStorage(dir);
}
