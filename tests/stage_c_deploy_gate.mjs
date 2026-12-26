import fs from "node:fs";
import path from "node:path";
import { bootstrapCloudCore } from "../services/cloud-core/src/bootstrap.js";

const root = process.cwd();
let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { console.log("  [PASS] " + name); passed++; }
  else { console.error("  [FAIL] " + name + (detail ? " -> " + detail : "")); failed++; }
}

console.log("=== CONG 12: STAGE C MANAGED CLOUD READINESS, CORS & DEPLOY BLUEPRINT GATE (v7.5) ===");

const app = await bootstrapCloudCore({
  NODE_ENV: "production",
  JWT_SECRET: "super-secret-jwt-should-not-leak",
  KMS_MASTER_KEY: "super-secret-kms-should-not-leak",
  GEMINI_API_KEY: "fake-gemini-key-should-not-leak",
  GEMINI_MODEL: "gemini-2.5-flash",
  FIREBASE_PROJECT_ID: "edushield-lab",
  ALLOWED_ORIGINS: "https://edushield-exam-edu.web.app,https://edushield-exam-edu.firebaseapp.com"
});
await new Promise(r => app.server.listen(0, "127.0.0.1", r));
const baseUrl = `http://127.0.0.1:${app.server.address().port}`;

try {
  const rHealth = await fetch(baseUrl + "/v1/health", { headers: { Origin: "https://edushield-exam-edu.web.app" } });
  const healthTxt = await rHealth.text();
  const healthJson = JSON.parse(healthTxt);
  const rReady = await fetch(baseUrl + "/v1/ready");
  const readyJson = await rReady.json();

  const noSecretLeak = !healthTxt.includes("should-not-leak");
  check(
    "D1: bootstrapCloudCore() + /v1/health & /v1/ready (telemetry day du, kich hoat Gemini provider, 0 ro ri secret)",
    rHealth.status === 200 && rReady.status === 200 && readyJson.ready === true &&
    healthJson.version === "7.5.0" && healthJson.ai_provider === "gemini:gemini-2.5-flash" &&
    healthJson.cors_restricted === true && noSecretLeak,
    JSON.stringify({ healthJson, readyJson, noSecretLeak })
  );

  const rAllow = await fetch(baseUrl + "/v1/health", { method: "OPTIONS", headers: { Origin: "https://edushield-exam-edu.firebaseapp.com" } });
  const rDeny  = await fetch(baseUrl + "/v1/health", { method: "OPTIONS", headers: { Origin: "https://evil-attacker.example" } });
  const hAllow = rAllow.headers.get("access-control-allow-origin");
  const hDeny  = rDeny.headers.get("access-control-allow-origin");
  check(
    "D2: CORS Production ALLOWED_ORIGINS (cho phep edushield-exam-edu.firebaseapp.com, KHONG phan chieu evil-attacker.example)",
    rAllow.status === 204 && hAllow === "https://edushield-exam-edu.firebaseapp.com" && hDeny !== "https://evil-attacker.example" && hDeny !== "*",
    JSON.stringify({ hAllow, hDeny })
  );
} finally {
  await app.close();
}

{
  const bundle = fs.readFileSync(path.join(root, "deploy/managed-cloud/sql_bundle_all.sql"), "utf8");
  const mustTables = [
    "tenants", "qbank_meta", "qbank_content", "qbank_keys", "exam_vaults", "exam_sessions", "submissions", "audit_logs",
    "essay_answers", "scan_batches", "grading_anchors", "essay_grading_jobs",
    "tenant_registry", "stimuli", "parametric_templates", "campus_relays", "relay_sync_batches"
  ];
  const allTablesOk = mustTables.every(t => bundle.includes(`CREATE TABLE IF NOT EXISTS ${t}`));
  const hasSeedAndRls = bundle.includes("EDUSHIELD_LAB") && bundle.includes("FORCE ROW LEVEL SECURITY") && bundle.includes("es_deny_audit_mutation");
  check(
    "D3: sql_bundle_all.sql gop du 17 bang (001+002+003), FORCE ROW LEVEL SECURITY, trigger audit & seed truong Pilot",
    allTablesOk && hasSeedAndRls
  );
}

{
  const rYaml = fs.readFileSync(path.join(root, "render.yaml"), "utf8");
  const gha   = fs.readFileSync(path.join(root, ".github/workflows/deploy-cloud-run.yml"), "utf8");
  const df    = fs.readFileSync(path.join(root, "services/cloud-core/Dockerfile"), "utf8");
  const pkg   = JSON.parse(fs.readFileSync(path.join(root, "services/cloud-core/package.json"), "utf8"));
  check(
    "D4: Blueprint Managed Cloud (render.yaml Singapore, deploy-cloud-run.yml asia-southeast1, Dockerfile npm install, package.json co pg)",
    rYaml.includes("region: singapore") && rYaml.includes("/v1/health") &&
    gha.includes("asia-southeast1") && gha.includes("deploy-cloudrun@v2") &&
    df.includes("npm install --omit=dev") && Boolean(pkg.dependencies && pkg.dependencies.pg)
  );
}

{
  const hasHtml = fs.existsSync(path.join(root, "hosting_public/portal/trungtam-v7.html"));
  const hasCfg  = fs.existsSync(path.join(root, "hosting_public/portal/shared/v7-config.js"));
  const hasCli  = fs.existsSync(path.join(root, "hosting_public/portal/shared/cloud-core-client.js"));
  const cliTxt  = hasCli ? fs.readFileSync(path.join(root, "hosting_public/portal/shared/cloud-core-client.js"), "utf8") : "";
  check(
    "D5: Go-Live Frontend hosting_public du portal/trungtam-v7.html, v7-config.js & cloud-core-client.js",
    hasHtml && hasCfg && hasCli && cliTxt.includes("./v7-config.js")
  );
}

console.log(`\n=== KET QUA CONG 12 (STAGE C MANAGED CLOUD): ${passed} PASS / ${failed} FAIL ===`);
if (failed > 0) process.exit(1);