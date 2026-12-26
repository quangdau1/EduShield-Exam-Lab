import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { FirebaseAuthBridge, mapFirebaseProfileToCloudScopes } from "../services/cloud-core/src/firebase-auth.js";
import { PostgresRlsStore, MemoryRlsStore } from "../services/cloud-core/src/store-rls.js";
import { runSqlMigrations } from "../services/cloud-core/src/migrate.js";
import { createGeminiRubricProvider } from "../services/cloud-core/src/gemini-grader.js";
import { LocalCasStorage, S3CompatibleStorage } from "../services/cloud-core/src/storage-adapter.js";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt, canonicalJson, sha256Hex } from "../services/cloud-core/src/crypto.js";

const root = process.cwd();
const schemaSrc = fs.readFileSync(path.join(root, "packages/core/schema-v2.js"), "utf8");
const mVer = schemaSrc.match(/SCHEMA_VERSION\s*=\s*"([^"]+)"/);
const SCHEMA_VERSION = mVer ? mVer[1] : "espkg-v2";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { console.log("  [PASS] " + name); passed++; }
  else { console.error("  [FAIL] " + name + (detail ? " -> " + detail : "")); failed++; }
}

function b64u(bufOrStr) {
  const b = Buffer.isBuffer(bufOrStr) ? bufOrStr : Buffer.from(String(bufOrStr), "utf8");
  return b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function signFakeFirebaseRs256(claims, privateKeyPem, kid = "kid_test_1") {
  const h = b64u(JSON.stringify({ alg: "RS256", typ: "JWT", kid }));
  const b = b64u(JSON.stringify(claims));
  const sig = crypto.sign("RSA-SHA256", Buffer.from(`${h}.${b}`, "utf8"), privateKeyPem);
  return `${h}.${b}.${b64u(sig)}`;
}

console.log("=== CONG 10: STAGE A ADAPTERS (POSTGRES RLS • FIREBASE RS256 • GEMINI AI • CAS/S3) ===");

// A1: Firebase Auth RS256 -> Cloud Core JWT & RBAC mapping
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" }
});
const nowSec = Math.floor(Date.now() / 1000);
const profilesDb = {
  uid_gv_toan: {
    email: "toan8@school.edu.vn",
    name: "Cô Hoa",
    school_id: "sch_HN_01",
    disabled: false,
    roles: { dept_head: true, subject_teacher: true, homeroom_teacher: true },
    scopes: { subjects: { TOAN: true }, classes: { "8A": true }, teaching_assignments: { "8A": { TOAN: ["core"] }, "8B": { TOAN: ["core"] } } }
  },
  uid_disabled: {
    email: "locked@school.edu.vn",
    disabled: true,
    roles: { subject_teacher: true },
    scopes: { subjects: { TOAN: true } }
  }
};
const fbBridge = new FirebaseAuthBridge({
  projectId: "edushield-lab",
  certProvider: async () => ({ kid_test_1: publicKey }),
  profileLoader: async (uid) => profilesDb[uid] || null
});

const validFbTok = signFakeFirebaseRs256({ aud: "edushield-lab", iss: "https://securetoken.google.com/edushield-lab", sub: "uid_gv_toan", email: "toan8@school.edu.vn", iat: nowSec - 10, exp: nowSec + 3600 }, privateKey);
const badAudTok  = signFakeFirebaseRs256({ aud: "wrong-project", iss: "https://securetoken.google.com/edushield-lab", sub: "uid_gv_toan", iat: nowSec - 10, exp: nowSec + 3600 }, privateKey);
const expTok     = signFakeFirebaseRs256({ aud: "edushield-lab", iss: "https://securetoken.google.com/edushield-lab", sub: "uid_gv_toan", iat: nowSec - 7200, exp: nowSec - 60 }, privateKey);
const disTok     = signFakeFirebaseRs256({ aud: "edushield-lab", iss: "https://securetoken.google.com/edushield-lab", sub: "uid_disabled", iat: nowSec - 10, exp: nowSec + 3600 }, privateKey);
const tamperedTok = validFbTok.slice(0, -4) + "AAAA";

