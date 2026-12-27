// EduShield v8.6.1 — Kich ban Kiem dinh Nghiem thu Toan dien Production (Cong 3 -> Cong 8)
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const cfgPath = process.env.EDUSHIELD_ACCOUNTS_FILE || path.join(ROOT, "_backups", "accounts.local.json");
const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, "utf8")) : {};
const SITE_URL = (process.env.EDUSHIELD_SITE_URL || cfg.siteUrl || "https://edushield-exam-edu.web.app").replace(/\/+$/, "");
const CLOUD_URL = (process.env.EDUSHIELD_CLOUD_URL || cfg.cloudUrl || "https://edushield-cloud-core.onrender.com").replace(/\/+$/, "");
const API_KEY = String(process.env.FIREBASE_WEB_API_KEY || cfg.firebaseApiKey || "").trim();
const email = String(process.env.EDUSHIELD_SUPER_ADMIN_EMAIL || cfg.accounts?.super_admin?.email || "quangdau10011977@gmail.com").trim();
const password = String(process.env.EDUSHIELD_SUPER_ADMIN_PASSWORD || cfg.accounts?.super_admin?.password || "").trim();

let passCnt = 0, failCnt = 0, warnCnt = 0;
function pass(id, msg) { passCnt++; console.log(`[PASS] ${id} - ${msg}`); }
function fail(id, msg) { failCnt++; console.log(`[FAIL] ${id} - ${msg}`); }
function warn(id, msg) { warnCnt++; console.log(`[WARN] ${id} - ${msg}`); }
function expect(cond, id, okMsg, failMsg) { if (cond) pass(id, okMsg); else fail(id, failMsg); }

async function api(jwt, method, ep, body = null, timeoutMs = 35000) {
  const headers = { Origin: SITE_URL };
  if (jwt) headers.Authorization = "Bearer " + jwt;
  if (body !== null) headers["Content-Type"] = "application/json";
  const t0 = Date.now();
  try {
    const r = await fetch(CLOUD_URL + ep, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs)
    });
    const ms = Date.now() - t0;
    const txt = await r.text();
    let json = null;
    try { json = JSON.parse(txt); } catch {}
    return { status: r.status, json, txt, ms };
  } catch (e) {
    return { status: 0, json: null, txt: String(e.message || e), ms: Date.now() - t0 };
  }
}

console.log("=== KIEM DINH NGHIEM THU PRODUCTION EDUSHIELD v8.6.1 ===");
console.log(`Cloud Core : ${CLOUD_URL}`);
console.log(`Hosting    : ${SITE_URL}`);

// ---------------------------------------------------------------------------
// CONG 3: SUC KHOE MAY CHU & XAC NHAN CONTAINER v8.6.1
// ---------------------------------------------------------------------------
console.log("\n--- CONG 3: SUC KHOE MAY CHU & DANG NHAP PRODUCTION ---");
const hl0 = await api(null, "GET", "/v1/health");
expect(hl0.status === 200 && hl0.ms < 3000, "G3_HEALTH_OK", `HTTP 200 (${hl0.ms}ms)`, `HTTP ${hl0.status} (${hl0.ms}ms)`);

