import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { performance } from "node:perf_hooks";
import { generateParametricVariants, evalSafeFormula } from "../packages/core/parametric-engine.js";
import { FastQbankIndex } from "../packages/core/fast-qbank-index.js";
import { assembleMultiShiftVaults } from "../services/cloud-core/src/assembler.js";
import { TenantShardRouter } from "../services/cloud-core/src/sharding.js";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { MemoryRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt, canonicalJson, sha256Hex } from "../services/cloud-core/src/crypto.js";
import { createCampusRelayServer } from "../services/campus-relay/src/relay-server.js";

const root = process.cwd();
const schemaSrc = fs.readFileSync(path.join(root, "packages/core/schema-v2.js"), "utf8");
const mVer = schemaSrc.match(/SCHEMA_VERSION\s*=\s*"([^"]+)"/);
const SCHEMA_VERSION = mVer ? mVer[1] : "espkg-v2";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { console.log("  [PASS] " + name); passed++; }
  else { console.error("  [FAIL] " + name + (detail ? " -> " + detail : "")); failed++; }
}

function buildSignedEspkg(items, meta = {}) {
  const payload = {
    schema_version: SCHEMA_VERSION,
    rule_pack_version: "3.1.0",
    katex_version: "0.16.11",
    katex_precompiled: false,
    file_name: "gate9_scale.docx",
    created_at: new Date().toISOString(),
    meta,
    audit_summary: {
      total: items.length, passed_count: items.length, failed_count: 0,
      warn_count: 0, math_count: 0, asset_count: 0, audit_passed: true
    },
    assets: {},
    items: items.map(it => ({ ...it, audit: { ok: true, needs_review: false, math_count: 0, issues: [] } }))
  };
  return { ...payload, integrity_sha256: sha256Hex(canonicalJson(payload)) };
}

console.log("=== CONG 9: SCALE, PARAMETRIC, STIMULUS, ITEM ANALYTICS & CAMPUS RELAY GATE (v7.2) ===");

// SC1: Cum Ngu lieu chum (stimulus_id) — khong xe le & giu lien khoi dung thu tu 1->2->3 khi dao 4 ma de
{
  const mkB = (id, stimId, order, text) => ({
    meta: { id, grade: 8, subject_code: "ANH", q_type: "mc", taxonomy_tags: { bloom: "TH" }, folder_path: ["Reading"], stimulus_id: stimId, stimulus_order: order, verified_rev: 1, estimated_sec: 60 },
    content: { stem_html: text, options_json: ["A", "B", "C", "D"] },
    keys: { answer_payload: { correct_index: 0 } }
  });
  const bundles = [
    mkB("s1_q1", "STIM_PASSAGE_A", 1, "Reading A - Question 1"),
    mkB("s1_q2", "STIM_PASSAGE_A", 2, "Reading A - Question 2"),
    mkB("s1_q3", "STIM_PASSAGE_A", 3, "Reading A - Question 3"),
    mkB("ind_1", null, 0, "Independent grammar question alpha"),
    mkB("ind_2", null, 0, "Independent grammar question beta"),
    mkB("ind_3", null, 0, "Independent grammar question gamma")
  ];
  const out = assembleMultiShiftVaults({
    bundles,
    cells: [
      { grade: 8, subject_code: "ANH", q_type: "mc", bloom: "TH", stimulus_only: true, count: 3 },
      { grade: 8, subject_code: "ANH", q_type: "mc", bloom: "TH", count: 2 }
    ],
    shiftCount: 1,
    codesPerShift: 4,
    includeReserve: false,
    seed: 9001
  });
  let allContiguousOrdered = out.ok;
  if (out.ok) {
    for (const c of out.shifts[0].codes) {
      const idxs = c.clean_questions
        .map((q, idx) => ({ idx, sid: q.stimulus_id, ord: q.stimulus_order }))
        .filter(x => x.sid === "STIM_PASSAGE_A");
      if (idxs.length !== 3) allContiguousOrdered = false;
      if (!(idxs[1].idx === idxs[0].idx + 1 && idxs[2].idx === idxs[1].idx + 1)) allContiguousOrdered = false;
      if (!(idxs[0].ord === 1 && idxs[1].ord === 2 && idxs[2].ord === 3)) allContiguousOrdered = false;
    }
  }
  check(
    "SC1: Cum Ngu lieu chum (stimulus_id) — chon nguyen cum 3 cau khong xe le & giu lien mach thu tu 1->2->3 tren ca 4 ma de dao",
    allContiguousOrdered,
    JSON.stringify(out.ok ? out.shifts[0].codes.map(c => c.clean_questions.map(q => q.question_id)) : out)
  );
}

