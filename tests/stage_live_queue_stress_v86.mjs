// EduShield v8.6 — Kich ban Dien tap Sieu tai Hang doi Toan truong (300 -> 600 -> 1.000 HS) tren Production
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

const TIERS = [
  { id: "S1_300HS_1KHOI",    n: 300,  hbSpreadMs: 8000,  joinRate: 22, submitRate: 13 },
  { id: "S2_600HS_2KHOI",    n: 600,  hbSpreadMs: 14000, joinRate: 22, submitRate: 13 },
  { id: "S3_1000HS_TOANTR",  n: 1000, hbSpreadMs: 22000, joinRate: 22, submitRate: 13 }
];

function pct(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}
function avg(arr) {
  return arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0;
}

async function api(jwt, method, ep, body = null, timeoutMs = 40000) {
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
    return { status: r.status, json, txt, ms, netErr: null };
  } catch (e) {
    return { status: 0, json: null, txt: "", ms: Date.now() - t0, netErr: e.message || String(e) };
  }
}

// Goi kem 1 lan retry neu loi socket tam thoi tren mang client (van dem netRetries de minh bach)
async function apiSafe(jwt, method, ep, body, counterObj) {
  let r = await api(jwt, method, ep, body);
  if (r.status === 0 || r.status === 502 || r.status === 503 || r.status === 504) {
    if (counterObj) counterObj.netRetries++;
    await new Promise(w => setTimeout(w, 600 + Math.floor(Math.random() * 600)));
    r = await api(jwt, method, ep, body);
  }
  return r;
}

