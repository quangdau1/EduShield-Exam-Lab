// EduShield v8.5 - Phase 2 Extended Audit & Live Feature Verification
// Khong sua ma nguon he thong. Mo xe 290 cau Toan RTDB + Relay + Break-Glass + Essay/Blind Grading + Scope Ceiling + Analytics.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = process.cwd();
const cfgPath = process.env.EDUSHIELD_ACCOUNTS_FILE || path.join(ROOT, "_backups", "accounts.local.json");
const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, "utf8")) : {};

const SITE_URL = (process.env.EDUSHIELD_SITE_URL || cfg.siteUrl || "https://edushield-exam-edu.web.app").replace(/\/+$/, "");
const CLOUD_URL = (process.env.EDUSHIELD_CLOUD_URL || cfg.cloudUrl || "https://edushield-cloud-core.onrender.com").replace(/\/+$/, "");
const RTDB_URL = (process.env.FIREBASE_RTDB_URL || "https://edushield-lab-default-rtdb.asia-southeast1.firebasedatabase.app").replace(/\/+$/, "");
const API_KEY = String(process.env.FIREBASE_WEB_API_KEY || cfg.firebaseApiKey || "").trim();

const adminEmail = String(process.env.EDUSHIELD_SUPER_ADMIN_EMAIL || cfg.accounts?.super_admin?.email || "quangdau10011977@gmail.com").trim();
const adminPassword = String(process.env.EDUSHIELD_SUPER_ADMIN_PASSWORD || cfg.accounts?.super_admin?.password || "").trim();

if (!API_KEY || API_KEY.includes("THAY_BANG")) {
  console.error("[FAIL] Thieu firebaseApiKey trong _backups/accounts.local.json");
  process.exit(2);
}
if (!adminPassword || adminPassword === "CHANGE_ME") {
  console.error("[FAIL] Thieu mat khau super_admin.");
  process.exit(2);
}

const runId = crypto.randomBytes(3).toString("hex").toLowerCase();
const runTag = "E2E_P2_" + runId.toUpperCase();
const stats = { pass: 0, fail: 0, warn: 0 };

function pass(step, msg) { stats.pass++; console.log(`[PASS] ${step} - ${msg}`); }
function warn(step, msg) { stats.warn++; console.log(`[WARN] ${step} - ${msg}`); }
function fail(step, msg) { stats.fail++; console.log(`[FAIL] ${step} - ${msg}`); }
function expect(cond, step, okMsg, failMsg) {
  if (cond) pass(step, okMsg);
  else fail(step, failMsg);
}

async function fbAuth(endpoint, payload) {
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:${endpoint}?key=${encodeURIComponent(API_KEY)}`;
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(25000)
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

async function rtdbReq(method, relPath, idToken, body = null) {
  const url = `${RTDB_URL}/${relPath.replace(/^\/+/, "")}.json?auth=${encodeURIComponent(idToken)}`;
  const r = await fetch(url, {
    method,
    headers: body !== null ? { "Content-Type": "application/json" } : {},
    body: body !== null ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(35000)
  });
  const txt = await r.text();
  let json = null;
  try { json = txt ? JSON.parse(txt) : null; } catch {}
  return { ok: r.ok, status: r.status, json, txt };
}

async function exchangeJwt(idToken) {
  const r = await fetch(`${CLOUD_URL}/v1/auth/exchange-firebase`, {
    method: "POST",
    headers: { Origin: SITE_URL, "Content-Type": "application/json" },
    body: JSON.stringify({ firebase_id_token: idToken }),
    signal: AbortSignal.timeout(45000)
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

async function api(jwt, method, ep, body = null) {
  const headers = { Origin: SITE_URL };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  if (body !== null) headers["Content-Type"] = "application/json";
  const r = await fetch(`${CLOUD_URL}${ep}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(45000)
  });
  const txt = await r.text();
  let json = null;
  try { json = txt ? JSON.parse(txt) : null; } catch {}
  return { ok: r.ok, status: r.status, json, txt };
}

