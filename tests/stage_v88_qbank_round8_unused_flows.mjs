// EduShield v8.8 — Vong 8: Chuc nang chua kiem thu (Duty activate/list + Index Duty Guard + Council PG16 + Full UI nganhang/kiemtranhanh)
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
const SECRET = "edushield-v88-round8-secret";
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
    roles: { subject_teacher: true, dept_head: true, proctor: true },
    scopes: {
      subjects: { TOAN: true },
      classes: { "8A": true, "8B": true, "8C": true },
      teaching_assignments: { "8A": { TOAN: true }, "8B": { TOAN: true }, "8C": { TOAN: true } }
    }
  },
  member: {
    uid: "gv_toan", email: "gv@school.edu.vn", name: "Thay Minh (GV Toan)",
    roles: { subject_teacher: true, proctor: true },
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
  mobile_school: {
    config: { school_name: "THCS EduShield R8", academic_year: "2026-2027" },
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
  mobile_sessions: {},
  mobile_audit_logs: {}
};

window.__mockRtdb = rtdb;
const listeners = [];
function normPath(p) { return String(p || "").replace(/^\\/+|\\/+$/g, ""); }
function getByPath(p) {
  const parts = normPath(p).split("/").filter(Boolean);
  let cur = rtdb;
  for (const k of parts) { if (cur == null || typeof cur !== "object") return null; cur = cur[k]; }
  return cur === undefined ? null : structuredClone(cur);
}
function notify(p) {
  for (const l of listeners) {
    if (l.path === p || p.startsWith(l.path + "/") || l.path.startsWith(p + "/")) {
      const v = getByPath(l.path);
      try { l.cb({ exists: () => v !== null, val: () => v }); } catch {}
    }
  }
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
  notify(normPath(p));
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
  const ent = { path: r.path, cb };
  listeners.push(ent);
  setTimeout(() => { const v = getByPath(r.path); cb({ exists: () => v !== null, val: () => v }); }, 5);
  return () => { const idx = listeners.indexOf(ent); if (idx >= 0) listeners.splice(idx, 1); };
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

export async function runRound8UnusedFlows(check) {
  const pgPort = 16250 + Math.floor(Math.random() * 350);
  const pgDataDir = path.join(ROOT, "_backups", `_tmp_pg16_r8_${pgPort}`);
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
    await embeddedPg.initialise();
    await embeddedPg.start();

    const initPool = new pg.Pool({ connectionString: `postgres://postgres:es_pg_admin_password@127.0.0.1:${pgPort}/postgres`, max: 2 });
    try {
      await initPool.query(`CREATE DATABASE edushield_r8 WITH ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0`);
    } finally {
      await initPool.end();
    }

    const adminUrl = `postgres://postgres:es_pg_admin_password@127.0.0.1:${pgPort}/edushield_r8`;
    const appUrl = `postgres://edushield_app:es_app_rls_pass@127.0.0.1:${pgPort}/edushield_r8`;
    adminPool = new pg.Pool({ connectionString: adminUrl, max: 5 });
    await runSqlMigrations(adminPool);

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
    const tAdminB = makeTok({ uid: "adm_b", name: "Admin B", school_id: SCHOOL_B, scopes: ["school_admin", "exam_board"] });
    const tLeadA = makeTok({ uid: "lead_toan", name: "Co Lan", scopes: ["examiner", "dept_lead", "proctor"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });
    const tMemA = makeTok({ uid: "gv_toan", name: "Thay Minh", scopes: ["examiner", "proctor"], subject_groups: ["TOAN"], teaching_scopes: ["TOAN:8"] });

    // Seed nhom Toan (2 thanh vien), 1 nhanh cay goc & 1 cau T3 san
    await api("POST", "/v1/qbank/groups/members", tAdminA, {
      subject_group: "TOAN",
      members: [
        { user_uid: "lead_toan", display_name: "Co Lan", role_in_group: "lead", is_active: true },
        { user_uid: "gv_toan", display_name: "Thay Minh", role_in_group: "member", is_active: true }
      ]
    });
    await api("POST", "/v1/qbank/tree", tLeadA, { subject_group: "TOAN", grade: 8, title: "Chương 1. Đa thức", sort_order: 1 });
    const seedImp = await api("POST", "/v1/qbank/personal/import", tMemA, {
      subject_group: "TOAN", grade: 8, folder_path: ["Chương 1. Đa thức"],
      items: [
        { type: "mc", level: "NB", stem_html: "R8_T3_SEED: Kết quả phép tính $2x \\cdot 3x^2$ là?", options: ["5x^3", "6x^3", "6x^2", "5x^2"], correct_index: 1, hdg_html: "Nhân hệ số 2.3=6 và cộng số mũ 1+2=3." }
      ]
    });
    const seedQid = seedImp.data.items[0].question_id;
    await api("POST", `/v1/qbank/tier/questions/${seedQid}/share`, tMemA, {});
    await api("POST", `/v1/qbank/tier/questions/${seedQid}/approve`, tLeadA, {});

    // ==================== R8-3 (CHAY TRUOC DE LAY VAULT_ID CHO R8-1 & R8-2) ====================
    const rp = await api("POST", "/v1/council/room-plans", tAdminA, {
      title: "Ky thi Giua HK1 Khoi 8 (PG16)",
      rooms: [
        { room_label: "P01", students: [{ sbd: "8001", name: "Nguyen An", class_id: "8A" }] },
        { room_label: "P02", students: [{ sbd: "8002", name: "Tran Binh", class_id: "8B" }] }
      ]
    });
    const rpListA = await api("GET", "/v1/council/room-plans", tAdminA);
    const rpListB = await api("GET", "/v1/council/room-plans", tAdminB);

    const dw = await api("POST", "/v1/vaults/assemble-direct-word", tAdminA, {
      title: "Thi chung GK1 Toan 8 (Word truc tiep PG16)",
      subject_code: "TOAN", grade: 8, codes_per_shift: 2, duration_min: 45, visibility_mode: "STRICT_BLIND",
      items: [
        { type: "mc", level: "NB", stem_html: "WORD_DIRECT_SECRET_01: $x - 5 = 0$ suy ra?", options: ["3", "5", "-5", "0"], correct_index: 1 },
        { type: "short", level: "TH", stem_html: "Tính $3^2 + 4^2$", fill_answer: "25" }
      ]
    });
    const vaultId = dw.data.vault_id;
    const t3MatrixAfterDw = await api("GET", "/v1/qbank/tier/school?mode=matrix&subject_group=TOAN&grade=8", tAdminA);
    const vaultsB = await api("GET", "/v1/vaults", tAdminB);

    check(
      "R8-3 (PG16 That): Phan phong co dinh (/v1/council/room-plans) & De Word truc tiep (/v1/vaults/assemble-direct-word) STRICT_BLIND + cach ly RLS",
      rp.status === 201 && rpListA.data.count === 1 && rpListB.data.count === 0 &&
      dw.status === 201 && Boolean(vaultId) && dw.data.shifts?.[0]?.exam_codes?.length === 2 &&
      !JSON.stringify(dw.data).includes("WORD_DIRECT_SECRET_01") &&
      t3MatrixAfterDw.data.count === 1 && (vaultsB.data.vaults || vaultsB.data.items || []).length === 0,
      JSON.stringify({ rp: rp.status, rpA: rpListA.data.count, rpB: rpListB.data.count, dw: dw.status, t3Count: t3MatrixAfterDw.data.count })
    );

    // ==================== R8-1: DAY DU 5 ENDPOINT /v1/duty/* (BAO GOM activate & list 0% TEST) ====================
    const dAssign = await api("POST", "/v1/duty/assign", tAdminA, {
      vault_id: vaultId, shift_no: 1, subject_code: "TOAN",
      assignments: [{ room_label: "P01", proctor_uid: "lead_toan", proctor_name: "Co Lan", proctor_subjects: ["TOAN"] }]
    });
    const dutyId = dAssign.data.items?.[0]?.duty_id;
    const dListSched = await api("GET", `/v1/duty/list?vault_id=${encodeURIComponent(vaultId)}&status=SCHEDULED`, tAdminA);
    const dListB = await api("GET", `/v1/duty/list?vault_id=${encodeURIComponent(vaultId)}`, tAdminB);
    const dAct = await api("POST", "/v1/duty/activate", tAdminA, { duty_id: dutyId, vault_id: vaultId });
    const dListAct = await api("GET", `/v1/duty/list?vault_id=${encodeURIComponent(vaultId)}&status=ACTIVE`, tAdminA);
    const dStatusAct = await api("GET", "/v1/duty/my-status", tLeadA);
    const dBlkQbank = await api("GET", "/v1/qbank/tier/personal?subject_group=TOAN&grade=8", tLeadA);

    check(
      "R8-1 (PG16 That): Tron vong doi Khoa Giam thi dong (assign -> list SCHEDULED -> activate -> list ACTIVE -> my-status locked -> chan 403 QBank)",
      dAssign.status === 201 && Boolean(dutyId) && dAssign.data.items[0].conflict_warning === true &&
      dListSched.status === 200 && dListSched.data.count === 1 && dListB.data.count === 0 &&
      dAct.status === 200 && dAct.data.count === 1 &&
      dListAct.status === 200 && dListAct.data.count === 1 &&
      dStatusAct.data.locked === true && dBlkQbank.status === 403 && dBlkQbank.data.error === "PROCTOR_DUTY_LOCKED",
      JSON.stringify({ assign: dAssign.status, listSched: dListSched.data.count, act: dAct.status, listAct: dListAct.data.count, locked: dStatusAct.data.locked, blk: dBlkQbank.status })
    );

    // ==================== KHOI CHAY WEB SERVER + CHROME/EDGE CDP ====================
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

    tmpProf = fs.mkdtempSync(path.join(os.tmpdir(), "es_v88_r8_cdp_"));
    const dbgPort = 19810 + Math.floor(Math.random() * 180);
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
        source: `
          window.__promptQueue = [];
          window.confirm = () => true;
          window.alert = () => {};
          window.prompt = (_msg, defVal) => window.__promptQueue.length ? window.__promptQueue.shift() : (defVal || "Gia tri E2E");
          window.__capturedDocText = "";
          const _origCreateObj = URL.createObjectURL.bind(URL);
          URL.createObjectURL = (blob) => {
            if (blob && typeof blob.text === "function") {
              blob.text().then(t => { window.__capturedDocText = t; }).catch(() => {});
            }
            return _origCreateObj(blob);
          };
        `
      }, sid);
      await cdp.send("Page.navigate", { url }, sid);
      return { targetId, sid, pageErrors };
    }

    // ==================== R8-2: E2E portal/index.html + v88-index-duty-guard.js ====================
    const idxUrl = `${webUrl}/portal/index.html?mock_role=lead&v7_core=${encodeURIComponent(webUrl)}&v7_token=${encodeURIComponent(tLeadA)}`;
    const tabIdxLocked = await openTab(idxUrl);
    const bannerShown = await waitFor(cdp, tabIdxLocked.sid, `Boolean(document.getElementById("idxDutyBanner")) && document.getElementById("idxDutyBanner").textContent.includes("P01")`, 10000);
    const lockUiState = await evalJs(cdp, tabIdxLocked.sid, `(() => {
      const cards = [...document.querySelectorAll("#moduleGrid .mod-card")];
      const findCard = (sub) => cards.find(c => (c.querySelector("a[href]")?.getAttribute("href") || "").includes(sub));
      const nh = findCard("nganhang.html");
      const kt = findCard("kiemtranhanh.html");
      const gt = findCard("giamthi.html");
      return {
        cardCount: cards.length,
        nhLocked: Boolean(nh && nh.style.pointerEvents === "none" && (nh.querySelector("a")?.textContent || "").includes("Tạm khóa")),
        ktLocked: Boolean(kt && kt.style.pointerEvents === "none"),
        gtOpen: Boolean(gt && gt.style.pointerEvents !== "none")
      };
    })()`);
    await cdp.send("Target.closeTarget", { targetId: tabIdxLocked.targetId });

    // Release ca coi thi -> mo lai portal/index.html xac nhan go khoa + API QBank tra 200
    const dRel = await api("POST", "/v1/duty/release", tAdminA, { duty_id: dutyId, vault_id: vaultId });
    const dStatusRel = await api("GET", "/v1/duty/my-status", tLeadA);
    const qbankUnblocked = await api("GET", "/v1/qbank/tier/personal?subject_group=TOAN&grade=8", tLeadA);

    const tabIdxOpen = await openTab(idxUrl);
    await waitFor(cdp, tabIdxOpen.sid, `document.querySelectorAll("#moduleGrid .mod-card").length >= 3`, 8000);
    await sleep(1800);
    const openUiState = await evalJs(cdp, tabIdxOpen.sid, `({
      hasBanner: Boolean(document.getElementById("idxDutyBanner")),
      nhOpen: (() => {
        const c = [...document.querySelectorAll("#moduleGrid .mod-card")].find(x => (x.querySelector("a[href]")?.getAttribute("href") || "").includes("nganhang.html"));
        return Boolean(c && c.style.pointerEvents !== "none");
      })()
    })`);
    await cdp.send("Target.closeTarget", { targetId: tabIdxOpen.targetId });

    check(
      "R8-2 (E2E portal/index.html + v88-index-duty-guard.js): Khoa Ngan hang/KT nhanh & giu mo Giam thi khi ACTIVE; go khoa sau release (0 loi JS)",
      bannerShown && lockUiState.nhLocked && lockUiState.ktLocked && lockUiState.gtOpen &&
      dRel.status === 200 && dStatusRel.data.locked === false && qbankUnblocked.status === 200 &&
      !openUiState.hasBanner && openUiState.nhOpen && tabIdxLocked.pageErrors.length === 0 && tabIdxOpen.pageErrors.length === 0,
      JSON.stringify({ bannerShown, lockUiState, openUiState, rel: dRel.status, qbank: qbankUnblocked.status, e1: tabIdxLocked.pageErrors, e2: tabIdxOpen.pageErrors })
    );

    // ==================== R8-4 -> R8-7: E2E nganhang.html ====================
    const nhLeadUrl = `${webUrl}/portal/nganhang.html?mock_role=lead&v7_core=${encodeURIComponent(webUrl)}&v7_token=${encodeURIComponent(tLeadA)}`;
    const tabNh = await openTab(nhLeadUrl);
    await waitFor(cdp, tabNh.sid, `(document.getElementById("treeListBox")?.textContent || "").includes("Đa thức")`, 12000);

    // R8-4: Tao nhanh goc moi tren UI (+ Chuong) + Soan 1 cau moi bang Modal #v88QEditorModal
    await evalJs(cdp, tabNh.sid, `(() => {
      window.__promptQueue.push("Chương 2. Hằng đẳng thức");
      document.getElementById("btnAddRootNode").click();
    })()`);
    const treeAdded = await waitFor(cdp, tabNh.sid, `(document.getElementById("treeListBox")?.textContent || "").includes("Hằng đẳng thức")`, 8000);

    await evalJs(cdp, tabNh.sid, `document.getElementById("btnCreateSingleQ").click()`);
    const edOpened = await waitFor(cdp, tabNh.sid, `document.getElementById("v88QEditorModal").classList.contains("open")`, 5000);

    await evalJs(cdp, tabNh.sid, `(() => {
      document.getElementById("qeType").value = "mc";
      document.getElementById("qeType").dispatchEvent(new Event("change"));
      document.getElementById("qeBloom").value = "NB";
      const stem = document.getElementById("qeStem");
      stem.value = "R8_SOAN_MOI: Nghiệm dương của $x^2 - 4 = 0$ là?";
      stem.dispatchEvent(new Event("input"));
      const area = document.getElementById("qeAnsArea");
      const textInputs = [...area.querySelectorAll('input[type="text"], input:not([type]), textarea')];
      const vals = ["2", "-2", "4", "0"];
      textInputs.forEach((inp, i) => { inp.value = vals[i] || ("PA_" + i); inp.dispatchEvent(new Event("input")); });
      const firstRadio = area.querySelector('input[type="radio"]');
      if (firstRadio) { firstRadio.checked = true; firstRadio.dispatchEvent(new Event("change")); }
      document.getElementById("qeHdg").value = "Ta có $x^2 = 4 \\\\Rightarrow x = 2$.";
    })()`);
    const previewHasText = await evalJs(cdp, tabNh.sid, `(document.getElementById("qePreview")?.textContent || "").includes("R8_SOAN_MOI")`);
    await evalJs(cdp, tabNh.sid, `document.getElementById("qeSaveBtn").click()`);
    const savedSingleQ = await waitFor(cdp, tabNh.sid, `!document.getElementById("v88QEditorModal").classList.contains("open") && document.getElementById("cntT1").textContent.trim() === "1"`, 10000);

    check(
      "R8-4 (E2E nganhang.html): Tao nhanh cay tren UI (+ Chuong) & Modal Soan 1 cau moi (#v88QEditorModal) co xem truoc KaTeX -> luu T1 PG16",
      treeAdded && edOpened && previewHasText && savedSingleQ && tabNh.pageErrors.length === 0,
      JSON.stringify({ treeAdded, edOpened, previewHasText, savedSingleQ, errs: tabNh.pageErrors })
    );

    // R8-5: Thao tac hang loat T1 + An/Hien dap an & Mo/Gap [HDG]
    const bulkState = await evalJs(cdp, tabNh.sid, `(() => {
      const chkAll = document.getElementById("chkSelectAll");
      chkAll.checked = true;
      chkAll.dispatchEvent(new Event("change"));
      const sel = document.getElementById("bulkFolderSelect");
      const opt = [...sel.options].find(o => o.value && o.value !== "__UNASSIGNED__" && o.textContent.includes("Hằng đẳng thức")) || [...sel.options].find(o => o.value && o.value !== "__UNASSIGNED__");
      if (opt) sel.value = opt.value;
      document.getElementById("btnBulkMoveFolder").click();
      return { optVal: opt ? opt.value : "", optTxt: opt ? opt.textContent : "" };
    })()`);
    const bulkMoved = await waitFor(cdp, tabNh.sid, `(document.getElementById("listContainer")?.textContent || "").includes("Hằng đẳng thức")`, 8000);

    await evalJs(cdp, tabNh.sid, `(() => {
      const chkAll = document.getElementById("chkSelectAll");
      chkAll.checked = true;
      chkAll.dispatchEvent(new Event("change"));
      document.getElementById("btnBulkShareGroup").click();
    })()`);
    const bulkShared = await waitFor(cdp, tabNh.sid, `document.getElementById("cntT1").textContent.trim() === "0" && document.getElementById("cntT2").textContent.trim() === "1"`, 10000);

    await evalJs(cdp, tabNh.sid, `document.querySelector('.nh-tier-btn[data-tier="T3"]').click()`);
    await waitFor(cdp, tabNh.sid, `(document.getElementById("listContainer")?.textContent || "").includes("R8_T3_SEED")`, 6000);
    const toggleCheck = await evalJs(cdp, tabNh.sid, `(() => {
      const lc = document.getElementById("listContainer");
      const secretEl = lc.querySelector("details.ans-secret");
      const initHide = lc.classList.contains("hide-ans");
      document.getElementById("btnToggleAns").click();
      const afterHide = lc.classList.contains("hide-ans");
      const cs = secretEl ? getComputedStyle(secretEl) : null;
      const secretHiddenCss = cs ? (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) : true;
      document.getElementById("btnToggleAns").click();
      const afterShow = lc.classList.contains("hide-ans");
      const hdgBefore = secretEl ? Boolean(secretEl.open) : false;
      document.getElementById("btnToggleHdg").click();
      const hdgAfter = secretEl ? Boolean(secretEl.open) : false;
      return {
        ansChanged: !initHide && afterHide && secretHiddenCss && !afterShow,
        hdgHasDetail: !hdgBefore && hdgAfter && (secretEl?.textContent || "").includes("Nhân hệ số")
      };
    })()`);

    check(
      "R8-5 (E2E nganhang.html): Gan nhanh hang loat, Gui tham dinh Nhom hang loat (T1->T2) & nut An/Hien dap an, Mo/Gap [HDG]",
      Boolean(bulkState.optVal) && bulkMoved && bulkShared && toggleCheck.ansChanged && toggleCheck.hdgHasDetail && tabNh.pageErrors.length === 0,
      JSON.stringify({ bulkState, bulkMoved, bulkShared, toggleCheck, errs: tabNh.pageErrors })
    );

    // R8-6: 3 hanh dong data-act chua bam: clone (T3->T1), edit (T1 rev=2), report (T3->dong bang ve T2)
    await evalJs(cdp, tabNh.sid, `document.querySelector('#listContainer [data-act="clone"]').click()`);
    const clonedToT1 = await waitFor(cdp, tabNh.sid, `document.getElementById("cntT1").textContent.trim() === "1"`, 8000);

    await evalJs(cdp, tabNh.sid, `document.querySelector('.nh-tier-btn[data-tier="T1"]').click()`);
    await waitFor(cdp, tabNh.sid, `Boolean(document.querySelector('#listContainer [data-act="edit"]'))`, 6000);
    await evalJs(cdp, tabNh.sid, `document.querySelector('#listContainer [data-act="edit"]').click()`);
    const editOpened = await waitFor(cdp, tabNh.sid, `document.getElementById("v88QEditorModal").classList.contains("open")`, 5000);
    await evalJs(cdp, tabNh.sid, `(() => {
      const stem = document.getElementById("qeStem");
      stem.value = stem.value + " (DA_SUA_R8)";
      stem.dispatchEvent(new Event("input"));
      document.getElementById("qeSaveBtn").click();
    })()`);
    const editedSaved = await waitFor(cdp, tabNh.sid, `!document.getElementById("v88QEditorModal").classList.contains("open") && (document.getElementById("listContainer")?.textContent || "").includes("DA_SUA_R8")`, 8000);

    await evalJs(cdp, tabNh.sid, `document.querySelector('.nh-tier-btn[data-tier="T3"]').click()`);
    await waitFor(cdp, tabNh.sid, `Boolean(document.querySelector('#listContainer [data-act="report"]'))`, 6000);
    await evalJs(cdp, tabNh.sid, `(() => {
      window.__promptQueue.push("Sai so mu trong de bai");
      document.querySelector('#listContainer [data-act="report"]').click();
    })()`);
    const reportedFrozen = await waitFor(cdp, tabNh.sid, `document.getElementById("cntT3").textContent.trim() === "0" && document.getElementById("cntT2").textContent.trim() === "2"`, 8000);

    check(
      "R8-6 (E2E nganhang.html): 3 hanh dong the cau hoi chua bam — clone (T3->T1), edit (sua luu rev=2) & report (dong bang T3->T2)",
      clonedToT1 && editOpened && editedSaved && reportedFrozen && tabNh.pageErrors.length === 0,
      JSON.stringify({ clonedToT1, editOpened, editedSaved, reportedFrozen, errs: tabNh.pageErrors })
    );

    // R8-7: Xuat tep Word (.doc) kem co CLASS_EXAM lop 8C -> kiem Blob .doc + dong usage trong PG16
    await evalJs(cdp, tabNh.sid, `document.getElementById("btnOpenWordExport").click()`);
    await waitFor(cdp, tabNh.sid, `document.getElementById("v88WordExportModal").classList.contains("open") && document.querySelectorAll("[data-we-cell]").length > 0`, 8000);
    const wePickInfo = await evalJs(cdp, tabNh.sid, `(() => {
      const cells = [...document.querySelectorAll("[data-we-cell]")];
      const avail = cells.find(c => Number(c.max || 0) >= 1);
      if (avail) { avail.value = "1"; avail.dispatchEvent(new Event("input")); }
      const chk = document.getElementById("weMarkClassExam");
      chk.checked = true;
      chk.dispatchEvent(new Event("change"));
      document.getElementById("weClassId").value = "8C";
      document.getElementById("weExportDocBtn").click();
      return { pickedKey: avail ? avail.dataset.weCell : "", max: avail ? avail.max : "0" };
    })()`);
    const docDone = await waitFor(cdp, tabNh.sid, `(document.getElementById("weStatus")?.textContent || "").includes("Đã xuất") && window.__capturedDocText.length > 200`, 8000);
    const docCheck = await evalJs(cdp, tabNh.sid, `({
      hasWordNs: window.__capturedDocText.includes("urn:schemas-microsoft-com:office:word"),
      hasEditedStem: window.__capturedDocText.includes("DA_SUA_R8"),
      len: window.__capturedDocText.length
    })`);
    const usage8CRes = await adminPool.query(
      `SELECT COUNT(*)::int AS cnt FROM question_usage_log WHERE school_id = $1 AND exam_kind = 'CLASS_EXAM' AND class_id = '8C'`,
      [SCHOOL_A]
    );
    const usage8C = usage8CRes.rows[0]?.cnt || 0;

    check(
      "R8-7 (E2E nganhang.html): Xuat tep Word (.doc) dung chuan Office HTML & ghi log CLASS_EXAM lop 8C vao PG16 that",
      Boolean(wePickInfo.pickedKey) && docDone && docCheck.hasWordNs && docCheck.hasEditedStem && usage8C >= 1 && tabNh.pageErrors.length === 0,
      JSON.stringify({ wePickInfo, docDone, docCheck, usage8C, errs: tabNh.pageErrors })
    );
    await cdp.send("Target.closeTarget", { targetId: tabNh.targetId });

    // ==================== R8-8: E2E kiemtranhanh.html ====================
    const ktUrl = `${webUrl}/portal/kiemtranhanh.html?mock_role=lead&v7_core=${encodeURIComponent(webUrl)}&v7_token=${encodeURIComponent(tLeadA)}`;
    const tabKt = await openTab(ktUrl);
    await waitFor(cdp, tabKt.sid, `document.querySelectorAll("input[data-cls-chk]").length === 3 && !!document.getElementById("kt3TierBox")`, 10000);

    await evalJs(cdp, tabKt.sid, `(() => {
      document.getElementById("kt3TierBox").open = true;
      document.getElementById("kt3TierBox").dispatchEvent(new Event("toggle"));
      document.getElementById("btnKt3Load").click();
    })()`);
    await waitFor(cdp, tabKt.sid, `(document.getElementById("kt3Msg")?.textContent || "").includes("Tìm thấy") && document.querySelectorAll("[data-kt3-cell]").length > 0`, 10000);
    await evalJs(cdp, tabKt.sid, `(() => {
      const c = [...document.querySelectorAll("[data-kt3-cell]")].find(x => Number(x.max || 0) >= 1);
      if (c) c.value = "1";
      document.getElementById("btnKt3Apply").click();
      const mergeChk = document.getElementById("qMergeMultiClass");
      mergeChk.checked = true;
      mergeChk.dispatchEvent(new Event("change"));
      for (const cls of ["8A", "8B"]) {
        const chk = document.querySelector('input[data-cls-chk="' + cls + '"]');
        if (chk && !chk.checked) { chk.checked = true; chk.dispatchEvent(new Event("change")); }
      }
      document.getElementById("btnCreateQuickWaiting").click();
    })()`);

    const mergedCreated = await waitFor(cdp, tabKt.sid, `Object.keys(window.__mockRtdb?.mobile_sessions || {}).length === 1`, 10000);
    const mergedRoomInfo = await evalJs(cdp, tabKt.sid, `(() => {
      const entries = Object.entries(window.__mockRtdb?.mobile_sessions || {});
      if (!entries.length) return null;
      const [sid, s] = entries[0];
      return { sid, status: s.meta?.status, rosterCount: Object.keys(s.roster || {}).length, className: s.info?.class_name || "" };
    })()`);

    await evalJs(cdp, tabKt.sid, `(() => {
      if (document.getElementById("livePanel").classList.contains("hidden")) {
        const openBtn = [...document.querySelectorAll("#mySessionsList button")].find(b => b.textContent.includes("Mở"));
        if (openBtn) openBtn.click();
      }
    })()`);
    const liveOpened = await waitFor(cdp, tabKt.sid, `!document.getElementById("livePanel").classList.contains("hidden")`, 6000);

    await evalJs(cdp, tabKt.sid, `document.getElementById("btnLiveStart").click()`);
    const startedOk = await waitFor(cdp, tabKt.sid, `(() => {
      const s = Object.values(window.__mockRtdb?.mobile_sessions || {})[0];
      return s?.meta?.status === "running" && Boolean(s?.exam_content);
    })()`, 6000);

    await evalJs(cdp, tabKt.sid, `document.getElementById("btnLivePlus5").click()`);
    const plus5Ok = await waitFor(cdp, tabKt.sid, `Object.values(window.__mockRtdb?.mobile_sessions || {})[0]?.meta?.extra_min === 5`, 6000);

    await evalJs(cdp, tabKt.sid, `document.getElementById("btnLiveFinish").click()`);
    const finishedClean = await waitFor(cdp, tabKt.sid, `(() => {
      const s = Object.values(window.__mockRtdb?.mobile_sessions || {})[0];
      return s?.meta?.status === "finished" && !s?.exam_content;
    })()`, 6000);

    const reuseVisible = await waitFor(cdp, tabKt.sid, `!document.getElementById("reuseExamRow").classList.contains("hidden")`, 6000);
    await evalJs(cdp, tabKt.sid, `(() => {
      document.getElementById("qPaperStatus").textContent = "RESET_BEFORE_REUSE";
      document.getElementById("btnReuseMyExam").click();
    })()`);
    const reusedOk = await waitFor(cdp, tabKt.sid, `!(document.getElementById("qPaperStatus")?.textContent || "").includes("RESET_BEFORE_REUSE") && (document.getElementById("qPaperStatus")?.textContent || "").includes("1 câu")`, 6000);

    check(
      "R8-8 (E2E kiemtranhanh.html): Gop da lop 8A+8B (1 phong, 4 HS), Dieu khien song (Phat de -> +5p -> Ket thuc xoa de) & Dung lai de cu",
      mergedCreated && mergedRoomInfo?.rosterCount === 4 && mergedRoomInfo?.status === "waiting" &&
      liveOpened && startedOk && plus5Ok && finishedClean && reuseVisible && reusedOk && tabKt.pageErrors.length === 0,
      JSON.stringify({ mergedCreated, mergedRoomInfo, liveOpened, startedOk, plus5Ok, finishedClean, reuseVisible, reusedOk, errs: tabKt.pageErrors })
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