// SC2: Mau Tham so hoa (Parametric Template) — sinh 20 bien the doc lap, 100% chinh xac toan hoc, chan ma doc
{
  const tpl = {
    template_id: "TOAN8_RECT_AREA",
    q_type: "mc",
    level: "TH",
    folder_path: ["HinhHoc"],
    variables: {
      a: { min: 4, max: 14, step: 1 },
      b: { min: 3, max: 11, step: 1 }
    },
    constraints: ["a > b", "a + b <= 22"],
    stem_tpl: "Một mảnh vườn hình chữ nhật có chiều dài ${{a}}\\text{ m}$ và chiều rộng ${{b}}\\text{ m}$. Diện tích mảnh vườn là?",
    options_tpl: ["${{a * b}}\\text{ m}^2$", "${{2 * (a + b)}}\\text{ m}^2$", "${{a * b + a}}\\text{ m}^2$", "${{a * b - b}}\\text{ m}^2$"],
    correct_index: 0,
    hdg_tpl: "Diện tích $S = {{a}} \\cdot {{b}} = {{a * b}}\\text{ m}^2$."
  };
  const vars20 = generateParametricVariants(tpl, 20, 2026);
  const uniqueStems = new Set(vars20.map(v => v.stem_html));
  const mathExact = vars20.every(v => {
    const { a, b } = v.params_used;
    return a > b && (a + b) <= 22 && v.options[0] === `$${a * b}\\text{ m}^2$` && v.variant_group_id === "PARAM_TOAN8_RECT_AREA";
  });
  let unsafeBlocked = false;
  try { evalSafeFormula("process.exit(1)", {}); } catch { unsafeBlocked = true; }
  check(
    "SC2: Mau Tham so hoa sinh 20/20 bien the doc lap (100% dung so hoc, chung variant_group_id=PARAM_TOAN8_RECT_AREA, chan ma doc)",
    vars20.length === 20 && uniqueStems.size === 20 && mathExact && unsafeBlocked,
    JSON.stringify({ count: vars20.length, unique: uniqueStems.size, mathExact, unsafeBlocked })
  );
}