// Chay dong thoi co gioi han luong mo socket cuc bo (mac dinh 100 in-flight) de khong nghen TCP Windows
async function runPooled(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (true) {
      const i = idx++;
      if (i >= items.length) break;
      results[i] = await fn(items[i], i);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

console.log("=== DIEN TAP SIEU TAI HANG DOI LINH HOAT v8.6 (300 -> 600 -> 1.000 HS) ===");
console.log(`Target Cloud: ${CLOUD_URL}`);

const fb = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(API_KEY)}`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email, password, returnSecureToken: true }),
  signal: AbortSignal.timeout(25000)
});
const fbData = await fb.json();
if (!fb.ok || !fbData.idToken) throw new Error("Dang nhap Firebase that bai: " + (fbData?.error?.message || fb.status));
const ex = await api(null, "POST", "/v1/auth/exchange-firebase", { firebase_id_token: fbData.idToken });
if (ex.status !== 200 || !ex.json?.access_token) throw new Error("Doi JWT that bai: HTTP " + ex.status);
const jwt = ex.json.access_token;

const summaryRows = [];
let totalDrillsCleaned = 0;

async function cleanupNow() {
  const c = await api(jwt, "POST", "/v1/vaults/cleanup-drills", {}, 60000);
  const del = Number(c.json?.deleted_drills || 0);
  totalDrillsCleaned += del;
  return { status: c.status, deleted: del };
}

try {
  // Don sach drill ton dong truoc khi do
  await cleanupNow();

  for (const tier of TIERS) {
    console.log(`\n>>> [${tier.id}] Bat dau dien tap ${tier.n} HS (Hang doi 5 phut | Join=${tier.joinRate} HS/s, Submit=${tier.submitRate} HS/s)...`);
    const stats = { netRetries: 0 };

    // 1. Lap ket sat dien tap + mo ca 1
    const asm = await api(jwt, "POST", "/v1/vaults/assemble", {
      title: `DRILL_STRESS_${tier.id}`,
      visibility_mode: "STRICT_BLIND",
      shift_count: 1,
      codes_per_shift: 4,
      include_reserve: false,
      duration_min: 45,
      is_drill: true,
      queue_policy: {
        preset: "custom",
        join_window_sec: 300,
        submit_window_sec: 300,
        join_rate_per_sec: tier.joinRate,
        submit_rate_per_sec: tier.submitRate
      },
      cells: [{ cell_id: "C1", subject_code: "TOAN", grade: 8, count: 1 }],
      allow_dup_cells: ["C1"]
    });
    if (asm.status !== 201 || !asm.json?.vault_id) {
      throw new Error(`Lap ket ${tier.id} that bai: HTTP ${asm.status} ${(asm.txt || "").slice(0, 150)}`);
    }
    const vaultId = asm.json.vault_id;
    const roomCode = asm.json.room_code;
    const rel = await api(jwt, "POST", `/v1/vaults/${vaultId}/release-shift`, { shift_no: 1 });
    if (rel.status !== 200) throw new Error(`Mo ca ${tier.id} that bai: HTTP ${rel.status}`);

    const sbds = Array.from({ length: tier.n }, (_, i) => `${tier.id.slice(0, 2)}_${String(i + 1).padStart(4, "0")}`);

    // 2. PHA 1: SONG VAO THI DONG LOAT -> NHAN VE 202 -> XA HANG DOI
    const tJoin0 = Date.now();
    const wave1 = await runPooled(sbds, 100, (sbd, i) =>
      apiSafe(null, "POST", "/v1/sessions/join-room", {
        room_code: roomCode, student_sbd: sbd, class_id: `8${String.fromCharCode(65 + (i % 12))}`, shift_no: 1
      }, stats)
    );
    const wave1Wall = Date.now() - tJoin0;
    const w1Lat = wave1.map(r => r.ms);
    const w1_201 = wave1.filter(r => r.status === 201).length;
    const w1_202 = wave1.filter(r => r.status === 202 && r.json?.queued).length;
    const w1_err = wave1.filter(r => r.status !== 201 && r.status !== 202).length;
    console.log(`   [JOIN WAVE1] ${tier.n - w1_err}/${tier.n} OK trong ${wave1Wall}ms | vao ngay=${w1_201}, ve 202=${w1_202}, loi=${w1_err} | P95=${pct(w1Lat, 95)}ms`);

    // Xa toan bo ve 202 theo dung lich wait_ms (toi da 80 ket noi dong thoi)
    const joinFinalLat = [];
    const sessions = await Promise.all(sbds.map(async (sbd, i) => {
      let r = wave1[i];
      if (r.status === 201) joinFinalLat.push(r.ms);
      let hops = 0;
      while (r.status === 202 && r.json?.queued && hops < 12) {
        hops++;
        const waitMs = Math.max(250, Number(r.json.wait_ms || 800)) + 120 + Math.floor(Math.random() * 120);
        await new Promise(w => setTimeout(w, waitMs));
        r = await apiSafe(null, "POST", "/v1/sessions/join-room", {
          room_code: roomCode,
          student_sbd: sbd,
          class_id: `8${String.fromCharCode(65 + (i % 12))}`,
          shift_no: 1,
          queue_ticket: r.json.queue_ticket
        }, stats);
        if (r.status === 201) joinFinalLat.push(r.ms);
      }
      return r;
    }));
    const joinDrainWall = Date.now() - tJoin0;
    const okSessions = sessions.filter(r => r.status === 201 && r.json?.session_id).map(r => r.json);
    const joinFail = tier.n - okSessions.length;
    const uniqPhach = new Set(okSessions.map(s => s.phach_id)).size;
    const minRemainMin = okSessions.length
      ? Math.min(...okSessions.map(s => (Number(s.server_deadline_ms) - Date.now()) / 60000))
      : 0;
    console.log(`   [JOIN DRAIN] ${okSessions.length}/${tier.n} vao thi OK | tong xa=${(joinDrainWall / 1000).toFixed(1)}s (${(okSessions.length / (joinDrainWall / 1000)).toFixed(1)} HS/s) | P95=${pct(joinFinalLat, 95)}ms | phach=${uniqPhach}/${okSessions.length} | minGioCon=${minRemainMin.toFixed(1)}p`);

    // 3. PHA 2: LUU NHAP HEARTBEAT RAI DEU (MO PHONG DANG LAM BAI THUC TE)
    const tHb0 = Date.now();
    const hbRes = await Promise.all(okSessions.map(async (s) => {
      await new Promise(w => setTimeout(w, Math.floor(Math.random() * tier.hbSpreadMs)));
      const qid = s.questions[0].question_id;
      return apiSafe(s.student_token, "POST", `/v1/sessions/${s.session_id}/heartbeat`, {
        lease_id: s.lease_id, draft_answers: { [qid]: 1 }
      }, stats);
    }));
    const hbWall = Date.now() - tHb0;
    const hbOk = hbRes.filter(r => r.status === 200).length;
    const hbLat = hbRes.map(r => r.ms);
    console.log(`   [HEARTBEAT ] ${hbOk}/${okSessions.length} OK trong ${(hbWall / 1000).toFixed(1)}s (${(hbOk / (hbWall / 1000)).toFixed(1)} req/s) | avg=${avg(hbLat)}ms | P95=${pct(hbLat, 95)}ms`);

    // 4. PHA 3: NOP BAI DONG LOAT -> KHOA ANS_HASH VE 202 -> XA HANG DOI NOP BAI
    const tSub0 = Date.now();
    const subWave1 = await runPooled(okSessions, 100, (s) => {
      const qid = s.questions[0].question_id;
      return apiSafe(s.student_token, "POST", `/v1/sessions/${s.session_id}/submit`, {
        lease_id: s.lease_id, answers: { [qid]: 1 }
      }, stats);
    });
    const subW1Wall = Date.now() - tSub0;
    const sw1Lat = subWave1.map(r => r.ms);
    const sw1_200 = subWave1.filter(r => r.status === 200).length;
    const sw1_202 = subWave1.filter(r => r.status === 202 && r.json?.queued).length;
    const sw1_err = subWave1.filter(r => r.status !== 200 && r.status !== 202).length;
    console.log(`   [SUB  WAVE1] ${okSessions.length - sw1_err}/${okSessions.length} OK trong ${subW1Wall}ms | nop ngay=${sw1_200}, ve 202=${sw1_202}, loi=${sw1_err} | P95=${pct(sw1Lat, 95)}ms`);

    const subFinalLat = [];
    const subFinal = await Promise.all(okSessions.map(async (s, i) => {
      const qid = s.questions[0].question_id;
      let r = subWave1[i];
      if (r.status === 200) subFinalLat.push(r.ms);
      let hops = 0;
      while (r.status === 202 && r.json?.queued && hops < 14) {
        hops++;
        const waitMs = Math.max(250, Number(r.json.wait_ms || 800)) + 140 + Math.floor(Math.random() * 140);
        await new Promise(w => setTimeout(w, waitMs));
        r = await apiSafe(s.student_token, "POST", `/v1/sessions/${s.session_id}/submit`, {
          lease_id: s.lease_id, answers: { [qid]: 1 }, queue_ticket: r.json.queue_ticket
        }, stats);
        if (r.status === 200) subFinalLat.push(r.ms);
      }
      return r;
    }));
    const subDrainWall = Date.now() - tSub0;
    const okSubs = subFinal.filter(r => r.status === 200 && r.json?.ok);
    const subFail = okSessions.length - okSubs.length;
    const lateCnt = okSubs.filter(r => r.json?.submission?.late_submission === true).length;
    console.log(`   [SUB  DRAIN] ${okSubs.length}/${okSessions.length} nop OK | tong xa=${(subDrainWall / 1000).toFixed(1)}s (${(okSubs.length / (subDrainWall / 1000)).toFixed(1)} HS/s) | P95=${pct(subFinalLat, 95)}ms | muonOan=${lateCnt} | retryMang=${stats.netRetries}`);

    // 5. Kiem tra phuc hoi suc khoe may chu & Don sach drill ngay sau chang nay
    const hl = await api(null, "GET", "/v1/health", null, 15000);
    const cl = await cleanupNow();
    const failPct = Number((((joinFail + subFail + (okSessions.length - hbOk)) / (tier.n * 3)) * 100).toFixed(2));
    const verdict = (failPct === 0 && lateCnt === 0 && hl.status === 200 && hl.ms < 1500)
      ? "XANH (AN TOAN)"
      : (failPct <= 2.0 && hl.status === 200 ? "VANG (KHA DUNG)" : "DO (CAN NGAT)");

    console.log(`   [RECOVERY  ] health=${hl.status} (${hl.ms}ms) | cleanup=${cl.deleted} drill | loi=${failPct}% | DANH GIA: ${verdict}`);

    summaryRows.push({
      id: tier.id,
      n: tier.n,
      joinOk: `${okSessions.length}/${tier.n}`,
      joinSec: `${(joinDrainWall / 1000).toFixed(1)}s`,
      joinP95: `${pct(joinFinalLat, 95)}ms`,
      hbP95: `${pct(hbLat, 95)}ms`,
      subOk: `${okSubs.length}/${okSessions.length}`,
      subSec: `${(subDrainWall / 1000).toFixed(1)}s`,
      subP95: `${pct(subFinalLat, 95)}ms`,
      late: lateCnt,
      failPct: `${failPct}%`,
      verdict
    });

    if (failPct > 2.0 || hl.status !== 200 || hl.ms > 2500) {
      console.log(`   [CIRCUIT BREAKER] Dung leo thang tai ${tier.id} (loi=${failPct}%, health=${hl.status}/${hl.ms}ms) de bao ve Production!`);
      break;
    }

    // Nghi 3 giay giua cac chang cho DB & GC on dinh
    await new Promise(w => setTimeout(w, 3000));
  }
} finally {
  await cleanupNow();
}

console.log("\n================ BANG TONG HOP SIEU TAI HANG DOI v8.6 ================");
console.log("Chang            | Quy mo | Vao OK    | Xa Join | Join P95 | HB P95  | Nop OK    | Xa Sub  | Sub P95 | Muon | Loi   | Danh gia");
console.log("-----------------+--------+-----------+---------+----------+---------+-----------+---------+---------+------+-------+----------------");
for (const r of summaryRows) {
  console.log(
    `${r.id.padEnd(16)} | ${String(r.n).padStart(6)} | ${r.joinOk.padStart(9)} | ${r.joinSec.padStart(7)} | ${r.joinP95.padStart(8)} | ${r.hbP95.padStart(7)} | ${r.subOk.padStart(9)} | ${r.subSec.padStart(7)} | ${r.subP95.padStart(7)} | ${String(r.late).padStart(4)} | ${r.failPct.padStart(5)} | ${r.verdict}`
  );
}
console.log(`Tong ket drill da don sach tren PostgreSQL Production: ${totalDrillsCleaned}`);