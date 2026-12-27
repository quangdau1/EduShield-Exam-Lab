// EduShield v8.5 - Phase 6 Capacity & Ramp-Up Load Benchmark (Single-Room & Whole-School Limits)
// Khong sua ma nguon he thong. Do tai leo thang co cau chi tu ngat (Circuit Breaker) de dinh muc xep phong & toan truong.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = process.cwd();
const cfgPath = process.env.EDUSHIELD_ACCOUNTS_FILE || path.join(ROOT, "_backups", "accounts.local.json");
const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, "utf8")) : {};

const SITE_URL = (process.env.EDUSHIELD_SITE_URL || cfg.siteUrl || "https://edushield-exam-edu.web.app").replace(/\/+$/, "");
const CLOUD_URL = (process.env.EDUSHIELD_CLOUD_URL || cfg.cloudUrl || "https://edushield-cloud-core.onrender.com").replace(/\/+$/, "");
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
const runTag = "E2E_P6_" + runId.toUpperCase();

// Nguong cau chi bao ve he thong Production khi leo thang tai
const CIRCUIT_MAX_FAIL_RATE = 0.02;  // > 2% loi -> dung tang tai
const CIRCUIT_MAX_P95_MS = 12000;    // P95 > 12 giay -> dung tang tai
const SAFE_P95_MS = 3500;            // <= 3.5s & 0% loi -> muc xanh an toan tuyet doi
const USABLE_P95_MS = 8000;          // <= 8.0s & <= 1% loi -> muc kha dung chap nhan duoc

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function fbSignIn(email, password) {
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(API_KEY)}`;
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
    signal: AbortSignal.timeout(25000)
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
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

async function api(jwt, method, ep, body = null, timeoutMs = 45000) {
  const t0 = Date.now();
  const headers = { Origin: SITE_URL };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  if (body !== null) headers["Content-Type"] = "application/json";
  try {
    const r = await fetch(`${CLOUD_URL}${ep}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs)
    });
    const ms = Date.now() - t0;
    const txt = await r.text();
    let json = null;
    try { json = txt ? JSON.parse(txt) : null; } catch {}
    return { ok: r.ok, status: r.status, json, txt, ms, netErr: null };
  } catch (e) {
    return { ok: false, status: 0, json: null, txt: "", ms: Date.now() - t0, netErr: e?.name === "TimeoutError" ? "TIMEOUT" : (e?.code || e?.message || "NET_ERR") };
  }
}

function calcMetrics(results, wallMs, okPredicate) {
  const total = results.length;
  const okList = results.filter(okPredicate);
  const okCount = okList.length;
  const failCount = total - okCount;
  const failRate = total > 0 ? failCount / total : 0;

  const lat = results.map(r => r.ms).sort((a, b) => a - b);
  const pick = (p) => lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * p))] : 0;
  const avg = lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : 0;

  const errDist = {};
  for (const r of results) {
    if (!okPredicate(r)) {
      const k = r.netErr ? `NET:${r.netErr}` : `HTTP_${r.status}`;
      errDist[k] = (errDist[k] || 0) + 1;
    }
  }

  return {
    total,
    okCount,
    failCount,
    failRate,
    wallMs,
    rps: wallMs > 0 ? Number((total / (wallMs / 1000)).toFixed(1)) : 0,
    avg,
    p50: pick(0.50),
    p95: pick(0.95),
    p99: pick(0.99),
    max: lat.length ? lat[lat.length - 1] : 0,
    errDist
  };
}

function fmtMetricLine(tag, m) {
  const errStr = m.failCount > 0 ? ` | LOI=${JSON.stringify(m.errDist)}` : "";
  return `   [${tag.padEnd(9)}] ${String(m.okCount).padStart(3)}/${String(m.total).padEnd(3)} OK | wall=${String(m.wallMs).padStart(5)}ms | ${String(m.rps).padStart(5)} req/s | avg=${m.avg}ms | p50=${m.p50}ms | p95=${m.p95}ms | max=${m.max}ms${errStr}`;
}

async function runWave(tasks, staggerMs = 0) {
  const t0 = Date.now();
  const n = tasks.length;
  const results = await Promise.all(
    tasks.map(async (fn, idx) => {
      if (staggerMs > 0 && n > 1) {
        // Phan bo deu tren cua so staggerMs de mo phong hoc sinh bam lech nhau tu nhien
        const delay = Math.floor((idx / n) * staggerMs);
        if (delay > 0) await sleep(delay);
      }
      return await fn();
    })
  );
  return { results, wallMs: Date.now() - t0 };
}