const exOk = await fbBridge.exchangeToCloudClaims(validFbTok);
let badAudRej = false, expRej = false, tamperRej = false, disRej = false;
try { await fbBridge.exchangeToCloudClaims(badAudTok); } catch (e) { badAudRej = e.status === 401; }
try { await fbBridge.exchangeToCloudClaims(expTok); } catch (e) { expRej = e.status === 401; }
try { await fbBridge.exchangeToCloudClaims(tamperedTok); } catch (e) { tamperRej = e.status === 401; }
try { await fbBridge.exchangeToCloudClaims(disTok); } catch (e) { disRej = e.status === 403; }

check(
  "A1: Firebase RS256 -> Cloud Core JWT (xac thuc chu ky that, anh xa du dept_lead/subject:TOAN/homeroom:8A, chan sai aud/het han/gia chu ky/disabled)",
  exOk.school_id === "sch_HN_01" &&
  exOk.scopes.includes("dept_lead") && exOk.scopes.includes("homeroom") &&
  exOk.scopes.some(s => typeof s === "object" && s.type === "subject" && s.target === "TOAN") &&
  exOk.scopes.some(s => typeof s === "object" && s.type === "homeroom_class" && s.target === "8A") &&
  badAudRej && expRej && tamperRej && disRej,
  JSON.stringify({ exOk, badAudRej, expRej, tamperRej, disRej })
);

// A2: PostgresRlsStore Transaction & set_config Audit + Idempotent SQL Migrations (001->002->003)
{
  const executed = [];
  const appliedMigs = new Set();
  const mockPool = {
    async connect() {
      return {
        async query(sql, params = []) {
          const s = String(sql || "").trim();
          executed.push({ sql: s, params });
          if (s.startsWith("SELECT migration_name FROM schema_migrations")) {
            return { rows: [...appliedMigs].map(m => ({ migration_name: m })) };
          }
          if (s.startsWith("INSERT INTO schema_migrations")) {
            appliedMigs.add(params[0]);
            return { rows: [] };
          }
          return { rows: [] };
        },
        release() {}
      };
    }
  };

  const mig1 = await runSqlMigrations(mockPool);
  const mig2 = await runSqlMigrations(mockPool);

  executed.length = 0;
  const pgStore = new PostgresRlsStore(mockPool);
  const ctxA = { school_id: "11111111-1111-1111-1111-111111111111", uid: "22222222-2222-2222-2222-222222222222" };
  await pgStore.insertSplitQuestion(ctxA, {
    meta: { grade: 8, subject_code: "TOAN", q_type: "mc", precheck_sha256: "a".repeat(64) },
    content: { stem_html: "Test" },
    keys: { answer_payload: { correct_index: 0 } }
  });
  await pgStore.listQbankMeta(ctxA, { grade: 8, subject_code: "TOAN" });
  await pgStore.saveGradingJob(ctxA, { vault_id: "v1", phach_id: "PH-1", question_id: "q1", tier_used: "T2_RUBRIC_AI", route_state: "ONE_TAP_APPROVE_READY", priority_rank: 3, confidence: 0.94, ai_score: 1.5, final_score: null });

  const sqlSeq = executed.map(x => x.sql);
  const setConfigCalls = executed.filter(x => x.sql.includes("set_config('app.current_school_id'"));
  const insertedAll3 = sqlSeq.some(x => x.includes("INSERT INTO qbank_meta")) &&
    sqlSeq.some(x => x.includes("INSERT INTO qbank_content")) &&
    sqlSeq.some(x => x.includes("INSERT INTO qbank_keys"));

  check(
    "A2: PostgresRlsStore (3/3 tx deu BEGIN->set_config(app.current_school_id)->SQL->COMMIT, Split-Node 3 bang) & migrate.js (chay du 001->002->003 & idempotent)",
    mig1.applied.length >= 3 && mig2.applied.length === 0 && mig2.skipped.length === mig1.applied.length &&
    setConfigCalls.length === 3 && setConfigCalls.every(x => x.params[0] === ctxA.school_id) && insertedAll3,
    JSON.stringify({ mig1, mig2, setCfg: setConfigCalls.length, insertedAll3 })
  );
}

