// EduShield v8.8 — Vong 7: Kiem thu Tich hop Sau (PostgreSQL 16 THAT + FORCE RLS + E2E Trinh duyet That Chrome/Edge CDP)
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { spawn } from "node:child_process";
import pg from "pg";
import EmbeddedPostgres from "embedded-postgres";
import { runSqlMigrations } from "../services/cloud-core/src/migrate.js";
import { PostgresRlsStore } from "../services/cloud-core/src/store-rls.js";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";

const ROOT = process.cwd();
const SECRET = "edushield-v88-round7-secret";
const SCHOOL_A = "11111111-1111-4111-8111-111111111111";
const SCHOOL_B = "22222222-2222-4222-8222-222222222222";

const BROWSER_BIN = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
].find(p => fs.existsSync(p));

const sleep = ms => new Promise(r => setTimeout(r, ms));

function makeTok(claims) {
  return signJwt({ academic_year_id: "2026-2027", school_id: SCHOOL_A, ...claims }, SECRET, 3600);
}

class CdpClient {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.listeners = []; }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
    this.ws.addEventListener("message", ev => {
      const m = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString());
      if (m.id && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) rej(new Error(m.error.message || JSON.stringify(m.error)));
        else res(m.result);
      } else if (m.method) {
        for (const fn of this.listeners) fn(m);
      }
    });
  }
  onEvent(fn) { this.listeners.push(fn); }
  send(method, params = {}, sessionId = null) {
    const id = ++this.id;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    this.ws.send(JSON.stringify(msg));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
  close() { try { this.ws.close(); } catch {} }
}

async function evalJs(cdp, sid, expr) {
  const r = await cdp.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, sid);
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.text + " | " + (r.exceptionDetails.exception?.description || ""));
  }
  return r.result ? r.result.value : undefined;
}

async function waitFor(cdp, sid, predExpr, timeoutMs = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const ok = await evalJs(cdp, sid, `Boolean((() => { try { return ${predExpr}; } catch { return false; } })())`);
    if (ok) return true;
    await sleep(120);
  }
  return false;
}

