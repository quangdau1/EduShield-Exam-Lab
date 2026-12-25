#!/usr/bin/env node
// Khoi chay cuc bo 1 cham: Static Portal/Exam (8080) + Cloud Core v7 (8787) + Campus Relay LAN (8790)
// Usage: node tools/dev-v7-demo.mjs
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { MemoryRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt, canonicalJson, sha256Hex } from "../services/cloud-core/src/crypto.js";
import { createCampusRelayServer } from "../services/campus-relay/src/relay-server.js";

const root = process.cwd();
const JWT_SECRET = process.env.JWT_SECRET || "dev-edushield-v7-jwt-secret";
const store = new MemoryRlsStore();

// Nap san 1 bo cau hoi mau (Toan 8: MC + Essay) de giao vien mo trinh duyet thu duoc ngay
const ctxSeed = { school_id: "school_demo", uid: "u_admin_demo" };
store.insertSplitQuestion(ctxSeed, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom: "NB" }, folder_path: ["Chuong1"], precheck_sha256: "a".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "Tính giá trị của phân thức $\\frac{x^2-1}{x-1}$ tại $x = 3$:", options_json: ["$2$", "$4$", "$6$", "$8$"] },
  keys: { answer_payload: { correct_index: 1 }, hdg_html: "Rút gọn được $x + 1 = 4$." }
});
store.insertSplitQuestion(ctxSeed, {
  meta: { grade: 8, subject_code: "TOAN", q_type: "essay", taxonomy_tags: { bloom: "VD" }, folder_path: ["Chuong1"], precheck_sha256: "b".repeat(64), status: "approved", pool_visibility: "exam_restricted" },
  content: { stem_html: "Giải phương trình $2x - 6 = 4$ và kết luận nghiệm." },
  keys: {
    answer_payload: {},
    structured_rubric: { max_pts: 1.5, allow_alternative_method: true, criteria: [
      { id: "c1", label: "Chuyển vế 2x = 10", max_pts: 0.5, keywords: ["2x", "10"] },
      { id: "c2", label: "Tìm ra x = 5", max_pts: 0.5, keywords: ["5"] },
      { id: "c3", label: "Kết luận tập nghiệm", max_pts: 0.5, keywords: ["kết luận", "nghiệm"] }
    ] },
    hdg_html: "+ Chuyển vế 2x = 10: 0,5đ\n+ Tìm x = 5: 0,5đ\n+ Kết luận: 0,5đ"
  }
});

const cloudSrv = createCloudCoreServer({ store, jwtSecret: JWT_SECRET });
await new Promise(r => cloudSrv.listen(8787, "127.0.0.1", r));

const relaySrv = createCampusRelayServer({ relayId: "relay_demo_01", cloudBaseUrl: "http://127.0.0.1:8787" });
await new Promise(r => relaySrv.listen(8790, "127.0.0.1", r));

const mime = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8" };
const webSrv = http.createServer((req, res) => {
  const u = decodeURIComponent((req.url || "/").split("?")[0]);
  const fp = path.join(root, "hosting_public", u === "/" ? "index-v2.html" : u);
  if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); return res.end("404"); }
  res.writeHead(200, { "Content-Type": mime[path.extname(fp).toLowerCase()] || "application/octet-stream" });
  fs.createReadStream(fp).pipe(res);
});
await new Promise(r => webSrv.listen(8080, "127.0.0.1", r));

const adminJwt = signJwt({ uid: "u_admin_demo", school_id: "school_demo", academic_year_id: "2026-2027", scopes: ["school_admin", "exam_board", "dept_lead", "examiner", "proctor", "homeroom"] }, JWT_SECRET, 86400);
const stuJwt = signJwt({ uid: "u_stu_demo", school_id: "school_demo", academic_year_id: "2026-2027", scopes: ["student"] }, JWT_SECRET, 86400);

console.log("=== EDUSHIELD v7.4 LOCAL DEMO SAN SANG ===");
console.log("1. Trung tam Dieu hanh v7 (mo tren trinh duyet):");
console.log(`   http://127.0.0.1:8080/portal/trungtam-v7.html?v7_core=http://127.0.0.1:8787&v7_relay=http://127.0.0.1:8790&v7_token=${adminJwt}`);
console.log("2. Phong thi Hoc sinh v7 (nhap Vault ID tu buoc 1):");
console.log(`   http://127.0.0.1:8080/index-v2.html?v7_core=http://127.0.0.1:8787&v7_token=${stuJwt}`);
console.log("(Nhan Ctrl + C de dung)");