// A3: Gemini AI Grader Adapter (Multimodal + 3 Anchors + Retry 503 + Safe Manual Fallback khi mat mang)
{
  let calls = 0;
  let capturedBody = null;
  const mockGeminiFetch = async (url, init) => {
    calls++;
    capturedBody = JSON.parse(init.body);
    if (calls === 1) return { ok: false, status: 503, async json() { return {}; } };
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  prompt_injection_detected: false,
                  confidence: 0.93,
                  criteria_scores: [
                    { criterion_id: "c1", score: 0.5, max: 0.5, evidence: "Lập đúng hệ thức" },
                    { criterion_id: "c2", score: 0.5, max: 0.5, evidence: "Giải đúng x = 5" }
                  ],
                  overall_comment: "Trình bày rõ ràng."
                })
              }]
            }
          }]
        };
      }
    };
  };

  const rubric = { max_pts: 1.0, criteria: [{ id: "c1", label: "Lập PT", max_pts: 0.5 }, { id: "c2", label: "Giải PT", max_pts: 0.5 }] };
  const anchors = [
    { sample_answer_text: "Bài tốt", teacher_score: 1.0, max_score: 1.0 },
    { sample_answer_text: "Bài TB", teacher_score: 0.5, max_score: 1.0 },
    { sample_answer_text: "Bài yếu", teacher_score: 0.0, max_score: 1.0 }
  ];
  const gemOk = createGeminiRubricProvider({ apiKey: "fake-key", fetchFn: mockGeminiFetch, maxRetries: 2 });
  const rOk = await gemOk({
    answerText: "Ta có 2x = 10 => x = 5",
    rubric,
    visualQuality: { minBlur: 0.95, hasImages: true },
    anchors,
    images: [{ mime_type: "image/jpeg", base64: Buffer.from("fake-jpg").toString("base64") }]
  });

  const gemOffline = createGeminiRubricProvider({
    apiKey: "fake-key",
    fetchFn: async () => { throw new Error("ECONNREFUSED_OFFLINE"); },
    maxRetries: 1
  });
  const rOff = await gemOffline({ answerText: "x = 5", rubric, visualQuality: { minBlur: 1, hasImages: false } });

  const promptSent = capturedBody?.contents?.[0]?.parts?.[0]?.text || "";
  const imgPart = capturedBody?.contents?.[0]?.parts?.[1];
  check(
    "A3: Gemini Adapter (retry 503->200, gui anh inline_data + 3 bai mau neo + rao chan anti-injection, cham 1.0d; mat mang ha cap an toan fallback_manual)",
    calls === 2 && rOk.raw_score === 1.0 && rOk.confidence === 0.93 && rOk.anchors_embedded === 3 &&
    promptSent.includes("<STUDENT_SUBMISSION_UNTRUSTED>") && promptSent.includes("BÀI MẪU NEO") &&
    Boolean(imgPart && imgPart.inline_data && imgPart.inline_data.mime_type === "image/jpeg") &&
    rOff.fallback_manual === true && rOff.confidence === 0,
    JSON.stringify({ calls, rOk, rOff })
  );
}