// SC3: Benchmark FastQbankIndex tren kho 5.000 cau (< 1.000 ms) + phat hien chinh xac 5 cap trung gan cai cam
{
  const subjects = ["TOAN", "KHTN", "TIN", "ANH", "VAN", "LSDL"];
  const blooms = ["NB", "TH", "VD", "VDC"];
  const topics = ["da_thuc", "hinh_chop", "dien_tro", "oxit", "vong_lap", "bang_tinh", "thi_qua_khu", "tho_luc_bat", "cach_mang", "khi_hau"];
  const bank5000 = [];
  for (let i = 0; i < 4995; i++) {
    const sub = subjects[i % subjects.length];
    const tp = topics[i % topics.length];
    const blk = Math.floor(i / 10);
    bank5000.push({
      id: `q_${i}`,
      grade: 6 + (i % 4),
      subject_code: sub,
      q_type: "mc",
      level: blooms[i % blooms.length],
      status: "approved",
      stem_html: `Đề bài ${tp} mã_${blk} phân_nhóm_${i % 97} hệ_số_${i} kiểm_tra_${sub.toLowerCase()} nội_dung_đặc_trưng_${i * 7}`
    });
  }
  // Cai cam 5 cap trung gan (sua nhe 1 tu trong 10 tu -> Jaccard ~ 0.82)
  const expectedIds = [];
  for (let k = 0; k < 5; k++) {
    const base = bank5000[k * 500 + 10];
    const dupId = `q_near_dup_${k}`;
    bank5000.push({
      ...base,
      id: dupId,
      stem_html: base.stem_html.replace("Đề bài", "Câu hỏi") + " bổ_sung"
    });
    expectedIds.push([base.id, dupId]);
  }

  const t0 = performance.now();
  const idx = new FastQbankIndex();
  idx.build(bank5000);
  const filtered = idx.query({ grade: 8, subject_code: "TOAN", bloom: "VD" });
  const dups = idx.findNearDuplicates(0.75);
  const elapsedMs = Math.round(performance.now() - t0);

  const foundAll5 = expectedIds.every(([a, b]) => dups.some(p => (p.idA === a && p.idB === b) || (p.idA === b && p.idB === a)));
  check(
    `SC3: Benchmark kho 5.000 cau (Build + Loc da dieu kien + Quet trung gan) trong ${elapsedMs}ms (< 1.000ms) & bat du 5/5 cap trung`,
    elapsedMs < 1000 && filtered.length > 0 && foundAll5,
    JSON.stringify({ elapsedMs, filtered: filtered.length, dupsFound: dups.length, foundAll5 })
  );
}

// SC5: Sharding Da truong (Bulkhead Isolation cell_01 vs cell_02)
{
  const router = new TenantShardRouter();
  router.registerTenant("school_alpha", "cell_01", "vn-haiphong");
  router.registerTenant("school_beta", "cell_02", "vn-hanoi");
  const st1 = router.getStoreForSchool("school_alpha");
  const st2 = router.getStoreForSchool("school_beta");
  st1.insertSplitQuestion({ school_id: "school_alpha", uid: "u1" }, {
    meta: { grade: 8, subject_code: "TOAN", q_type: "mc", precheck_sha256: "a".repeat(64) },
    content: { stem_html: "Alpha only" },
    keys: { answer_payload: { correct_index: 0 } }
  });
  const stats = router.getCellStats();
  check(
    "SC5: Sharding Da truong (Bulkhead Isolation: cell_01 & cell_02 la 2 khoang vat ly doc lap, 0 ro ri cheo)",
    st1 !== st2 && stats.cell_01.qbank_count === 1 && stats.cell_02.qbank_count === 0,
    JSON.stringify(stats)
  );
}

// SC4 (Item Analytics p, D) + SC6 (Campus Relay chiu dut mang WAN 100% + ky SHA-256)
const JWT_SECRET = "gate9-secret";
const MASTER_KEY = "gate9-kms-master-key-32bytes-ok";
const store = new MemoryRlsStore();
const cloudServer = createCloudCoreServer({ store, jwtSecret: JWT_SECRET, masterKey: MASTER_KEY });
await new Promise(r => cloudServer.listen(0, "127.0.0.1", r));
const cloudPort = cloudServer.address().port;

// Proxy WAN co cong tac ngat mang 100% (khi wanOnline=false -> huy socket ngay lap tuc!)
let wanOnline = true;
let wanCallsWhileOffline = 0;
const wanProxy = http.createServer((req, res) => {
  if (!wanOnline) {
    wanCallsWhileOffline++;
    req.socket.destroy();
    return;
  }
  const fwd = http.request({
    hostname: "127.0.0.1",
    port: cloudPort,
    path: req.url,
    method: req.method,
    headers: req.headers
  }, upRes => {
    res.writeHead(upRes.statusCode || 500, upRes.headers);
    upRes.pipe(res);
  });
  fwd.on("error", () => { try { res.writeHead(502); res.end(); } catch {} });
  req.pipe(fwd);
});
await new Promise(r => wanProxy.listen(0, "127.0.0.1", r));
const proxyUrl = `http://127.0.0.1:${wanProxy.address().port}`;