async function createAndReleaseDrillVault(adminJwt, title, qCountTarget) {
  const tryCounts = [...new Set([qCountTarget, 8, 5, 3].filter(x => x >= 1 && x <= qCountTarget))];
  for (const cnt of tryCounts) {
    const asm = await api(adminJwt, "POST", "/v1/vaults/assemble", {
      title,
      scope_id: "school",
      visibility_mode: "STRICT_BLIND",
      is_drill: true,
      duration_min: 45,
      shift_count: 1,
      codes_per_shift: 4,
      include_reserve: false,
      cells: [{ cell_id: "P6_MATH", subject_code: "TOAN", grade: 8, count: cnt }]
    });
    if (asm.status === 201 && asm.json?.vault_id && asm.json?.room_code) {
      const rel = await api(adminJwt, "POST", `/v1/vaults/${asm.json.vault_id}/release-shift`, { shift_no: 1 });
      if (rel.status === 200) {
        return { ok: true, vault_id: asm.json.vault_id, room_code: asm.json.room_code, qCount: cnt };
      }
      return { ok: false, error: `RELEASE_HTTP_${rel.status}` };
    }
    if (asm.status !== 409) {
      return { ok: false, error: `ASSEMBLE_HTTP_${asm.status}: ${(asm.txt || "").slice(0, 120)}` };
    }
  }
  return { ok: false, error: "INSUFFICIENT_DISTINCT_SLOTS" };
}