// A4: Object Storage CAS (Local + S3/R2 SigV4) — chong trung SHA-256 & chan doc cheo truong / path traversal
{
  const tmpDir = path.join(root, "_backups/_tmp_cas_gate10");
  fs.rmSync(tmpDir, { recursive: true, force: true });
  const localCas = new LocalCasStorage(tmpDir);
  const imgBytes = Buffer.from("edushield-image-payload-v73");
  const p1 = await localCas.putObject({ schoolId: "sch_A", content: imgBytes, contentType: "image/png", category: "exam_assets" });
  const p2 = await localCas.putObject({ schoolId: "sch_A", content: imgBytes, contentType: "image/png", category: "exam_assets" });
  const gA = await localCas.getObject({ schoolId: "sch_A", key: p1.key });

  let crossBlocked = false, travBlocked = false;
  try { await localCas.getObject({ schoolId: "sch_B", key: p1.key }); } catch (e) { crossBlocked = e.status === 403; }
  try { await localCas.getObject({ schoolId: "sch_A", key: "sch_A/../sch_B/secret.png" }); } catch (e) { travBlocked = e.status === 403; }

  // Gia lap may chu S3/R2 cuc bo xac nhan header AWS4-HMAC-SHA256
  const s3Mem = new Map();
  let sigV4Seen = false;
  const s3Srv = http.createServer(async (req, res) => {
    const auth = String(req.headers.authorization || "");
    if (auth.startsWith("AWS4-HMAC-SHA256 Credential=AK_DEMO/")) sigV4Seen = true;
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (req.method === "PUT") {
      s3Mem.set(req.url, { buf: Buffer.concat(chunks), ct: req.headers["content-type"] });
      res.writeHead(200); return res.end();
    }
    if (req.method === "GET") {
      const hit = s3Mem.get(req.url);
      if (!hit) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "Content-Type": hit.ct || "application/octet-stream" });
      return res.end(hit.buf);
    }
    res.writeHead(405); res.end();
  });
  await new Promise(r => s3Srv.listen(0, "127.0.0.1", r));
  try {
    const s3 = new S3CompatibleStorage({
      endpoint: `http://127.0.0.1:${s3Srv.address().port}`,
      bucket: "es-media",
      region: "auto",
      accessKeyId: "AK_DEMO",
      secretAccessKey: "SK_DEMO"
    });
    const sp = await s3.putObject({ schoolId: "sch_A", content: imgBytes, contentType: "image/png" });
    const sg = await s3.getObject({ schoolId: "sch_A", key: sp.key });
    check(
      "A4: CAS Storage (Local chong trung SHA-256, chan cheo truong 403 & path traversal; S3/R2 ky AWS4-HMAC-SHA256 PUT/GET thanh cong)",
      p1.deduplicated === false && p2.deduplicated === true && gA.content.equals(imgBytes) &&
      crossBlocked && travBlocked && sigV4Seen && sg && sg.content.equals(imgBytes),
      JSON.stringify({ d1: p1.deduplicated, d2: p2.deduplicated, crossBlocked, travBlocked, sigV4Seen })
    );
  } finally {
    s3Srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// A5: End-to-End Server tich hop Chang A (Exchange Firebase Token -> Upload CAS -> Chan Truong B doc CAS -> Async Gemini Fallback)
{
  const tmpCasDir = path.join(root, "_backups/_tmp_cas_e2e_gate10");
  fs.rmSync(tmpCasDir, { recursive: true, force: true });
  const JWT_SECRET = "gate10-jwt-secret";
  const store = new MemoryRlsStore();
  const offlineGem = createGeminiRubricProvider({ apiKey: "k", fetchFn: async () => { throw new Error("NET_DOWN"); }, maxRetries: 0 });
  const srv = createCloudCoreServer({
    store,
    jwtSecret: JWT_SECRET,
    firebaseAuth: fbBridge,
    storage: new LocalCasStorage(tmpCasDir),
    aiProvider: offlineGem
  });
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  const jfetch = async (m, u, tok, body = null) => {
    const h = {};
    if (tok) h["Authorization"] = `Bearer ${tok}`;
    if (body !== null) h["Content-Type"] = "application/json";
    const r = await fetch(baseUrl + u, { method: m, headers: h, body: body !== null ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, json, text };
  };

  try {
    // 1. Doi Firebase ID Token -> Cloud Core JWT
    const rEx = await jfetch("POST", "/v1/auth/exchange-firebase", null, { firebase_id_token: validFbTok });
    const jwtA = rEx.json.access_token;
    const jwtB = signJwt({ uid: "uB", school_id: "sch_OTHER", scopes: ["school_admin"] }, JWT_SECRET);

    // 2. Upload anh CAS bang JWT vua doi -> doc lai bang JWT A (200), doc bang JWT B (403)
    const rUp = await jfetch("POST", "/v1/storage/assets", jwtA, {
      content_type: "image/png",
      category: "scan_pages",
      data_base64: Buffer.from("png-bytes-test").toString("base64")
    });
    const rGetA = await jfetch("GET", `/v1/storage/assets/${encodeURIComponent(rUp.json.key)}`, jwtA);
    const rGetB = await jfetch("GET", `/v1/storage/assets/${encodeURIComponent(rUp.json.key)}`, jwtB);

    // 3. Chay cham tu luan khi Gemini mat mang -> ha cap PRIORITY_MANUAL_GRADING (khong crash!)
    const pkg = {
      schema_version: SCHEMA_VERSION, rule_pack_version: "3.1.0", katex_version: "0.16.11", katex_precompiled: false,
      file_name: "e2e.docx", created_at: new Date().toISOString(), meta: { grade: 8, subject_code: "TOAN" },
      audit_summary: { total: 1, passed_count: 1, failed_count: 0, warn_count: 0, math_count: 0, asset_count: 0, audit_passed: true },
      assets: {},
      items: [{ type: "essay", level: "VD", stem_html: "Giải bài toán", hdg: "Ý 1: 1đ", max_pts: 1.0, audit: { ok: true, needs_review: false, math_count: 0, issues: [] } }]
    };
    pkg.integrity_sha256 = sha256Hex(canonicalJson(pkg));
    await jfetch("POST", "/v1/qbank/import-espkg", jwtA, { espkg: pkg, grade: 8, subject_code: "TOAN", pool_visibility: "open_practice" });
    const rV = await jfetch("POST", "/v1/vaults/assemble", jwtA, {
      title: "Test Fallback", scope_id: "school", visibility_mode: "STRICT_BLIND", shift_count: 1, codes_per_shift: 1, include_reserve: false,
      cells: [{ grade: 8, subject_code: "TOAN", q_type: "essay", bloom: "VD", count: 1 }]
    });
    const vid = rV.json.vault_id;
    await jfetch("POST", `/v1/vaults/${vid}/release-shift`, jwtA, { shift_no: 1 });
    const rStart = await jfetch("POST", "/v1/sessions/start", jwtA, { vault_id: vid, shift_no: 1, student_sbd: "8A01", class_id: "8A" });
    const qid = rStart.json.questions[0].question_id;
    await jfetch("POST", `/v1/sessions/${rStart.json.session_id}/submit`, jwtA, {
      lease_id: rStart.json.lease_id, answers: {}, essay_answers: { [qid]: { typed_content: { body: "Bài làm tự luận" } } }
    });
    await jfetch("POST", "/v1/grading/run-queue", jwtA, { vault_id: vid });
    const rQ = await jfetch("GET", `/v1/grading/queue?vault_id=${vid}`, jwtA);
    const job0 = rQ.json.items && rQ.json.items[0];

    check(
      "A5: E2E Chang A (POST /v1/auth/exchange-firebase -> CAS upload/get 200 & chan Truong B 403 -> Gemini mat mang ha cap PRIORITY_MANUAL_GRADING an toan)",
      rEx.status === 200 && Boolean(jwtA) && rUp.status === 201 && rGetA.status === 200 && rGetB.status === 403 &&
      job0 && job0.tier_used === "T3_MANUAL" && job0.route_state === "PRIORITY_MANUAL_GRADING",
      JSON.stringify({ ex: rEx.status, up: rUp.status, getA: rGetA.status, getB: rGetB.status, job0 })
    );
  } finally {
    srv.close();
    fs.rmSync(tmpCasDir, { recursive: true, force: true });
  }
}

console.log(`\n=== KET QUA CONG 10 (STAGE A ADAPTERS): ${passed} PASS / ${failed} FAIL ===`);
if (failed > 0) process.exit(1);