function buildMockFirebaseCoreJs() {
  return `
const qs = new URLSearchParams(location.search || "");
const roleKey = qs.get("mock_role") || "lead";
const PROFILES = {
  lead: {
    uid: "lead_toan", email: "lead@school.edu.vn", name: "Co Lan (To truong)",
    roles: { subject_teacher: true, dept_head: true },
    scopes: {
      subjects: { TOAN: true },
      classes: { "8A": true, "8B": true, "8C": true },
      teaching_assignments: { "8A": { TOAN: true }, "8B": { TOAN: true }, "8C": { TOAN: true } }
    }
  },
  member: {
    uid: "gv_toan", email: "gv@school.edu.vn", name: "Thay Minh (GV Toan)",
    roles: { subject_teacher: true },
    scopes: {
      subjects: { TOAN: true },
      classes: { "8A": true, "8B": true },
      teaching_assignments: { "8A": { TOAN: true }, "8B": { TOAN: true } }
    }
  },
  admin: {
    uid: "bgh_admin", email: "bgh@school.edu.vn", name: "Hieu truong (BGH)",
    roles: { sys_admin: true, exam_board: true },
    scopes: { subjects: { TOAN: true } }
  }
};
const activeProfile = PROFILES[roleKey] || PROFILES.lead;
const rtdb = {
  mobile_users: {
    lead_toan: PROFILES.lead,
    gv_toan: PROFILES.member,
    bgh_admin: PROFILES.admin
  },
  mobile_rbac: {
    users: {
      lead_toan: PROFILES.lead,
      gv_toan: PROFILES.member,
      bgh_admin: PROFILES.admin
    }
  },
  users: {
    lead_toan: PROFILES.lead,
    gv_toan: PROFILES.member,
    bgh_admin: PROFILES.admin
  },
  mobile_school: {
    config: { school_name: "THCS EduShield E2E", academic_year: "2026-2027" },
    subjects: { TOAN: { name: "Toán học" }, TIN: { name: "Tin học" } },
    student_bank: {
      sbd_8A01: { sbd: "8A01", name: "Nguyen An", dob: "01/01/2013", class_name: "8A", grade: "8" },
      sbd_8A02: { sbd: "8A02", name: "Tran Binh", dob: "02/02/2013", class_name: "8A", grade: "8" },
      sbd_8B01: { sbd: "8B01", name: "Le Chi", dob: "03/03/2013", class_name: "8B", grade: "8" },
      sbd_8B02: { sbd: "8B02", name: "Pham Dung", dob: "04/04/2013", class_name: "8B", grade: "8" },
      sbd_8C01: { sbd: "8C01", name: "Hoang Em", dob: "05/05/2013", class_name: "8C", grade: "8" }
    }
  },
  mobile_quick_exams: {},
  mobile_sessions: {}
};

window.__mockRtdb = rtdb;
function normPath(p) { return String(p || "").replace(/^\\/+|\\/+$/g, ""); }
function getByPath(p) {
  const parts = normPath(p).split("/").filter(Boolean);
  let cur = rtdb;
  for (const k of parts) { if (cur == null || typeof cur !== "object") return null; cur = cur[k]; }
  return cur === undefined ? null : structuredClone(cur);
}
function setByPath(p, val) {
  const parts = normPath(p).split("/").filter(Boolean);
  if (!parts.length) return;
  let cur = rtdb;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== "object") cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  if (val === null) delete cur[parts[parts.length - 1]];
  else cur[parts[parts.length - 1]] = structuredClone(val);
}

const mockUser = {
  uid: activeProfile.uid,
  email: activeProfile.email,
  displayName: activeProfile.name,
  getIdToken: async () => "mock_fb_id_token"
};
export const firebaseConfig = { projectId: "edushield-lab" };
export const app = { name: "mock-app" };
export const auth = { currentUser: mockUser };
export const db = { __mock: true };
export function ref(_db, p) { return { path: normPath(p) }; }
export async function get(r) { const v = getByPath(r.path); return { exists: () => v !== null, val: () => v }; }
export async function set(r, v) { setByPath(r.path, v); }
export async function update(r, patch) {
  const cur = getByPath(r.path) || {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (k.includes("/")) setByPath(r.path + "/" + k, v);
    else cur[k] = v;
  }
  setByPath(r.path, cur);
}
export async function push(r, v) {
  const key = "push_" + Math.random().toString(36).slice(2, 9);
  if (v !== undefined) setByPath(r.path + "/" + key, v);
  return { key, path: r.path + "/" + key };
}
export async function remove(r) { setByPath(r.path, null); }
export function onValue(r, cb) {
  const t = setTimeout(() => { const v = getByPath(r.path); cb({ exists: () => v !== null, val: () => v }); }, 5);
  return () => clearTimeout(t);
}
export function onAuthStateChanged(_auth, cb) {
  setTimeout(() => cb(mockUser), 10);
  return () => {};
}
export async function signInWithEmailAndPassword() { return { user: mockUser }; }
export async function signOut() {}
export async function createTeacherAccount() { return { uid: "new_t" }; }
`;
}