async function runScenario({ adminJwt, label, stage, roomCount, studentsPerRoom, staggerMs, qCountTarget }) {
  const totalStudents = roomCount * studentsPerRoom;
  console.log(`\n>>> [${label}] ${roomCount} phong x ${studentsPerRoom} HS = ${totalStudents} HS | gian cach=${staggerMs}ms`);

  // 1. Lap & phat de cho cac phong thi
  const rooms = [];
  for (let r = 1; r <= roomCount; r++) {
    const v = await createAndReleaseDrillVault(adminJwt, `[P6 ${label}] P${String(r).padStart(2, "0")} (${runTag})`, qCountTarget);
    if (!v.ok) {
      console.log(`   [FAIL] Khong tao duoc phong P${r}: ${v.error}`);
      return { label, stage, roomCount, studentsPerRoom, totalStudents, staggerMs, setupError: v.error, tripped: true };
    }
    rooms.push({ roomNo: r, classId: `8P${r}`, ...v });
  }
  console.log(`   [SETUP    ] Da mo ${rooms.length} phong (${rooms.map(x => x.room_code).join(", ")}) | ${rooms[0].qCount} cau Toan 8 that/de`);

  // 2. Song 1: JOIN-ROOM
  const studentDescriptors = [];
  for (const rm of rooms) {
    for (let i = 1; i <= studentsPerRoom; i++) {
      studentDescriptors.push({
        room: rm,
        sbd: `P6_${label.replace(/[^A-Z0-9]/gi, "")}_R${rm.roomNo}_S${String(i).padStart(3, "0")}_${runId}`
      });
    }
  }
  // Xao tron thu tu giua cac phong khi co stagger de mo phong thuc te cac phong vao dan xen
  if (staggerMs > 0 && roomCount > 1) {
    studentDescriptors.sort((a, b) => (a.sbd.slice(-8) > b.sbd.slice(-8) ? 1 : -1));
  }

  const wJoin = await runWave(
    studentDescriptors.map(sd => () =>
      api(null, "POST", "/v1/sessions/join-room", {
        room_code: sd.room.room_code,
        student_sbd: sd.sbd,
        class_id: sd.room.classId,
        shift_no: 1
      }).then(res => ({ sd, ...res }))
    ),
    staggerMs
  );
  const mJoin = calcMetrics(wJoin.results, wJoin.wallMs, r => r.status === 201 && Boolean(r.json?.session_id));
  console.log(fmtMetricLine("JOIN", mJoin));

  const activeSessions = wJoin.results.filter(r => r.status === 201 && r.json?.session_id);
  const uniquePhachs = new Set(activeSessions.map(r => r.json.phach_id)).size;

  // 3. Song 2: HEARTBEAT
  const wHb = await runWave(
    activeSessions.map((s, idx) => () => {
      const q0 = s.json.questions?.[0];
      const draft = {};
      if (q0?.question_id) {
        draft[q0.question_id] = q0.q_type === "tf" ? [true, false, true, false] : (q0.q_type === "short" ? "1" : (idx % 4));
      }
      return api(s.json.student_token, "POST", `/v1/sessions/${s.json.session_id}/heartbeat`, {
        lease_id: s.json.lease_id,
        draft_answers: draft
      });
    }),
    staggerMs
  );
  const mHb = calcMetrics(wHb.results, wHb.wallMs, r => r.status === 200);
  console.log(fmtMetricLine("HEARTBEAT", mHb));

  // 4. Song 3: SUBMIT
  const wSub = await runWave(
    activeSessions.map((s, idx) => () => {
      const answers = {};
      const essay_answers = {};
      for (const q of (s.json.questions || [])) {
        if (q.q_type === "mc") answers[q.question_id] = idx % 4;
        else if (q.q_type === "tf") answers[q.question_id] = [true, false, true, false];
        else if (q.q_type === "short") answers[q.question_id] = "1";
        else if (q.q_type === "essay") essay_answers[q.question_id] = { typed_content: { body: "Loi giai mau P6." } };
      }
      return api(s.json.student_token, "POST", `/v1/sessions/${s.json.session_id}/submit`, {
        lease_id: s.json.lease_id,
        answers,
        essay_answers
      });
    }),
    staggerMs
  );
  const mSub = calcMetrics(wSub.results, wSub.wallMs, r => r.status === 200 && r.json?.ok === true);
  console.log(fmtMetricLine("SUBMIT", mSub));

  // 5. Do do tre hoi phuc server ngay sau dot tai
  await sleep(1500);
  const healthAfter = await api(null, "GET", "/v1/health", null, 15000);
  console.log(`   [RECOVERY ] health=${healthAfter.status} (${healthAfter.ms}ms) | phach duy nhat=${uniquePhachs}/${activeSessions.length}`);

  const worstFailRate = Math.max(mJoin.failRate, mHb.failRate, mSub.failRate);
  const worstP95 = Math.max(mJoin.p95, mHb.p95, mSub.p95);
  const tripped = worstFailRate > CIRCUIT_MAX_FAIL_RATE || worstP95 > CIRCUIT_MAX_P95_MS || healthAfter.status !== 200;

  let grade = "XANH (AN TOAN)";
  if (worstFailRate > CIRCUIT_MAX_FAIL_RATE || worstP95 > CIRCUIT_MAX_P95_MS) grade = "DO (QUA TAI / CHAM NGUONG)";
  else if (worstFailRate > 0 || worstP95 > SAFE_P95_MS) grade = worstP95 <= USABLE_P95_MS ? "VANG (KHA DUNG)" : "CAM (CAN NGUONG)";

  console.log(`   [DANH GIA ] ${grade} | worstP95=${worstP95}ms | worstFail=${(worstFailRate * 100).toFixed(2)}%`);

  return {
    label, stage, roomCount, studentsPerRoom, totalStudents, staggerMs,
    mJoin, mHb, mSub, recoveryMs: healthAfter.ms, uniquePhachs,
    worstFailRate, worstP95, grade, tripped
  };
}