const relayServer = createCampusRelayServer({ relayId: "relay_hp_01", cloudBaseUrl: proxyUrl });
await new Promise(r => relayServer.listen(0, "127.0.0.1", r));
const relayUrl = `http://127.0.0.1:${relayServer.address().port}`;

async function jfetch(base, method, urlPath, token, body = null) {
  const headers = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;
  if (body !== null) headers["Content-Type"] = "application/json";
  const resp = await fetch(base + urlPath, { method, headers, body: body !== null ? JSON.stringify(body) : undefined });
  const text = await resp.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: resp.status, json, text };
}

try {
  const tokBoard = signJwt({ uid: "u_board", school_id: "sch_HP", academic_year_id: "2026-2027", scopes: ["exam_board", "school_admin"] }, JWT_SECRET);
  const tokProc  = signJwt({ uid: "u_proc",  school_id: "sch_HP", academic_year_id: "2026-2027", scopes: ["proctor"] }, JWT_SECRET);

  // Nap 4 cau Toan de kiem tra ca Item Analytics (SC4) lan Campus Relay (SC6)
  const pkg = buildSignedEspkg([
    { type: "mc", level: "TH", folder_path: ["C1"], stem_html: "SECRET_Q_GOOD: Cau phan hoa tot", options: ["A0", "A1", "A2", "A3"], correct_index: 0 },
    { type: "mc", level: "TH", folder_path: ["C1"], stem_html: "SECRET_Q_BADKEY: Cau nghi sai dap an", options: ["B0", "B1", "B2", "B3"], correct_index: 0 },
    { type: "mc", level: "NB", folder_path: ["C1"], stem_html: "SECRET_Q_NB_HARD: Cau NB qua kho", options: ["C0", "C1", "C2", "C3"], correct_index: 0 },
    { type: "mc", level: "VD", folder_path: ["C1"], stem_html: "SECRET_Q_VD_EASY: Cau VD qua de", options: ["D0", "D1", "D2", "D3"], correct_index: 0 }
  ], { grade: 8, subject_code: "TOAN" });

  await jfetch(proxyUrl, "POST", "/v1/qbank/import-espkg", tokBoard, { espkg: pkg, grade: 8, subject_code: "TOAN", pool_visibility: "exam_restricted", reviewer_uid: "u_rev" });
  const rV = await jfetch(proxyUrl, "POST", "/v1/vaults/assemble", tokBoard, {
    title: "Thi Tap trung Diem truong mang yeu",
    scope_id: "school",
    visibility_mode: "STRICT_BLIND",
    shift_count: 1,
    codes_per_shift: 1,
    include_reserve: false,
    cells: [
      { grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "TH", count: 2 },
      { grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "NB", count: 1 },
      { grade: 8, subject_code: "TOAN", q_type: "mc", bloom: "VD", count: 1 }
    ]
  });
  const vaultId = rV.json.vault_id;

  // SC6a: Relay tai truoc goi ma hoa -> MU 100% (chua mo khoa thi sinh vao bi chan 403)
  const rPref = await jfetch(relayUrl, "POST", "/lan/admin/prefetch", null, { vault_id: vaultId, shift_no: 1, cloud_token: tokProc });
  const cachedBlobStr = JSON.stringify([...relayServer.__debugState().cachedEnvelopes.values()]);
  const blindBeforeKey = !cachedBlobStr.includes("SECRET_Q_");
  const rLanLocked = await jfetch(relayUrl, "POST", "/lan/sessions/start", null, { vault_id: vaultId, shift_no: 1, student_sbd: "S01" });

  // SC6b: Phat de tren Cloud -> Relay nhan dung chuoi khoa DEK (< 400 byte) -> Giai ma trong RAM
  await jfetch(proxyUrl, "POST", `/v1/vaults/${vaultId}/release-shift`, tokBoard, { shift_no: 1 });
  const rUnlock = await jfetch(relayUrl, "POST", "/lan/admin/unlock-key", null, { vault_id: vaultId, shift_no: 1, cloud_token: tokProc });

  // SC6c: NGAT HOAN TOAN MANG WAN (100% OFFLINE) -> 40 hoc sinh thi, luu nhap & nop bai qua LAN
  wanOnline = false;
  let lanOkCount = 0;
  const receipts = [];
  const sampleQs = [];
  for (let i = 1; i <= 40; i++) {
    const sbd = `HP8A${String(i).padStart(2, "0")}`;
    const rStart = await jfetch(relayUrl, "POST", "/lan/sessions/start", null, { vault_id: vaultId, shift_no: 1, student_sbd: sbd, class_id: "8A" });
    if (rStart.status !== 201) continue;
    const qs = rStart.json.questions;
    if (!sampleQs.length) sampleQs.push(...qs);

    // Xac dinh vi tri phuong an "A0/B0/C0/D0" (phuong an dung goc index=0 sau khi dao)
    const findOpt = (q, text) => q.options_json.indexOf(text);
    const qGood = qs.find(q => q.stem_html.includes("SECRET_Q_GOOD"));
    const qBad  = qs.find(q => q.stem_html.includes("SECRET_Q_BADKEY"));
    const qNbH  = qs.find(q => q.stem_html.includes("SECRET_Q_NB_HARD"));
    const qVdE  = qs.find(q => q.stem_html.includes("SECRET_Q_VD_EASY"));

    // 20 HS gioi (i <= 20) vs 20 HS yeu (i > 20) de kiem tra Item Analytics p & D
    const isHigh = i <= 20;
    const ans = {
      [qGood.question_id]: isHigh ? findOpt(qGood, "A0") : findOpt(qGood, "A1"),                 // p=0.50, D=+1.00 (Tot)
      [qBad.question_id]:  isHigh ? findOpt(qBad, "B1")  : findOpt(qBad, "B0"),                  // D < 0 (Nghi sai dap an!)
      [qNbH.question_id]:  i <= 4 ? findOpt(qNbH, "C0")  : findOpt(qNbH, "C1"),                  // p=0.10 (NB qua kho!)
      [qVdE.question_id]:  i <= 38 ? findOpt(qVdE, "D0") : findOpt(qVdE, "D1")                   // p=0.95 (VD qua de!)
    };
    await jfetch(relayUrl, "POST", `/lan/sessions/${rStart.json.session_id}/heartbeat`, null, { lease_id: rStart.json.lease_id, draft_answers: ans });
    const rSub = await jfetch(relayUrl, "POST", `/lan/sessions/${rStart.json.session_id}/submit`, null, { lease_id: rStart.json.lease_id, answers: {} });
    if (rSub.status === 200 && rSub.json.relay_receipt_sha256) {
      lanOkCount++;
      receipts.push(rSub.json.relay_receipt_sha256);
    }
  }

  // SC6d: KHOI PHUC MANG WAN -> Dong bo toan bo 40 bai da ky len Cloud + thu chong gia mao bien lai SHA-256
  wanOnline = true;
  const rSync = await jfetch(relayUrl, "POST", "/lan/admin/sync-to-cloud", null, { vault_id: vaultId, cloud_token: tokProc });
  const rTamperSync = await jfetch(proxyUrl, "POST", "/v1/relay/sync-submissions", tokProc, {
    relay_id: "relay_hp_01",
    vault_id: vaultId,
    records: [{ payload: { session_id: "forged", answers: { x: 1 } }, relay_receipt_sha256: "0".repeat(64) }]
  });

  check(
    "SC6: Tram Dem LAN Campus Relay (tai truoc mu 100%, nhan khoa DEK < 400B, 40/40 HS thi khi DUT WAN 100% [0 WAN calls], dong bo SHA-256 & chan gia mao 400)",
    rPref.status === 200 && blindBeforeKey && rLanLocked.status === 403 &&
    rUnlock.status === 200 && rUnlock.json.key_payload_bytes > 0 && rUnlock.json.key_payload_bytes < 400 &&
    lanOkCount === 40 && wanCallsWhileOffline === 0 &&
    rSync.status === 200 && rSync.json.synced_count === 40 && rTamperSync.status === 400,
    JSON.stringify({ blindBeforeKey, keyBytes: rUnlock.json && rUnlock.json.key_payload_bytes, lanOkCount, wanCallsWhileOffline, synced: rSync.json && rSync.json.synced_count, tamper: rTamperSync.status })
  );

  // SC4: Tinh lai Item Analytics (p, D) tu 40 bai vua dong bo -> cap nhat nguoc qbank_meta & bat du 3 co bat thuong
  const rAna = await jfetch(proxyUrl, "POST", "/v1/analytics/items/recompute", tokBoard, { vault_id: vaultId });
  const anaItems = (rAna.json && rAna.json.items) || [];
  const qGoodId = sampleQs.find(q => q.stem_html.includes("SECRET_Q_GOOD")).question_id;
  const qBadId  = sampleQs.find(q => q.stem_html.includes("SECRET_Q_BADKEY")).question_id;
  const qNbHId  = sampleQs.find(q => q.stem_html.includes("SECRET_Q_NB_HARD")).question_id;
  const qVdEId  = sampleQs.find(q => q.stem_html.includes("SECRET_Q_VD_EASY")).question_id;

  const rGood = anaItems.find(x => x.question_id === qGoodId);
  const rBad  = anaItems.find(x => x.question_id === qBadId);
  const rNbH  = anaItems.find(x => x.question_id === qNbHId);
  const rVdE  = anaItems.find(x => x.question_id === qVdEId);
  const updatedMeta = store.qbankMeta.get(qGoodId);

  check(
    "SC4: Vong lap Item Analytics (p, D) cap nhat nguoc qbank_meta & bat du 3 co bat thuong (D<0.15 nghi sai dap an, NB qua kho p=0.1, VD qua de p=0.95)",
    rAna.status === 200 && rAna.json.student_count === 40 &&
    rGood && rGood.empirical_p === 0.5 && rGood.empirical_d >= 0.5 && rGood.flags.length === 0 &&
    rBad && rBad.flags.includes("SUSPECT_BAD_KEY_OR_POOR_DISCRIM") &&
    rNbH && rNbH.flags.includes("TOO_HARD_FOR_NB") &&
    rVdE && rVdE.flags.includes("TOO_EASY_FOR_VD") &&
    updatedMeta && updatedMeta.empirical_p === 0.5,
    JSON.stringify({ rGood, rBad, rNbH, rVdE })
  );
} finally {
  relayServer.close();
  wanProxy.close();
  cloudServer.close();
}

// SC7: Kiem toan tinh SQL Schema 003_v72_scale_sharding.sql
const sql72 = fs.readFileSync(path.join(root, "services/cloud-core/sql/003_v72_scale_sharding.sql"), "utf8");
const hasTables = ["tenant_registry", "stimuli", "parametric_templates", "campus_relays", "relay_sync_batches"].every(t => sql72.includes(`CREATE TABLE IF NOT EXISTS ${t}`));
const hasRls72 = sql72.includes("ENABLE ROW LEVEL SECURITY") && sql72.includes("FORCE ROW LEVEL SECURITY") && sql72.includes("app.current_school_id");
check(
  "SC7: Luoc do PostgreSQL RLS Vong 4 (003_v72_scale_sharding.sql) du 5 bang & FORCE ROW LEVEL SECURITY",
  hasTables && hasRls72
);

console.log(`\n=== KET QUA CONG 9 (SCALE, PARAMETRIC, STIMULUS, ANALYTICS & CAMPUS RELAY): ${passed} PASS / ${failed} FAIL ===`);
if (failed > 0) process.exit(1);