export async function runRound7RealPgAndBrowser(check) {
  const pgPort = 15850 + Math.floor(Math.random() * 350);
  const pgDataDir = path.join(ROOT, "_backups", `_tmp_pg16_r7_${pgPort}`);
  fs.rmSync(pgDataDir, { recursive: true, force: true });

  const embeddedPg = new EmbeddedPostgres({
    databaseDir: pgDataDir,
    user: "postgres",
    password: "es_pg_admin_password",
    port: pgPort,
    persistent: false
  });

  let adminPool = null;
  let appPool = null;
  let cloudSrv = null;
  let webSrv = null;
  let browserProc = null;
  let cdp = null;
  let tmpProf = "";

  try {
    // ==================== 7A: REAL POSTGRESQL 16 + FORCE RLS ====================
    await embeddedPg.initialise();
    await embeddedPg.start();

    const initPool = new pg.Pool({ connectionString: `postgres://postgres:es_pg_admin_password@127.0.0.1:${pgPort}/postgres`, max: 2 });
    try {
      await initPool.query(`CREATE DATABASE edushield_r7 WITH ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0`);
    } finally {
      await initPool.end();
    }

    const adminUrl = `postgres://postgres:es_pg_admin_password@127.0.0.1:${pgPort}/edushield_r7`;
    const appUrl = `postgres://edushield_app:es_app_rls_pass@127.0.0.1:${pgPort}/edushield_r7`;
    adminPool = new pg.Pool({ connectionString: adminUrl, max: 5 });

    const m1 = await runSqlMigrations(adminPool);
    const m2 = await runSqlMigrations(adminPool);
    check(
      `PG16 That: Chay du Migrations 001->009 (lan 1 applied=${m1.applied.length}, lan 2 skipped=${m2.skipped.length})`,
      m1.applied.length >= 9 && m2.applied.length === 0 && m2.skipped.length === m1.applied.length,
      JSON.stringify({ m1: m1.applied.length, m2 })
    );

    const rlsCheck = await adminPool.query(`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN ('qbank_tree_nodes', 'qbank_meta', 'qbank_tier_state', 'question_usage_log')
    `);
    const rlsMap = Object.fromEntries(rlsCheck.rows.map(r => [r.relname, r.relrowsecurity && r.relforcerowsecurity]));
    check(
      "PG16 That: FORCE ROW LEVEL SECURITY bat 100% tren qbank_tree_nodes & cac bang ngan hang",
      rlsMap.qbank_tree_nodes === true && rlsMap.qbank_meta === true && rlsMap.qbank_tier_state === true && rlsMap.question_usage_log === true,
      JSON.stringify(rlsMap)
    );

    await adminPool.query(`
      INSERT INTO tenants (school_id, school_code, school_name, kms_key_alias)
      VALUES ($1, 'SCH_A', 'THCS Nguyen Du', 'kms-a'), ($2, 'SCH_B', 'THCS Le Loi', 'kms-b')
      ON CONFLICT (school_id) DO NOTHING;
    `, [SCHOOL_A, SCHOOL_B]);

    await adminPool.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edushield_app') THEN
          CREATE ROLE edushield_app LOGIN PASSWORD 'es_app_rls_pass' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
        END IF;
      END $$;
      GRANT USAGE ON SCHEMA public TO edushield_app;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO edushield_app;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO edushield_app;
    `);

    appPool = new pg.Pool({ connectionString: appUrl, max: 10 });
    const pgStore = new PostgresRlsStore(appPool);
    cloudSrv = createCloudCoreServer({ store: pgStore, jwtSecret: SECRET });
    await new Promise(r => cloudSrv.listen(0, "127.0.0.1", r));
    const cloudBase = "http://127.0.0.1:" + cloudSrv.address().port;

    async function api(method, p, token, body = null) {
      const r = await fetch(cloudBase + p, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {})
        },
        body: body !== null ? JSON.stringify(body) : undefined
      });
      const data = await r.json().catch(() => ({}));
      return { status: r.status, data };
    }

    const tAdminA = makeTok({ uid: "bgh_admin", name: "Hieu truong", scopes: ["school_admin", "exam_board"] });
    const tLeadA = makeTok({ uid: "lead_toan", name: "Co Lan", scopes: ["examiner", "dept_lead"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });
    const tMemA = makeTok({ uid: "gv_toan", name: "Thay Minh", scopes: ["examiner"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });
    const tAdminB = makeTok({ uid: "adm_b", name: "Admin B", school_id: SCHOOL_B, scopes: ["school_admin", "exam_board"] });

    await api("POST", "/v1/qbank/groups/members", tAdminA, {
      subject_group: "TOAN",
      members: [
        { user_uid: "lead_toan", display_name: "Co Lan", role_in_group: "lead", is_active: true },
        { user_uid: "gv_toan", display_name: "Thay Minh", role_in_group: "member", is_active: true }
      ]
    });

    const n1 = await api("POST", "/v1/qbank/tree", tLeadA, { subject_group: "TOAN", grade: 8, title: "Chương 1. Đa thức", sort_order: 1 });
    const n2 = await api("POST", "/v1/qbank/tree", tLeadA, { subject_group: "TOAN", grade: 8, parent_id: n1.data.node.node_id, title: "Bài 1. Đơn thức", sort_order: 1 });
    const treeB = await api("GET", "/v1/qbank/tree?subject_group=TOAN&grade=8", tAdminB);

    const impPg = await api("POST", "/v1/qbank/personal/import", tMemA, {
      subject_group: "TOAN", grade: 8, folder_path: ["Chương 1. Đa thức", "Bài 1. Đơn thức"],
      items: [
        { type: "mc", level: "NB", stem_html: "BI_MAT_PG16_TOAN8: Bậc của đơn thức $3x^2y^3$ là?", options: ["2", "3", "5", "6"], correct_index: 2 },
        { type: "mc", level: "NB", stem_html: "BI_MAT_PG16_TOAN8: Bậc của đơn thức $3x^2y^3$ là?", options: ["2", "3", "5", "6"], correct_index: 2 },
        { type: "mc", level: "TH", stem_html: "Thu gọn đơn thức $2x^2 \\cdot 3x$ được kết quả nào?", options: ["5x^3", "6x^3", "6x^2", "5x^2"], correct_index: 1 }
      ]
    });
    const q1Id = impPg.data.items[0].question_id;
    const q2Id = impPg.data.items[1].question_id;

    // T1 -> T2 -> reject -> rev=2 -> T2 -> approve 2/2 -> T3 tren PG16 that
    await api("POST", `/v1/qbank/tier/questions/${q1Id}/share`, tMemA, {});
    await api("POST", `/v1/qbank/tier/questions/${q1Id}/reject`, tLeadA, { reason: "Chinh sua chinh ta" });
    const edPg = await api("PUT", `/v1/qbank/tier/questions/${q1Id}`, tMemA, { stem_html: "BI_MAT_PG16_TOAN8: Bậc của đơn thức $3x^2y^3$ là bao nhiêu?" });
    await api("POST", `/v1/qbank/tier/questions/${q1Id}/share`, tMemA, {});
    const appPg = await api("POST", `/v1/qbank/tier/questions/${q1Id}/approve`, tLeadA, {});
    // Dua q2 len T2 de co du lieu cho tab T2 khi mo trinh duyet
    await api("POST", `/v1/qbank/tier/questions/${q2Id}/share`, tMemA, {});

    const [pgT1, pgT2, pgT3, pgB3] = await Promise.all([
      api("GET", "/v1/qbank/tier/personal?subject_group=TOAN&grade=8", tMemA),
      api("GET", "/v1/qbank/tier/group?subject_group=TOAN&grade=8", tLeadA),
      api("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8", tLeadA),
      api("GET", "/v1/qbank/tier/school?subject_group=TOAN&grade=8", tAdminB)
    ]);
    check(
      "PG16 That (NOBYPASSRLS): Zero-Copy (T1=0, T2=1, T3=1, rev=2, bo qua 1 trung) & Cach ly RLS Truong A <-> B",
      n1.status === 200 && n2.status === 200 && treeB.data.count === 0 &&
      impPg.data.imported_count === 2 && impPg.data.skipped_duplicates === 1 &&
      edPg.data.state.current_rev === 2 && appPg.data.state.school_published === true &&
      pgT1.data.count === 0 && pgT2.data.count === 1 && pgT3.data.count === 1 && pgB3.status === 403,
      JSON.stringify({ t1: pgT1.data.count, t2: pgT2.data.count, t3: pgT3.data.count, b3: pgB3.status })
    );

    // ==================== 7B: E2E TRINH DUYET THAT (CHROME / EDGE CDP) ====================
    if (!BROWSER_BIN) {
      check("E2E Trinh duyet that (Chrome/Edge CDP)", false, "Khong tim thay chrome.exe/msedge.exe");
      return;
    }

    const mockFbCore = buildMockFirebaseCoreJs();
    const mime = {
      ".html": "text/html;charset=utf-8",
      ".js": "application/javascript;charset=utf-8",
      ".mjs": "application/javascript;charset=utf-8",
      ".css": "text/css;charset=utf-8",
      ".json": "application/json;charset=utf-8",
      ".svg": "image/svg+xml"
    };

    // Static server + Proxy /v1/* sang Cloud Core + PG16 THAT (cung origin -> 0 CORS)
    webSrv = http.createServer(async (req, res) => {
      try {
        const u = new URL(req.url, "http://127.0.0.1");
        if (u.pathname.startsWith("/v1/")) {
          const chunks = [];
          for await (const ch of req) chunks.push(ch);
          const bodyBuf = Buffer.concat(chunks);
          const headers = {};
          if (req.headers.authorization) headers.authorization = req.headers.authorization;
          if (req.headers["content-type"]) headers["content-type"] = req.headers["content-type"];
          const up = await fetch(cloudBase + u.pathname + u.search, {
            method: req.method,
            headers,
            body: ["GET", "HEAD"].includes(req.method) ? undefined : bodyBuf
          });
          const outBuf = Buffer.from(await up.arrayBuffer());
          res.writeHead(up.status, { "Content-Type": up.headers.get("content-type") || "application/json" });
          return res.end(outBuf);
        }
        if (u.pathname === "/portal/shared/firebase-core.js") {
          res.writeHead(200, { "Content-Type": mime[".js"] });
          return res.end(mockFbCore);
        }
        const rel = u.pathname.replace(/^\/+/, "");
        const abs = path.resolve(ROOT, rel);
        if (!abs.startsWith(path.resolve(ROOT)) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
          res.writeHead(404);
          return res.end("Not found");
        }
        res.writeHead(200, { "Content-Type": mime[path.extname(abs)] || "application/octet-stream" });
        res.end(fs.readFileSync(abs));
      } catch (e) {
        res.writeHead(500);
        res.end(e.message);
      }
    });
    await new Promise(r => webSrv.listen(0, "127.0.0.1", r));
    const webUrl = "http://127.0.0.1:" + webSrv.address().port;

    tmpProf = fs.mkdtempSync(path.join(os.tmpdir(), "es_v88_r7_cdp_"));
    const dbgPort = 19650 + Math.floor(Math.random() * 250);
    browserProc = spawn(BROWSER_BIN, [
      "--headless=new", "--disable-gpu", "--no-sandbox",
      "--remote-debugging-port=" + dbgPort,
      "--user-data-dir=" + tmpProf,
      "about:blank"
    ], { stdio: "ignore" });

    let wsUrl = "";
    for (let i = 0; i < 45; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${dbgPort}/json/version`);
        if (r.ok) { wsUrl = (await r.json()).webSocketDebuggerUrl; break; }
      } catch {}
      await sleep(150);
    }
    if (!wsUrl) throw new Error("Khong ket noi duoc Headless Chrome/Edge CDP.");

    cdp = new CdpClient(wsUrl);
    await cdp.connect();

    async function openTab(url) {
      const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
      const { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
      const pageErrors = [];
      cdp.onEvent(m => {
        if (m.sessionId === sid && m.method === "Runtime.exceptionThrown") {
          pageErrors.push(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text || "JS error");
        }
      });
      await cdp.send("Page.enable", {}, sid);
      await cdp.send("Runtime.enable", {}, sid);
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `window.confirm = () => true; window.alert = () => {}; window.prompt = () => "";`
      }, sid);
      await cdp.send("Page.navigate", { url }, sid);
      return { targetId, sid, pageErrors };
    }

    // --- KICH BAN E2E 1: nganhang.html (To truong: Cay 4 cap + Dan & luu T1 + Quet trung + Xuat Word + Tab T2/T3) ---
    const nhLeadUrl = `${webUrl}/portal/nganhang.html?mock_role=lead&v7_core=${encodeURIComponent(webUrl)}&v7_token=${encodeURIComponent(tLeadA)}`;
    const tabLead = await openTab(nhLeadUrl);
    const loadedLead = await waitFor(cdp, tabLead.sid, `document.getElementById("treeListBox")?.textContent.includes("Đa thức")`, 12000);
    const leadInitState = await evalJs(cdp, tabLead.sid, `({
      mainVisible: !document.getElementById("mainContent").classList.contains("hidden"),
      canAddRoot: !document.getElementById("btnAddRootNode").classList.contains("hidden"),
      cntT1: document.getElementById("cntT1").textContent.trim(),
      cntT2: document.getElementById("cntT2").textContent.trim(),
      cntT3: document.getElementById("cntT3").textContent.trim()
    })`);
    check(
      "E2E Browser (nganhang.html — To truong): Tai cay 4 cap tu PG16 that, hien nut '+ Chuong', dung so dem T1=0/T2=1/T3=1",
      loadedLead && leadInitState.mainVisible && leadInitState.canAddRoot &&
      leadInitState.cntT1 === "0" && leadInitState.cntT2 === "1" && leadInitState.cntT3 === "1" && tabLead.pageErrors.length === 0,
      JSON.stringify({ loadedLead, leadInitState, errs: tabLead.pageErrors })
    );

    // Dan 2 cau vao o Paste -> Phan tich -> Luu vao T1 PG16 that -> Mo modal Quet trung & Xuat Word
    await evalJs(cdp, tabLead.sid, `(() => {
      const ta = document.getElementById("bankPasteInp");
      ta.value = [
        "Câu 1 [NB]: Kết quả $4 + 5$ là:",
        "A. 7   B. 8   C. 9   D. 10",
        "[HDG] Chọn C.",
        "",
        "Câu 2 [TH]: Kết quả $6 + 7$ là:",
        "A. 11   B. 12   C. 13   D. 14",
        "[HDG] Chọn C."
      ].join("\\n");
      document.getElementById("btnParsePaste").click();
    })()`);
    const parsedUi = await waitFor(cdp, tabLead.sid, `!document.getElementById("btnSaveBankImport").disabled`, 8000);
    await evalJs(cdp, tabLead.sid, `document.getElementById("btnSaveBankImport").click()`);
    const savedT1Ui = await waitFor(cdp, tabLead.sid, `document.getElementById("cntT1").textContent.trim() === "2"`, 10000);

    // Mo modal Quet trung & Xuat Word in giay
    await evalJs(cdp, tabLead.sid, `document.getElementById("btnScanDedup").click()`);
    const dedupOk = await waitFor(cdp, tabLead.sid, `document.getElementById("v88DedupModal").classList.contains("open") && document.getElementById("ddBody").textContent.includes("Đã quét")`, 6000);
    await evalJs(cdp, tabLead.sid, `document.getElementById("ddCloseBtn").click(); document.getElementById("btnOpenWordExport").click();`);
    const wordOk = await waitFor(cdp, tabLead.sid, `document.getElementById("v88WordExportModal").classList.contains("open") && document.querySelectorAll("[data-we-cell]").length > 0`, 8000);

    // Chuyen sang tab T3 tren DOM that
    await evalJs(cdp, tabLead.sid, `document.getElementById("weCloseBtn").click(); document.querySelector('.nh-tier-btn[data-tier="T3"]').click();`);
    const t3Ui = await waitFor(cdp, tabLead.sid, `(document.getElementById("listContainer")?.textContent || "").includes("BI_MAT_PG16_TOAN8")`, 6000);

    check(
      "E2E Browser (nganhang.html — Luong nghiep vu): Dan & Luu 2 cau vao T1 PG16, Quet trung OK, Modal Xuat Word OK, Tab T3 OK (0 loi JS)",
      parsedUi && savedT1Ui && dedupOk && wordOk && t3Ui && tabLead.pageErrors.length === 0,
      JSON.stringify({ parsedUi, savedT1Ui, dedupOk, wordOk, t3Ui, errs: tabLead.pageErrors })
    );
    await cdp.send("Target.closeTarget", { targetId: tabLead.targetId });

    // --- KICH BAN E2E 2: nganhang.html (BGH khong co teaching_scopes -> Tab T3 hien Bang do phu 0 BYTE) ---
    const nhBghUrl = `${webUrl}/portal/nganhang.html?mock_role=admin&v7_core=${encodeURIComponent(webUrl)}&v7_token=${encodeURIComponent(tAdminA)}`;
    const tabBgh = await openTab(nhBghUrl);
    await waitFor(cdp, tabBgh.sid, `!document.getElementById("mainContent").classList.contains("hidden")`, 10000);
    await evalJs(cdp, tabBgh.sid, `document.querySelector('.nh-tier-btn[data-tier="T3"]').click()`);
    const bghCovOk = await waitFor(cdp, tabBgh.sid, `(() => { const t = (document.getElementById("listContainer")?.textContent || "").toLowerCase(); return t.includes("độ phủ") || t.includes("0 byte"); })()`, 8000);
    const bghLeakCheck = await evalJs(cdp, tabBgh.sid, `({
      hasSecret: document.body.innerText.includes("BI_MAT_PG16_TOAN8"),
      txt: (document.getElementById("listContainer")?.innerText || "").slice(0, 140)
    })`);
    check(
      "E2E Browser (nganhang.html — BGH khong day truc tiep): Tab T3 hien Bang do phu & 0 BYTE noi dung de tren DOM",
      bghCovOk && !bghLeakCheck.hasSecret && tabBgh.pageErrors.length === 0,
      JSON.stringify({ bghCovOk, bghLeakCheck, errs: tabBgh.pageErrors })
    );
    await cdp.send("Target.closeTarget", { targetId: tabBgh.targetId });

    // --- KICH BAN E2E 3: kiemtranhanh.html (Da lop Phuong an A + Ma tran nhanh T1+T3 + ghi CLASS_EXAM vao PG16) ---
    const ktUrl = `${webUrl}/portal/kiemtranhanh.html?mock_role=lead&v7_core=${encodeURIComponent(webUrl)}&v7_token=${encodeURIComponent(tLeadA)}`;
    const tabKt = await openTab(ktUrl);
    const ktLoaded = await waitFor(cdp, tabKt.sid, `document.querySelectorAll("input[data-cls-chk]").length === 3 && !!document.getElementById("kt3TierBox")`, 10000);

    // Mo hop rut T1+T3, tai nguon PG16, rut 2 cau bang Ma tran nhanh, tich 2 lop 8A + 8B -> Tao phong cho
    await evalJs(cdp, tabKt.sid, `(() => {
      document.getElementById("kt3TierBox").open = true;
      document.getElementById("kt3TierBox").dispatchEvent(new Event("toggle"));
      document.getElementById("btnKt3Load").click();
    })()`);
    const kt3Loaded = await waitFor(cdp, tabKt.sid, `document.getElementById("kt3Msg").textContent.includes("Tìm thấy") && document.querySelectorAll("[data-kt3-cell]").length > 0`, 10000);

    await evalJs(cdp, tabKt.sid, `(() => {
      const nbCell = document.querySelector('[data-kt3-cell="mc|NB"]');
      if (nbCell) nbCell.value = "2";
      document.getElementById("btnKt3Apply").click();
      for (const cls of ["8A", "8B"]) {
        const chk = document.querySelector('input[data-cls-chk="' + cls + '"]');
        if (chk && !chk.checked) { chk.checked = true; chk.dispatchEvent(new Event("change")); }
      }
      document.getElementById("btnCreateQuickWaiting").click();
    })()`);

    const multiCreated = await waitFor(cdp, tabKt.sid, `Object.keys(window.__mockRtdb?.mobile_sessions || {}).length === 2`, 10000);
    await sleep(400); // doi ghi log CLASS_EXAM sang PG16
    const ktSummary = await evalJs(cdp, tabKt.sid, `({
      sessionsCount: Object.keys(window.__mockRtdb?.mobile_sessions || {}).length,
      classes: Object.values(window.__mockRtdb?.mobile_sessions || {}).map(s => s.info?.class_name).sort(),
      hasLegacyVault: Boolean(document.getElementById("qVaultSelect")),
      rosterStatus: document.getElementById("qRosterStatus").textContent
    })`);
    // Xac minh tren PG16 that: q1Id da duoc ghi CLASS_EXAM cho lop 8A (khi loc exclude_class_id=8A se an q1Id neu duoc boc)
    const usageCountRes = await adminPool.query(`SELECT COUNT(*)::int AS cnt FROM question_usage_log WHERE school_id = $1 AND exam_kind = 'CLASS_EXAM'`, [SCHOOL_A]);
    const usageCnt = usageCountRes.rows[0]?.cnt || 0;

    check(
      "E2E Browser (kiemtranhanh.html — Da lop Phuong an A + Ma tran nhanh T1+T3): Tao 2 phong rieng (8A, 8B) & ghi CLASS_EXAM vao PG16 that",
      ktLoaded && kt3Loaded && multiCreated && ktSummary.sessionsCount === 2 &&
      ktSummary.classes.join(",") === "8A,8B" && !ktSummary.hasLegacyVault && usageCnt >= 2 && tabKt.pageErrors.length === 0,
      JSON.stringify({ ktLoaded, kt3Loaded, multiCreated, ktSummary, usageCnt, errs: tabKt.pageErrors })
    );
    await cdp.send("Target.closeTarget", { targetId: tabKt.targetId });
  } finally {
    try { cdp?.close(); } catch {}
    try { browserProc?.kill("SIGKILL"); } catch {}
    try { webSrv?.close(); } catch {}
    try { cloudSrv?.close(); } catch {}
    try { await appPool?.end(); } catch {}
    try { await adminPool?.end(); } catch {}
    try { await embeddedPg.stop(); } catch {}
    try { if (tmpProf) fs.rmSync(tmpProf, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(pgDataDir, { recursive: true, force: true }); } catch {}
  }
}