function stripHtml(str) {
  return String(str || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

const createdTempUsers = [];
let adminIdToken = null;
let adminUid = null;
let adminJwt = null;
let adminSchoolId = null;

try {
  console.log(`\n================ KIEM THU MO RONG GIAI DOAN 2 (${runTag}) ================`);

  // -------------------------------------------------------------------------
  // 1. DANG NHAP SUPER ADMIN & MO XE CHI TIET 290 CAU TOAN TREN RTDB
  // -------------------------------------------------------------------------
  console.log("\n--- 1. DANG NHAP SUPER ADMIN & KIEM KE CHI TIET KHO TOAN 8 TREN RTDB ---");
  const fbAdmin = await fbAuth("signInWithPassword", { email: adminEmail, password: adminPassword, returnSecureToken: true });
  if (!fbAdmin.ok || !fbAdmin.data.idToken) {
    fail("AUTH_SUPER_ADMIN", `Firebase signIn loi (${fbAdmin.status}): ${fbAdmin.data?.error?.message || "unknown"}`);
    process.exit(1);
  }
  adminIdToken = fbAdmin.data.idToken;
  adminUid = fbAdmin.data.localId;
  const exAdmin = await exchangeJwt(adminIdToken);
  if (!exAdmin.ok || !exAdmin.data.access_token) {
    fail("EXCHANGE_SUPER_ADMIN", `HTTP ${exAdmin.status}`);
    process.exit(1);
  }
  adminJwt = exAdmin.data.access_token;
  adminSchoolId = exAdmin.data.claims?.school_id || "";
  pass("AUTH_SUPER_ADMIN", `${adminEmail} | school=${adminSchoolId}`);

  const adminProfile = await rtdbReq("GET", `mobile_users/${adminUid}`, adminIdToken);
  const rtdbSchoolId = adminProfile.json?.school_id || adminSchoolId;

  const mathCoreRes = await rtdbReq("GET", "mobile_qbank/8/TOAN/core", adminIdToken);
  if (mathCoreRes.ok && mathCoreRes.json) {
    const rawEntries = Object.entries(mathCoreRes.json).filter(([k, v]) => k !== "__meta_taxonomy" && v && typeof v === "object" && !v.is_meta);
    const byTier = {};
    const byStatus = {};
    const byType = {};
    const byFolder = {};
    const byBatch = new Set();
    const stemMap = new Map();
    let activeNonArchived = 0;

    for (const [qid, q] of rawEntries) {
      const tier = q.tier === "school" ? "school (Kho Toan truong)" : `group (Kho To / ${q.tier || "mac dinh"})`;
      const st = String(q.status || "draft").toLowerCase();
      const tp = String(q.type || q.q_type || "mc").toLowerCase();
      const folder = Array.isArray(q.folder_path) && q.folder_path.length ? q.folder_path.join(" > ") : (q.topic || "(Chua phan thu muc)");

      byTier[tier] = (byTier[tier] || 0) + 1;
      byStatus[st] = (byStatus[st] || 0) + 1;
      byType[tp] = (byType[tp] || 0) + 1;
      byFolder[folder] = (byFolder[folder] || 0) + 1;
      if (q.batch_id) byBatch.add(String(q.batch_id));
      if (st !== "archived") activeNonArchived++;

      const normStem = stripHtml(q.stem_html || q.stem || q.question || "").toLowerCase();
      if (normStem) {
        if (!stemMap.has(normStem)) stemMap.set(normStem, []);
        stemMap.get(normStem).push({ qid, tier: q.tier || "group", status: st, folder });
      }
    }

    const uniqueStems = stemMap.size;
    const dupGroups = [...stemMap.entries()].filter(([, arr]) => arr.length > 1);
    const dupExtraRecords = rawEntries.length - uniqueStems;

    pass("AUDIT_RTDB_TOAN8", `Tong ban ghi: ${rawEntries.length} | Chua luu tru: ${activeNonArchived} | Noi dung duy nhat: ${uniqueStems} | Ban ghi trung lap: ${dupExtraRecords} (trong ${dupGroups.length} nhom) | So dot nap (batch): ${byBatch.size}`);
    console.log("   [PHAN BO TANG KHO]   :", JSON.stringify(byTier));
    console.log("   [PHAN BO TRANG THAI] :", JSON.stringify(byStatus));
    console.log("   [PHAN BO DANG CAU]   :", JSON.stringify(byType));
    console.log("   [PHAN BO THU MUC TOP]:");
    Object.entries(byFolder).sort((a, b) => b[1] - a[1]).slice(0, 8).forEach(([f, c]) => {
      console.log(`          - ${f}: ${c} cau`);
    });
    if (dupGroups.length > 0) {
      console.log("   [VI DU TRUNG NOI DUNG (2 nhom dau)]:");
      for (const [stem, arr] of dupGroups.slice(0, 2)) {
        console.log(`          * (${arr.length} ban: ${arr.map(x => `${x.tier}/${x.status}`).join(", ")}) -> "${stem.slice(0, 95)}..."`);
      }
    }
  } else {
    fail("AUDIT_RTDB_TOAN8", `Khong doc duoc mobile_qbank/8/TOAN/core (HTTP ${mathCoreRes.status})`);
  }

  // -------------------------------------------------------------------------
  // 2. TAO 4 TAI KHOAN DIEN TAP (TTCM TOAN, GIAM THI, GVCN 8B DAY VAN, GVBM TOAN)
  // -------------------------------------------------------------------------
  console.log("\n--- 2. TAO TAI KHOAN DIEN TAP CHO GIAI DOAN 2 ---");
  const roleSpecs = [
    {
      key: "ttcm",
      email: `e2e.p2.ttcm.${runId}@edushield-test.local`,
      roles: { dept_head: true, subject_teacher: true, proctor: true },
      scopes: { subjects: { TOAN: true } }
    },
    {
      key: "giamthi",
      email: `e2e.p2.gt.${runId}@edushield-test.local`,
      roles: { proctor: true },
      scopes: {}
    },
    {
      key: "gvcn_van",
      email: `e2e.p2.gvcnvan.${runId}@edushield-test.local`,
      roles: { homeroom_teacher: true, subject_teacher: true },
      scopes: { subjects: { VAN: true }, classes: { "8B": true } }
    },
    {
      key: "gvbm_toan",
      email: `e2e.p2.gvbm.${runId}@edushield-test.local`,
      roles: { subject_teacher: true },
      scopes: { subjects: { TOAN: true } }
    }
  ];

  const actors = {};
  for (const spec of roleSpecs) {
    const up = await fbAuth("signUp", { email: spec.email, password: `Es@${runId}#99!`, returnSecureToken: true });
    if (!up.ok || !up.data.localId) {
      fail(`CREATE_${spec.key.toUpperCase()}`, `HTTP ${up.status}`);
      continue;
    }
    createdTempUsers.push({ key: spec.key, uid: up.data.localId, email: spec.email, idToken: up.data.idToken });
    await rtdbReq("PUT", `mobile_users/${up.data.localId}`, adminIdToken, {
      uid: up.data.localId,
      email: spec.email,
      displayName: `E2E P2 ${spec.key}`,
      school_id: rtdbSchoolId,
      roles: spec.roles,
      scopes: spec.scopes,
      is_e2e_temp: true
    });
    const ex = await exchangeJwt(up.data.idToken);
    if (ex.ok && ex.data.access_token) {
      actors[spec.key] = { uid: up.data.localId, email: spec.email, jwt: ex.data.access_token, claims: ex.data.claims };
      pass(`ACTOR_${spec.key.toUpperCase()}`, `San sang (${spec.email})`);
    } else {
      fail(`ACTOR_${spec.key.toUpperCase()}`, `Exchange HTTP ${ex.status}`);
    }
  }

  // -------------------------------------------------------------------------
  // 3. KIEM TRA TRAN QUYEN CHEO MON (SCOPE CEILING) & CHIEN DICH GVCN
  // -------------------------------------------------------------------------
  console.log("\n--- 3. KIEM TRA SCOPE CEILING (GVCN DAY VAN XEM KHO TOAN) & CHIEN DICH GVCN ---");
  if (actors.gvcn_van) {
    const blindMeta = await api(actors.gvcn_van.jwt, "GET", "/v1/qbank/meta?subject_code=TOAN");
    const restrictedLeaked = (blindMeta.json?.items || []).filter(x => x.pool_visibility !== "open_practice").length;
    expect(
      blindMeta.status === 200 && blindMeta.json?.blind_filtered === true && restrictedLeaked === 0,
      "SCOPE_CEILING_CROSS_SUBJECT_QBANK",
      `blind_filtered=true | exam_restricted ro ri = 0 (chi thay ${blindMeta.json?.count ?? 0} cau open_practice)`,
      `HTTP ${blindMeta.status} | blind_filtered=${blindMeta.json?.blind_filtered} | leaked=${restrictedLeaked}`
    );

    const campOk = await api(actors.gvcn_van.jwt, "POST", "/v1/homeroom/campaigns", {
      class_id: "8B",
      title: `[DIEN TAP] Chien dich on tap 8B (${runTag})`,
      slots: [{ subject_code: "TOAN", label: "On tap Toan 8" }]
    });
    expect(
      campOk.status === 201 && Boolean(campOk.json?.campaign_id),
      "HOMEROOM_CAMPAIGN_CREATE",
      `Tao chien dich GVCN 8B thanh cong (id=${campOk.json?.campaign_id})`,
      `HTTP ${campOk.status} - ${(campOk.txt || "").slice(0, 140)}`
    );
  }
  if (actors.giamthi) {
    const campDeny = await api(actors.giamthi.jwt, "POST", "/v1/homeroom/campaigns", { class_id: "8B", title: "Probe" });
    expect(campDeny.status === 403, "RBAC_PROCTOR_BLOCK_CAMPAIGN", "Chan dung 403 FORBIDDEN_HOMEROOM", `HTTP ${campDeny.status}`);
  }

  // -------------------------------------------------------------------------
  // 4. LAP KET DE TOAN (CO TU LUAN) -> RELAY NGOAI TUYEN -> DAP KINH 2 CHIA
  // -------------------------------------------------------------------------
  console.log("\n--- 4. LAP KET DE TOAN (CO TU LUAN), RELAY NGOAI TUYEN & DAP KINH 2 CHIA ---");
  const cloudMeta = await api(adminJwt, "GET", "/v1/qbank/meta?subject_code=TOAN&grade=8&status=approved");
  const cloudMath = Array.isArray(cloudMeta.json?.items) ? cloudMeta.json.items : [];
  const mcCount = cloudMath.filter(x => x.q_type === "mc").length;
  const essayCount = cloudMath.filter(x => x.q_type === "essay").length;
  console.log(`   [INFO] Kho Toan 8 tren Cloud Core: tong=${cloudMath.length} | mc=${mcCount} | essay=${essayCount}`);

  if (cloudMath.length < 2) {
    fail("CLOUD_MATH_ENOUGH", "Kho Cloud Core chua co du cau Toan 8 approved.");
    throw new Error("STOP_NO_CLOUD_MATH");
  }

  const cells = [];
  if (mcCount >= 2 && essayCount >= 1) {
    cells.push({ cell_id: "C_MC", subject_code: "TOAN", grade: 8, q_type: "mc", count: Math.min(3, mcCount) });
    cells.push({ cell_id: "C_ESSAY", subject_code: "TOAN", grade: 8, q_type: "essay", count: 1 });
  } else {
    cells.push({ cell_id: "C_ALL", subject_code: "TOAN", grade: 8, count: Math.min(4, cloudMath.length) });
  }

  const asm = await api(actors.ttcm?.jwt || adminJwt, "POST", "/v1/vaults/assemble", {
    title: `[DIEN TAP P2] Toan 8 Full Flow (${runTag})`,
    scope_id: "school",
    visibility_mode: "STRICT_BLIND",
    strict_exam_no_phone: true,
    is_drill: true,
    duration_min: 45,
    shift_count: 1,
    codes_per_shift: 2,
    include_reserve: false,
    cells
  });
  if (!asm.ok || !asm.json?.vault_id) {
    fail("ASSEMBLE_P2_VAULT", `HTTP ${asm.status} - ${(asm.txt || "").slice(0, 180)}`);
    throw new Error("STOP_ASM_P2");
  }
  const vaultId = asm.json.vault_id;
  const roomCode = asm.json.room_code;
  pass("ASSEMBLE_P2_VAULT", `vault=${vaultId} | room=${roomCode} | cells=${cells.map(c => `${c.q_type || "any"}:${c.count}`).join("+")}`);

  // 4a. Kiem tra Break-Glass TRUOC khi phat de -> phai bi chan 409 BREAK_GLASS_ONLY_AFTER_RELEASE
  const bgEarly = await api(adminJwt, "POST", `/v1/vaults/${vaultId}/break-glass`, { shift_no: 1, reason: "Kiem thu chan dap kinh som" });
  expect(
    bgEarly.status === 409 && bgEarly.json?.error === "BREAK_GLASS_ONLY_AFTER_RELEASE",
    "BREAK_GLASS_BLOCK_BEFORE_RELEASE",
    "Chan dung 409 BREAK_GLASS_ONLY_AFTER_RELEASE",
    `HTTP ${bgEarly.status} - ${(bgEarly.txt || "").slice(0, 120)}`
  );

  // 4b. Relay: chan GVBM (khong co quyen proctor), cho phep Giam thi tai goi ma hoa truoc gio
  if (actors.gvbm_toan) {
    const relayDeny = await api(actors.gvbm_toan.jwt, "GET", `/v1/relay/vaults/${vaultId}/encrypted-pack?shift_no=1`);
    expect(relayDeny.status === 403, "RBAC_GVBM_BLOCK_RELAY_PACK", "Chan dung 403 FORBIDDEN_RELAY_PREFETCH", `HTTP ${relayDeny.status}`);
  }
  const relayPack = await api(actors.giamthi?.jwt || adminJwt, "GET", `/v1/relay/vaults/${vaultId}/encrypted-pack?shift_no=1`);
  expect(relayPack.status === 200, "RELAY_PREFETCH_ENCRYPTED_PACK", `Tai goi ma hoa thanh cong (${(relayPack.txt || "").length} bytes)`, `HTTP ${relayPack.status}`);

  // Relay: lay khoa DEK truoc khi phat de -> phai bi chan 403 SHIFT_NOT_RELEASED
  const keyEarly = await api(actors.giamthi?.jwt || adminJwt, "POST", `/v1/relay/vaults/${vaultId}/release-key`, { shift_no: 1, relay_id: "LAN-P01" });
  expect(
    keyEarly.status === 403 && keyEarly.json?.error === "SHIFT_NOT_RELEASED",
    "RELAY_KEY_BLOCK_BEFORE_RELEASE",
    "Chan dung 403 SHIFT_NOT_RELEASED",
    `HTTP ${keyEarly.status} - ${(keyEarly.txt || "").slice(0, 120)}`
  );

  // Giam thi phat de Ca 1
  const rel = await api(actors.giamthi?.jwt || adminJwt, "POST", `/v1/vaults/${vaultId}/release-shift`, { shift_no: 1 });
  expect(rel.status === 200 && rel.json?.state === "RELEASED", "RELEASE_SHIFT_P2", `Phat de thanh cong (room=${roomCode})`, `HTTP ${rel.status}`);

  // Relay: sau khi phat de -> lay duoc DEK ~44B
  const keyOk = await api(actors.giamthi?.jwt || adminJwt, "POST", `/v1/relay/vaults/${vaultId}/release-key`, { shift_no: 1, relay_id: "LAN-P01" });
  expect(
    keyOk.status === 200 && Boolean(keyOk.json?.dek_b64),
    "RELAY_RELEASE_DEK_KEY",
    `Cap khoa DEK thanh cong (${String(keyOk.json?.dek_b64 || "").length} chars)`,
    `HTTP ${keyOk.status} - ${(keyOk.txt || "").slice(0, 120)}`
  );

  // 4c. Dap kinh 2 chia SAU khi phat de (kiem chung loi luu break_glass_approvals tren Postgres!)
  if (actors.giamthi) {
    const bgDeny = await api(actors.giamthi.jwt, "POST", `/v1/vaults/${vaultId}/break-glass`, { shift_no: 1, reason: "Giam thi thu dap kinh" });
    expect(bgDeny.status === 403, "RBAC_PROCTOR_BLOCK_BREAK_GLASS", "Chan dung 403 FORBIDDEN_BREAK_GLASS", `HTTP ${bgDeny.status}`);
  }
  const bgKey1 = await api(actors.ttcm?.jwt || adminJwt, "POST", `/v1/vaults/${vaultId}/break-glass`, { shift_no: 1, reason: "Kiem tra su co in de - chia 1" });
  expect(
    bgKey1.status === 202 && bgKey1.json?.status === "AWAITING_SECOND_KEY",
    "BREAK_GLASS_KEY_1",
    `Chia 1 (TTCM) -> 202 AWAITING_SECOND_KEY (signers=${bgKey1.json?.signers})`,
    `HTTP ${bgKey1.status} - ${(bgKey1.txt || "").slice(0, 140)}`
  );
  const bgKey2 = await api(adminJwt, "POST", `/v1/vaults/${vaultId}/break-glass`, { shift_no: 1, reason: "Xac nhan mo khan cap - chia 2" });
  expect(
    bgKey2.status === 200,
    "BREAK_GLASS_KEY_2_OPEN",
    `Chia 2 (Admin) mo khan cap thanh cong (HTTP 200)`,
    `HTTP ${bgKey2.status} - ${(bgKey2.txt || "").slice(0, 180)} (nghi ngo mat break_glass_approvals khi luu Postgres)`
  );

  // -------------------------------------------------------------------------
  // 5. THI SINH NOP TU LUAN (CHAN DIEN THOAI) -> RUN-QUEUE -> ROC PHACH TUYET DOI -> PHAN TICH
  // -------------------------------------------------------------------------
  console.log("\n--- 5. ESSAY UPLOAD, CHAM TU LUAN ROC PHACH TUYET DOI & PHAN TICH CAU HOI ---");
  const stuJoin = await api(null, "POST", "/v1/sessions/join-room", {
    room_code: roomCode,
    student_sbd: "LL8C12001",
    class_id: "8C",
    shift_no: 1
  });
  if (stuJoin.status !== 201 || !stuJoin.json?.session_id) {
    fail("P2_STUDENT_JOIN", `HTTP ${stuJoin.status} - ${(stuJoin.txt || "").slice(0, 140)}`);
    throw new Error("STOP_JOIN_P2");
  }
  const sess = stuJoin.json;
  const qs = sess.questions || [];
  const essayQ = qs.find(q => q.q_type === "essay");
  pass("P2_STUDENT_JOIN", `LL8C12001 vao phong | phach=${sess.phach_id} | qs=${qs.length} (co tu luan=${Boolean(essayQ)})`);

  if (essayQ) {
    // 5a. Chan gui anh tu dien thoai (strict_exam_no_phone = true)
    const phoneBlocked = await api(sess.student_token, "POST", `/v1/sessions/${sess.session_id}/essay-upload`, {
      lease_id: sess.lease_id,
      question_id: essayQ.question_id,
      source_channel: "student_phone_qr",
      typed_content: "Anh tu dien thoai"
    });
    expect(
      phoneBlocked.status === 403 && phoneBlocked.json?.error === "STRICT_EXAM_NO_PHONE_ALLOWED",
      "ESSAY_BLOCK_STUDENT_PHONE",
      "Chan dung 403 STRICT_EXAM_NO_PHONE_ALLOWED",
      `HTTP ${phoneBlocked.status} - ${(phoneBlocked.txt || "").slice(0, 140)}`
    );

    // 5b. Cho phep nop bai go truc tiep (typed)
    const typedOk = await api(sess.student_token, "POST", `/v1/sessions/${sess.session_id}/essay-upload`, {
      lease_id: sess.lease_id,
      question_id: essayQ.question_id,
      source_channel: "typed",
      typed_content: "Ta co x^2 - 4 = (x - 2)(x + 2). Thay gia tri vao bieu thuc ta thu duoc ket qua dung."
    });
    expect(
      typedOk.status === 200 || typedOk.status === 201,
      "ESSAY_TYPED_UPLOAD",
      `Tai bai tu luan (typed) thanh cong (HTTP ${typedOk.status})`,
      `HTTP ${typedOk.status} - ${(typedOk.txt || "").slice(0, 140)}`
    );
  } else {
    warn("ESSAY_QUESTION_MISSING", "De rut ra khong co cau tu luan -> bo qua buoc essay-upload");
  }

  // Nop bai
  const answers = {};
  const essay_answers = {};
  for (const q of qs) {
    if (q.q_type === "essay") essay_answers[q.question_id] = { typed_content: "Loi giai tu luan chuan cua thi sinh LL8C12001." };
    else if (q.q_type === "mc") answers[q.question_id] = 0;
    else if (q.q_type === "tf") answers[q.question_id] = [true, false, true, false];
    else if (q.q_type === "short") answers[q.question_id] = "1";
  }
  const sub = await api(sess.student_token, "POST", `/v1/sessions/${sess.session_id}/submit`, {
    lease_id: sess.lease_id,
    answers,
    essay_answers
  });
  expect(sub.status === 200 && sub.json?.ok, "P2_SUBMIT", `state=${sub.json?.submission?.grading_state} | obj=${sub.json?.submission?.objective_score}`, `HTTP ${sub.status}`);

  // 5c. Hang doi cham tu luan & Xac minh ROC PHACH TUYET DOI
  if (actors.giamthi) {
    const rqDeny = await api(actors.giamthi.jwt, "POST", "/v1/grading/run-queue", { vault_id: vaultId });
    expect(rqDeny.status === 403, "RBAC_PROCTOR_BLOCK_RUN_QUEUE", "Chan dung 403 FORBIDDEN_RUN_QUEUE", `HTTP ${rqDeny.status}`);
    const qDeny = await api(actors.giamthi.jwt, "GET", `/v1/grading/queue?vault_id=${encodeURIComponent(vaultId)}`);
    expect(qDeny.status === 403, "RBAC_PROCTOR_BLOCK_GRADING_QUEUE", "Chan dung 403 FORBIDDEN_GRADING_QUEUE", `HTTP ${qDeny.status}`);
  }

  if (essayQ) {
    const rqOk = await api(actors.ttcm?.jwt || adminJwt, "POST", "/v1/grading/run-queue", { vault_id: vaultId });
    expect(rqOk.status === 200, "GRADING_RUN_QUEUE", `Chay hang doi cham thanh cong (${(rqOk.txt || "").slice(0, 120)})`, `HTTP ${rqOk.status} - ${(rqOk.txt || "").slice(0, 150)}`);

    const queueRes = await api(actors.gvbm_toan?.jwt || adminJwt, "GET", `/v1/grading/queue?vault_id=${encodeURIComponent(vaultId)}`);
    const rawQueueTxt = queueRes.txt || "";
    const leakedIdentity = /LL8C12001|Phạm Quang Minh Triết|"class_id"\s*:\s*"8C"/i.test(rawQueueTxt);
    expect(
      queueRes.status === 200 && !leakedIdentity,
      "BLIND_GRADING_ZERO_PII_LEAK",
      `Roc phach tuyet doi DAT (0 byte SBD/HoTen/Lop trong hang doi cham | jobs=${(queueRes.json?.items || queueRes.json?.jobs || []).length})`,
      `HTTP ${queueRes.status} | leakedIdentity=${leakedIdentity}`
    );
  }

  // 5d. Phan tich cau hoi sau thi
  if (actors.giamthi) {
    const anDeny = await api(actors.giamthi.jwt, "POST", "/v1/analytics/items/recompute", { vault_id: vaultId });
    expect(anDeny.status === 403, "RBAC_PROCTOR_BLOCK_ANALYTICS", "Chan dung 403 FORBIDDEN_ANALYTICS", `HTTP ${anDeny.status}`);
  }
  const anOk = await api(actors.ttcm?.jwt || adminJwt, "POST", "/v1/analytics/items/recompute", { vault_id: vaultId });
  expect(anOk.status === 200, "ANALYTICS_ITEMS_RECOMPUTE", `Tinh thong ke cau hoi thanh cong (${(anOk.txt || "").slice(0, 120)})`, `HTTP ${anOk.status} - ${(anOk.txt || "").slice(0, 150)}`);

  // 5e. Kiem tra chi tiet loi cleanup-drills
  const cleanRes = await api(adminJwt, "POST", "/v1/vaults/cleanup-drills", {});
  expect(
    cleanRes.status === 200,
    "CLEANUP_DRILLS_CHECK",
    `Don sach drill thanh cong: ${cleanRes.txt}`,
    `HTTP ${cleanRes.status} - ${cleanRes.txt}`
  );
} catch (err) {
  if (err && err.message && !err.message.startsWith("STOP_")) {
    fail("UNEXPECTED_ERROR", err.message);
  }
} finally {
  console.log("\n--- 6. TU DONG XOA SACH 4 TAI KHOAN DIEN TAP GIAI DOAN 2 ---");
  for (const u of createdTempUsers) {
    if (adminIdToken) {
      await rtdbReq("DELETE", `mobile_users/${u.uid}`, adminIdToken);
    }
    const delAuth = await fbAuth("delete", { idToken: u.idToken });
    if (delAuth.ok) pass(`CLEAN_USER_${u.key.toUpperCase()}`, `Da xoa sach ${u.email} (Auth + RTDB)`);
    else warn(`CLEAN_USER_${u.key.toUpperCase()}`, `Xoa Auth HTTP ${delAuth.status}`);
  }

  console.log(`\n================ TONG KET GIAI DOAN 2 (${runTag}): ${stats.pass} PASS | ${stats.warn} WARN | ${stats.fail} FAIL ================`);
  if (stats.fail > 0) process.exit(1);
}