const fb = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(API_KEY)}`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email, password, returnSecureToken: true }),
  signal: AbortSignal.timeout(25000)
});
const fbData = await fb.json();
if (!fb.ok || !fbData.idToken) throw new Error("Dang nhap Firebase that bai: " + (fbData?.error?.message || fb.status));
const ex = await api(null, "POST", "/v1/auth/exchange-firebase", { firebase_id_token: fbData.idToken });
expect(ex.status === 200 && Boolean(ex.json?.access_token), "G3_AUTH_EXCHANGE", `JWT OK (${ex.ms}ms)`, `HTTP ${ex.status}`);
const adminJwt = ex.json.access_token;

const probe = await api(adminJwt, "GET", "/v1/vaults/00000000-0000-4000-8000-000000000000/queue-status");
expect(probe.status === 404 && probe.json?.error === "VAULT_NOT_FOUND", "G3_QUEUE_ROUTE_LIVE", `Route v8.6.1 san sang (${probe.ms}ms)`, `HTTP ${probe.status} ${probe.txt.slice(0, 100)}`);

try {
  // Don truoc moi drill ton dong (neu co)
  await api(adminJwt, "POST", "/v1/vaults/cleanup-drills", {});

  // -------------------------------------------------------------------------
  // CONG 4: TUONG THICH NGUOC CHE DO TUC THI 0s + ZERO ANSWER LEAK + IDEMPOTENT
  // -------------------------------------------------------------------------
  console.log("\n--- CONG 4: TUONG THICH NGUOC 0s, ZERO ANSWER LEAK & CHONG NOP DUP ---");
  const asm0 = await api(adminJwt, "POST", "/v1/vaults/assemble", {
    title: "DRILL_ACCEPT_V861_0S",
    visibility_mode: "STRICT_BLIND",
    shift_count: 1,
    codes_per_shift: 2,
    include_reserve: false,
    duration_min: 45,
    is_drill: true,
    cells: [{ cell_id: "C1", subject_code: "TOAN", grade: 8, count: 1 }],
    allow_dup_cells: ["C1"]
  });
  expect(asm0.status === 201 && asm0.json?.vault_id, "G4_ASSEMBLE_0S", `room=${asm0.json?.room_code}`, `HTTP ${asm0.status} ${asm0.txt.slice(0, 120)}`);
  const rel0 = await api(adminJwt, "POST", `/v1/vaults/${asm0.json.vault_id}/release-shift`, { shift_no: 1 });
  expect(rel0.status === 200, "G4_RELEASE_0S", "Mo ca 1 thanh cong", `HTTP ${rel0.status}`);

  const j0 = await api(null, "POST", "/v1/sessions/join-room", {
    room_code: asm0.json.room_code, student_sbd: "AC0S_001", class_id: "8A", shift_no: 1
  });
  const leakedKey = /"correct_index"|"answer_key"|"hdg_html"|"solution_html"|"structured_rubric"/i.test(j0.txt || "");
  expect(j0.status === 201 && j0.json?.queue_policy?.join_window_sec === 0, "G4_JOIN_INSTANT_0S", `Vao thang 201 trong ${j0.ms}ms`, `HTTP ${j0.status}`);
  expect(!leakedKey, "G4_ZERO_ANSWER_LEAK", "0 byte dap an/HDG lo phia thi sinh", "PHAT HIEN TRUONG DAP AN TRONG RESPONSE");

  const s0 = j0.json;
  const q0id = s0.questions[0].question_id;
  const hb0 = await api(s0.student_token, "POST", `/v1/sessions/${s0.session_id}/heartbeat`, { lease_id: s0.lease_id, draft_answers: { [q0id]: 0 } });
  expect(hb0.status === 200, "G4_HEARTBEAT_OK", `Luu nhap 200 (${hb0.ms}ms)`, `HTTP ${hb0.status}`);

  const sub0a = await api(s0.student_token, "POST", `/v1/sessions/${s0.session_id}/submit`, { lease_id: s0.lease_id, answers: { [q0id]: 0 } });
  const sub0b = await api(s0.student_token, "POST", `/v1/sessions/${s0.session_id}/submit`, { lease_id: s0.lease_id, answers: { [q0id]: 0 } });
  expect(sub0a.status === 200 && sub0a.json?.ok, "G4_SUBMIT_0S", `Nop thang 200 (${sub0a.ms}ms) | late=${sub0a.json?.submission?.late_submission}`, `HTTP ${sub0a.status}`);
  expect(sub0b.status === 200 && sub0b.json?.idempotent === true, "G4_SUBMIT_IDEMPOTENT", "Chan nop dup chuan (idempotent=true)", `HTTP ${sub0b.status} idem=${sub0b.json?.idempotent}`);

  // -------------------------------------------------------------------------
  // CONG 5: CAU HINH HANG DOI LINH HOAT + PHAN QUYEN RBAC
  // -------------------------------------------------------------------------
  console.log("\n--- CONG 5: HANG DOI LINH HOAT, BEN VUNG POSTGRES & RBAC ---");
  const asmQ = await api(adminJwt, "POST", "/v1/vaults/assemble", {
    title: "DRILL_ACCEPT_V861_QUEUE",
    visibility_mode: "STRICT_BLIND",
    shift_count: 1,
    codes_per_shift: 2,
    include_reserve: false,
    duration_min: 45,
    is_drill: true,
    queue_policy: { preset: "custom", join_window_sec: 300, submit_window_sec: 300, join_rate_per_sec: 12, submit_rate_per_sec: 8 },
    cells: [{ cell_id: "C1", subject_code: "TOAN", grade: 8, count: 1 }],
    allow_dup_cells: ["C1"]
  });
  expect(asmQ.status === 201 && asmQ.json?.seal_manifest?.queue_policy?.join_window_sec === 300, "G5_ASSEMBLE_QUEUE_300S",
    `room=${asmQ.json?.room_code} | join=300s, submit=300s`, `HTTP ${asmQ.status}`);
  const vqId = asmQ.json.vault_id;
  const vqRoom = asmQ.json.room_code;

  // Hoc sinh KHONG duoc phep goi POST /queue-policy
  const stuDenyPol = await api(s0.student_token, "POST", `/v1/vaults/${vqId}/queue-policy`, { join_window_sec: 0, submit_window_sec: 0 });
  expect(stuDenyPol.status === 403 || stuDenyPol.status === 401, "G5_RBAC_STUDENT_BLOCK_QUEUE_POLICY",
    `Chan dung HTTP ${stuDenyPol.status} khi HS thu tat hang doi`, `HTTP ${stuDenyPol.status}`);

  // Hoi dong thi / Admin doi nong chinh sach thanh cong va luu ben vung xuong PostgreSQL
  const updPol = await api(adminJwt, "POST", `/v1/vaults/${vqId}/queue-policy`, {
    preset: "custom", join_window_sec: 300, submit_window_sec: 300, join_rate_per_sec: 12, submit_rate_per_sec: 8
  });
  const qStat0 = await api(adminJwt, "GET", `/v1/vaults/${vqId}/queue-status?shift_no=1`);
  expect(updPol.status === 200 && qStat0.status === 200 && qStat0.json?.queue_policy?.submit_window_sec === 300, "G5_QUEUE_POLICY_PERSISTED",
    "Cap nhat nong & doc lai tu PostgreSQL khop 300s/300s", `upd=${updPol.status} stat=${qStat0.status}`);

  await api(adminJwt, "POST", `/v1/vaults/${vqId}/release-shift`, { shift_no: 1 });

  // -------------------------------------------------------------------------
  // CONG 6: XA HANG DOI 40 HS DONG LOAT (JOIN + CHONG CHEN HANG + FAIR TIME + SUBMIT)
  // -------------------------------------------------------------------------
  console.log("\n--- CONG 6: XA HANG DOI 40 HS DONG LOAT & CONG BANG GIO LAM BAI ---");
  const N = 40;
  const sbds = Array.from({ length: N }, (_, i) => `ACQ_${String(i + 1).padStart(3, "0")}`);
  const tJ0 = Date.now();
  const jWave1 = await Promise.all(sbds.map(sbd =>
    api(null, "POST", "/v1/sessions/join-room", { room_code: vqRoom, student_sbd: sbd, class_id: "8B", shift_no: 1 })
  ));
  const jW1Wall = Date.now() - tJ0;
  const j201 = jWave1.filter(r => r.status === 201).length;
  const j202 = jWave1.filter(r => r.status === 202 && r.json?.queued).length;
  const jErr = jWave1.filter(r => r.status !== 201 && r.status !== 202).length;
  expect(jErr === 0 && j202 >= 15, "G6_JOIN_BURST_40HS", `40/40 OK trong ${jW1Wall}ms (vao ngay=${j201}, ve 202=${j202})`, `err=${jErr}, 202=${j202}`);

  const qIdx = jWave1.findLastIndex(r => r.status === 202 && r.json?.queued);
  if (qIdx >= 0) {
    const forged = await api(null, "POST", "/v1/sessions/join-room", {
      room_code: vqRoom, student_sbd: sbds[qIdx], class_id: "8B", shift_no: 1, queue_ticket: "tampered.signature"
    });
    expect(forged.status === 202 && forged.json?.position === jWave1[qIdx].json?.position, "G6_ANTI_FORGE_AND_F5_KEEP_SLOT",
      `Chan chen hang & giu nguyen vi tri #${forged.json?.position}`, `HTTP ${forged.status} pos=${forged.json?.position}`);
  }

  const joinedAll = await Promise.all(sbds.map(async (sbd, i) => {
    let r = jWave1[i];
    let hops = 0;
    while (r.status === 202 && r.json?.queued && hops < 10) {
      hops++;
      await new Promise(w => setTimeout(w, Math.max(250, Number(r.json.wait_ms || 600)) + 120));
      r = await api(null, "POST", "/v1/sessions/join-room", {
        room_code: vqRoom, student_sbd: sbd, class_id: "8B", shift_no: 1, queue_ticket: r.json.queue_ticket
      });
    }
    return r;
  }));
  const okSess = joinedAll.filter(r => r.status === 201 && r.json?.session_id).map(r => r.json);
  const uniqPhach = new Set(okSess.map(s => s.phach_id)).size;
  const minMin = okSess.length ? Math.min(...okSess.map(s => (Number(s.server_deadline_ms) - Date.now()) / 60000)) : 0;
  expect(okSess.length === N && uniqPhach === N && minMin >= 44.0, "G6_JOIN_DRAIN_FAIR_TIMER",
    `40/40 vao thi OK | phach=${uniqPhach}/40 | xa=${((Date.now() - tJ0) / 1000).toFixed(1)}s | minCon=${minMin.toFixed(1)}p`,
    `ok=${okSess.length}/${N}, phach=${uniqPhach}, min=${minMin.toFixed(1)}p`);

  // Submit 40 HS dong loat
  const tS0 = Date.now();
  const sWave1 = await Promise.all(okSess.map(s =>
    api(s.student_token, "POST", `/v1/sessions/${s.session_id}/submit`, { lease_id: s.lease_id, answers: { [s.questions[0].question_id]: 1 } })
  ));
  const s202 = sWave1.filter(r => r.status === 202 && r.json?.queued).length;
  const sErr = sWave1.filter(r => r.status !== 200 && r.status !== 202).length;
  expect(sErr === 0 && s202 >= 15, "G6_SUBMIT_BURST_40HS", `40/40 phan hoi trong ${Date.now() - tS0}ms (ve 202=${s202}, loi=0)`, `err=${sErr}, 202=${s202}`);

  const subAll = await Promise.all(okSess.map(async (s, i) => {
    let r = sWave1[i];
    let hops = 0;
    while (r.status === 202 && r.json?.queued && hops < 12) {
      hops++;
      await new Promise(w => setTimeout(w, Math.max(250, Number(r.json.wait_ms || 600)) + 120));
      r = await api(s.student_token, "POST", `/v1/sessions/${s.session_id}/submit`, {
        lease_id: s.lease_id, answers: { [s.questions[0].question_id]: 1 }, queue_ticket: r.json.queue_ticket
      });
    }
    return r;
  }));
  const okSub = subAll.filter(r => r.status === 200 && r.json?.ok);
  const lateCnt = okSub.filter(r => r.json?.submission?.late_submission === true).length;
  expect(okSub.length === N && lateCnt === 0, "G6_SUBMIT_DRAIN_ON_TIME",
    `40/40 nop xong trong ${((Date.now() - tS0) / 1000).toFixed(1)}s | muonOan=0`, `ok=${okSub.length}/${N}, late=${lateCnt}`);

  // -------------------------------------------------------------------------
  // CONG 7: ROC PHACH CHE SBD TU DONG (HOI QUY v8.5 -> v8.6.1)
  // -------------------------------------------------------------------------
  console.log("\n--- CONG 7: ROC PHACH CHE SBD TRONG HANG DOI CHAM TU LUAN ---");
  const metaRes = await api(adminJwt, "GET", "/v1/qbank/meta?subject_code=TOAN&grade=8&status=approved");
  const metaItems = (metaRes.json && (metaRes.json.items || metaRes.json)) || [];
  const hasEssay = Array.isArray(metaItems) && metaItems.some(x => (x.q_type || x.type) === "essay");
  if (hasEssay) {
    const asmE = await api(adminJwt, "POST", "/v1/vaults/assemble", {
      title: "DRILL_ACCEPT_V861_BLIND",
      visibility_mode: "STRICT_BLIND",
      shift_count: 1,
      codes_per_shift: 1,
      include_reserve: false,
      duration_min: 45,
      is_drill: true,
      cells: [{ cell_id: "CE", subject_code: "TOAN", grade: 8, q_type: "essay", count: 1 }],
      allow_dup_cells: ["CE"]
    });
    if (asmE.status === 201 && asmE.json?.vault_id) {
      await api(adminJwt, "POST", `/v1/vaults/${asmE.json.vault_id}/release-shift`, { shift_no: 1 });
      const testSbd = "SBD_BI_MAT_9988";
      const je = await api(null, "POST", "/v1/sessions/join-room", { room_code: asmE.json.room_code, student_sbd: testSbd, class_id: "8C", shift_no: 1 });
      const eq = (je.json?.questions || []).find(q => q.q_type === "essay");
      if (je.status === 201 && eq) {
        await api(je.json.student_token, "POST", `/v1/sessions/${je.json.session_id}/submit`, {
          lease_id: je.json.lease_id,
          answers: {},
          essay_answers: { [eq.question_id]: { typed_content: `Bai lam cua em ${testSbd} lop 8C.` } }
        });
        await api(adminJwt, "POST", "/v1/grading/run-queue", { vault_id: asmE.json.vault_id });
        const gq = await api(adminJwt, "GET", `/v1/grading/queue?vault_id=${encodeURIComponent(asmE.json.vault_id)}`);
        const hasLeak = new RegExp(testSbd, "i").test(gq.txt || "");
        const hasMask = (gq.txt || "").includes("[ĐÃ ẨN SBD]");
        expect(gq.status === 200 && !hasLeak && hasMask, "G7_BLIND_GRADING_SBD_REDACTED",
          "Da tu dong che SBD trong bai tu luan thanh [ĐÃ ẨN SBD] (0 byte PII lo)",
          `HTTP ${gq.status} | hasLeak=${hasLeak} | hasMask=${hasMask}`);
      } else {
        warn("G7_BLIND_SKIP", "Khong tim thay cau tu luan trong de rut ra");
      }
    } else {
      warn("G7_BLIND_SKIP", `Khong lap duoc ket tu luan rieng (HTTP ${asmE.status})`);
    }
  } else {
    warn("G7_BLIND_SKIP", "Kho TOAN 8 chua co cau tu luan approved de dien tap Cong 7");
  }

  // -------------------------------------------------------------------------
  // CONG 8: KIEM TRA TOAN VEN 7 TEP HOSTING (LUONG A + LUONG B + DOI MAY)
  // -------------------------------------------------------------------------
  console.log("\n--- CONG 8: TOAN VEN GIAO DIEN HOSTING (LUONG A + LUONG B + NUT DOI MAY) ---");
  const hostingChecks = [
    { path: "/exam-v7.html",                       needles: ["v7QueueBox", "v7QueueTitle"] },
    { path: "/portal/shared/exam-runtime-v7.js",   needles: ["es_v86_jticket_", "scheduleDebouncedHeartbeat", "v7SubmitQueueCard"] },
    { path: "/portal/shared/cloud-core-client.js", needles: ["updateQueuePolicy", "getQueueStatus"] },
    { path: "/portal/trungtam-v7.html",            needles: ["vQueuePreset", "proctorQueueMonitor", "btnRefreshQueueStatus"] },
    { path: "/portal/hoidong.html",                needles: ["ctrlQueuePreset", "queue_join_sec", "queue_submit_sec"] },
    { path: "/portal/giamthi.html",                needles: ['device_lock: ""', "submitting_queue", "receipt_code"] },
    { path: "/index-v2.html",                      needles: ["__esDeviceEvicted", "allow_switch_device", "es_v2_join_slot_", "receipt_code", 'status: "submitted"'] }
  ];
  for (const hc of hostingChecks) {
    const r = await fetch(SITE_URL + hc.path, { signal: AbortSignal.timeout(15000) });
    const body = await r.text();
    const missing = hc.needles.filter(n => !body.includes(n));
    expect(r.status === 200 && missing.length === 0, `G8_HOST_${hc.path.replace(/[^a-z0-9]+/gi, "_").toUpperCase()}`,
      `HTTP 200 | du ${hc.needles.length}/${hc.needles.length} moc v8.6`,
      `HTTP ${r.status} | thieu: ${missing.join(", ")}`);
  }

} finally {
  console.log("\n--- DON SACH DU LIEU DIEN TAP TREN POSTGRESQL PRODUCTION ---");
  const cl = await api(adminJwt, "POST", "/v1/vaults/cleanup-drills", {}, 60000);
  expect(cl.status === 200 && cl.json?.ok === true, "G8_CLEANUP_DRILLS",
    `Da don sach ${cl.json?.deleted_drills ?? 0} ket dien tap (DB Production sach 0 drill)`,
    `HTTP ${cl.status} ${cl.txt.slice(0, 120)}`);
  const hlEnd = await api(null, "GET", "/v1/health");
  expect(hlEnd.status === 200 && hlEnd.ms < 2000, "G8_POST_HEALTH", `May chu phuc hoi khoe (${hlEnd.ms}ms)`, `HTTP ${hlEnd.status} (${hlEnd.ms}ms)`);
}

console.log(`\n================ TONG KET NGHIEM THU PRODUCTION v8.6.1: ${passCnt} PASS | ${warnCnt} WARN | ${failCnt} FAIL ================`);
process.exit(failCnt === 0 ? 0 : 1);