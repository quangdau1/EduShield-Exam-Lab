// EduShield v7.5 — Production Bootstrap (Auto Postgres RLS + Migrations + Gemini AI + S3/R2 CAS + Graceful Shutdown)
import { createConfiguredStore, createConfiguredStorage } from "./store-factory.js";
import { createGeminiRubricProvider } from "./gemini-grader.js";
import { FirebaseAuthBridge } from "./firebase-auth.js";
import { createCloudCoreServer } from "./server.js";

export function parseAllowedOrigins(raw) {
  const s = String(raw || "").trim();
  if (!s || s === "*") return ["*"];
  return s.split(",").map(x => x.trim().replace(/\/+$/, "")).filter(Boolean);
}

export async function bootstrapCloudCore(env = process.env) {
  const databaseUrl = String(env.DATABASE_URL || "").trim();
  const autoMigrate = env.AUTO_MIGRATE !== "false" && Boolean(databaseUrl);
  const storeBundle = await createConfiguredStore({
    databaseUrl,
    autoMigrate,
    sslMode: env.DATABASE_SSL || "auto"
  });

  const storage = createConfiguredStorage(env);
  const storageMode = (env.S3_ENDPOINT && env.S3_BUCKET && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY)
    ? "s3_compatible_cas"
    : "local_disk_cas";

  const hasGemini = Boolean(String(env.GEMINI_API_KEY || "").trim());
  const aiProvider = hasGemini
    ? createGeminiRubricProvider({
        apiKey: env.GEMINI_API_KEY,
        model: env.GEMINI_MODEL || "gemini-2.5-flash"
      })
    : undefined;

  const firebaseProjectId = env.FIREBASE_PROJECT_ID || "edushield-lab";
  const firebaseAuth = new FirebaseAuthBridge({
    projectId: firebaseProjectId,
    rtdbUrl: env.FIREBASE_RTDB_URL || "https://edushield-lab-default-rtdb.asia-southeast1.firebasedatabase.app",
    defaultSchoolId: env.DEFAULT_SCHOOL_ID || "edushield-lab-default",
    defaultAcademicYear: env.DEFAULT_ACADEMIC_YEAR || "2026-2027"
  });

  const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS || "*");
  const runtimeInfo = {
    store_mode: storeBundle.mode,
    storage_mode: storageMode,
    ai_provider: hasGemini ? `gemini:${env.GEMINI_MODEL || "gemini-2.5-flash"}` : "local_deterministic_rubric",
    firebase_project_id: firebaseProjectId,
    cors_restricted: !(allowedOrigins.length === 1 && allowedOrigins[0] === "*")
  };

  const readinessCheck = async () => {
    if (storeBundle.pool) {
      const c = await storeBundle.pool.connect();
      try { await c.query("SELECT 1"); } finally { c.release(); }
    }
    return { ready: true, ...runtimeInfo };
  };

  const server = createCloudCoreServer({
    store: storeBundle.store,
    jwtSecret: env.JWT_SECRET || "dev-edushield-v7-jwt-secret",
    masterKey: env.KMS_MASTER_KEY || "dev-edushield-v7-master-kms-key-32b",
    aiProvider,
    storage,
    firebaseAuth,
    allowedOrigins,
    runtimeInfo,
    readinessCheck
  });

  return {
    server,
    runtimeInfo,
    close: async () => {
      await new Promise(r => server.close(r));
      await storeBundle.close();
    }
  };
}