try {
  console.log(`\n================ VONG 6: DO TAI LEO THANG & DINH MUC SUC CHUA PHONG THI / TOAN TRUONG (${runTag}) ================`);

  // 1. Kiem tra san sang & Dang nhap Super Admin
  const ready = await api(null, "GET", "/v1/ready", null, 20000);
  console.log(`[INFRA] /v1/ready -> HTTP ${ready.status} (${ready.ms}ms) | ${(ready.txt || "").slice(0, 150)}`);

  const fb = await fbSignIn(adminEmail, adminPassword);
  if (!fb.ok || !fb.data.idToken) {
    console.error(`[FAIL] Dang nhap Firebase loi (${fb.status}): ${fb.data?.error?.message || "unknown"}`);
    process.exit(1);
  }
  const ex = await exchangeJwt(fb.data.idToken);
  if (!ex.ok || !ex.data.access_token) {
    console.error(`[FAIL] Exchange JWT loi (${ex.status})`);
    process.exit(1);
  }
  const adminJwt = ex.data.access_token;

  const qMeta = await api(adminJwt, "GET", "/v1/qbank/meta?subject_code=TOAN&grade=8&status=approved");
  const availQ = Array.isArray(qMeta.json?.items) ? qMeta.json.items.length : 0;
  const qCountTarget = Math.min(10, Math.max(3, availQ));
  console.log(`[BANK ] Kho Toan 8 approved tren Cloud Core: ${availQ} cau -> dung toi da ${qCountTarget} cau/de de mo phong de thi thuc te.`);

  const allReports = [];

  // -------------------------------------------------------------------------
  // CHANG A: SUC CHUA 1 PHONG THI (DINH SOC DONG LOAT 0s)
  // -------------------------------------------------------------------------
  console.log("\n================ CHANG A: DO SUC CHUA TOI DA 1 PHONG THI (DONG LOAT 0 GIAY) ================");
  const stageATiers = [
    { label: "A1_1PHONG_45HS",  students: 45 },
    { label: "A2_1PHONG_90HS",  students: 90 },
    { label: "A3_1PHONG_135HS", students: 135 }
  ];
  for (const t of stageATiers) {
    const rep = await runScenario({
      adminJwt, label: t.label, stage: "A_SINGLE_ROOM",
      roomCount: 1, studentsPerRoom: t.students, staggerMs: 0, qCountTarget
    });
    allReports.push(rep);
    if (rep.tripped) {
      console.log(`   [CIRCUIT BREAKER] Dung leo thang Chang A tai ${t.students} HS/phong de bao ve server.`);
      break;
    }
    await sleep(2500);
  }

  // -------------------------------------------------------------------------
  // CHANG B: SUC CHUA TOAN TRUONG (NHIEU PHONG SONG SONG - DINH SOC 0s)
  // -------------------------------------------------------------------------
  console.log("\n================ CHANG B: DO SUC CHUA TOAN TRUONG - NHIEU PHONG SONG SONG (0 GIAY) ================");
  const stageBTiers = [
    { label: "B1_4PHONG_180HS", rooms: 4, perRoom: 45 },
    { label: "B2_6PHONG_270HS", rooms: 6, perRoom: 45 },
    { label: "B3_8PHONG_360HS", rooms: 8, perRoom: 45 }
  ];
  let maxSafeSchoolBurst = 0;
  for (const t of stageBTiers) {
    const rep = await runScenario({
      adminJwt, label: t.label, stage: "B_SCHOOL_BURST",
      roomCount: t.rooms, studentsPerRoom: t.perRoom, staggerMs: 0, qCountTarget
    });
    allReports.push(rep);
    if (!rep.tripped) maxSafeSchoolBurst = t.rooms * t.perRoom;
    if (rep.tripped) {
      console.log(`   [CIRCUIT BREAKER] Dung leo thang Chang B tai ${t.rooms * t.perRoom} HS dong loat.`);
      break;
    }
    await sleep(3000);
  }

  // -------------------------------------------------------------------------
  // CHANG C: GIA LAP THI THAT TOAN TRUONG CO GIAN CACH TU NHIEN 20 GIAY
  // -------------------------------------------------------------------------
  console.log("\n================ CHANG C: THI THAT TOAN TRUONG CO GIAN CACH VAO PHONG 20 GIAY ================");
  const stageCTargets = maxSafeSchoolBurst >= 270
    ? [{ label: "C1_10PHONG_450HS_20S", rooms: 10, perRoom: 45, staggerMs: 20000 }]
    : [
        { label: "C1_6PHONG_270HS_20S", rooms: 6, perRoom: 45, staggerMs: 20000 },
        { label: "C2_8PHONG_360HS_20S", rooms: 8, perRoom: 45, staggerMs: 20000 }
      ];
  for (const t of stageCTargets) {
    await sleep(3000);
    const rep = await runScenario({
      adminJwt, label: t.label, stage: "C_SCHOOL_STAGGERED",
      roomCount: t.rooms, studentsPerRoom: t.perRoom, staggerMs: t.staggerMs, qCountTarget
    });
    allReports.push(rep);
    if (rep.tripped) {
      console.log(`   [CIRCUIT BREAKER] Dung leo thang Chang C tai ${t.rooms * t.perRoom} HS / ${t.staggerMs / 1000}s.`);
      break;
    }
  }

  // -------------------------------------------------------------------------
  // BANG TONG HOP & DINH MUC KHUYEN NGHI
  // -------------------------------------------------------------------------
  console.log("\n================ BANG TONG HOP KET QUA DO TAI VONG 6 ================");
  console.log("Kich ban                 | Tong HS | Gian cach | Join P95 | HB P95  | Sub P95  | Loi max | Danh gia");
  console.log("-------------------------+---------+-----------+----------+---------+----------+---------+---------------------------");
  for (const r of allReports) {
    if (r.setupError) {
      console.log(`${r.label.padEnd(24)} | ${String(r.totalStudents).padStart(7)} | ${String(r.staggerMs + "ms").padStart(9)} | SETUP_ERR: ${r.setupError}`);
      continue;
    }
    console.log(
      `${r.label.padEnd(24)} | ${String(r.totalStudents).padStart(7)} | ${String((r.staggerMs / 1000) + "s").padStart(9)} | ${String(r.mJoin.p95 + "ms").padStart(8)} | ${String(r.mHb.p95 + "ms").padStart(7)} | ${String(r.mSub.p95 + "ms").padStart(8)} | ${String((r.worstFailRate * 100).toFixed(1) + "%").padStart(7)} | ${r.grade}`
    );
  }

  // Tinh thong luong thuc te (Submit la nut co chai nang nhat)
  const validReps = allReports.filter(r => !r.setupError && r.mSub && r.mSub.okCount > 0);
  const peakJoinRps = validReps.length ? Math.max(...validReps.map(r => r.mJoin.rps)) : 0;
  const peakHbRps = validReps.length ? Math.max(...validReps.map(r => r.mHb.rps)) : 0;
  const peakSubRps = validReps.length ? Math.max(...validReps.map(r => r.mSub.rps)) : 0;

  const bestSafeA = allReports.filter(r => r.stage === "A_SINGLE_ROOM" && !r.setupError && r.worstFailRate === 0 && r.worstP95 <= SAFE_P95_MS).pop();
  const bestUsableA = allReports.filter(r => r.stage === "A_SINGLE_ROOM" && !r.setupError && r.worstFailRate <= 0.01 && r.worstP95 <= USABLE_P95_MS).pop();
  const bestSafeB = allReports.filter(r => r.stage === "B_SCHOOL_BURST" && !r.setupError && r.worstFailRate === 0 && r.worstP95 <= SAFE_P95_MS).pop();
  const bestUsableB = allReports.filter(r => r.stage === "B_SCHOOL_BURST" && !r.setupError && r.worstFailRate <= 0.01 && r.worstP95 <= USABLE_P95_MS).pop();
  const bestUsableC = allReports.filter(r => r.stage === "C_SCHOOL_STAGGERED" && !r.setupError && r.worstFailRate <= 0.01 && r.worstP95 <= USABLE_P95_MS).pop();

  console.log("\n================ THONG LUONG THUC TE & KHUYEN NGHI DINH MUC ================");
  console.log(`- Thong luong dinh do duoc: JOIN = ${peakJoinRps} HS/giay | HEARTBEAT = ${peakHbRps} HS/giay | SUBMIT = ${peakSubRps} HS/giay`);
  console.log(`- 1 PHONG THI (bam cung 1 giay): An toan <= ${bestSafeA ? bestSafeA.totalStudents : "<45"} HS | Kha dung toi da <= ${bestUsableA ? bestUsableA.totalStudents : (bestSafeA ? bestSafeA.totalStudents : "<45")} HS`);
  console.log(`- TOAN TRUONG (bam cung 1 giay): An toan <= ${bestSafeB ? bestSafeB.totalStudents : (bestSafeA ? bestSafeA.totalStudents : "<45")} HS | Kha dung toi da <= ${bestUsableB ? bestUsableB.totalStudents : (bestUsableA ? bestUsableA.totalStudents : "<45")} HS`);
  console.log(`- TOAN TRUONG (vao phong lech nhau 20 giay): Kha dung dat <= ${bestUsableC ? bestUsableC.totalStudents : (bestUsableB ? bestUsableB.totalStudents : "<180")} HS`);
  console.log(`- UOC TINH SUC CHUA DONG THOI KHI GIAN CACH 60 GIAY (dinh nop bai / vao thi 1 phut): ~${Math.round(peakSubRps * 60 * 0.7)} HS (bien an toan 70%)`);
  console.log(`================ KET THUC VONG 6 (${runTag}) ================`);
} catch (err) {
  console.error("[FATAL]", err && err.message ? err.message : err);
  process.exit(1);
}