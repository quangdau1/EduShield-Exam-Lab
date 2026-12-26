#!/usr/bin/env node
// Khoi chay cuc bo 1 cham: Static Portal/Exam (8080) + Cloud Core v7 (8787) + Campus Relay LAN (8790)
// Usage: node tools/dev-v7-demo.mjs
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { createCloudCoreServer } from "../services/cloud-core/src/server.js";
import { MemoryRlsStore } from "../services/cloud-core/src/store-rls.js";
import { signJwt } from "../services/cloud-core/src/crypto.js";
import { createCampusRelayServer } from "../services/campus-relay/src/relay-server.js";

const root = process.cwd();
const WEB_PORT   = Number(process.env.DEMO_WEB_PORT   || 8080);
const CLOUD_PORT = Number(process.env.DEMO_CLOUD_PORT || 8787);
const RELAY_PORT = Number(process.env.DEMO_RELAY_PORT || 8790);
const JWT_SECRET = process.env.JWT_SECRET || "dev-edushield-v7-jwt-secret";
const store = new MemoryRlsStore();

// Nap san 3 cau MC [NB] & 3 cau Tu luan [VD] doc lap (Toan 8) de 2 Ca + 1 Du phong khong trung lap
const ctxSeed = { school_id: "school_demo", uid: "u_admin_demo" };
const mcSeed = [
  { stem: "Tính giá trị của phân thức $\\frac{x^2-1}{x-1}$ tại $x = 3$:", opts: ["$2$", "$4$", "$6$", "$8$"], ans: 1, hdg: "Rút gọn được $x + 1 = 4$." },
  { stem: "Cho tam giác vuông có hai cạnh góc vuông là $3\\text{ cm}$ và $4\\text{ cm}$. Cạnh huyền bằng:", opts: ["$4\\text{ cm}$", "$5\\text{ cm}$", "$6\\text{ cm}$", "$7\\text{ cm}$"], ans: 1, hdg: "Theo Pythagore: $\\sqrt{3^2+4^2}=5\\text{ cm}$." },
  { stem: "Bậc của đa thức $P(x) = 3x^4 - 2x^2 + 5$ là:", opts: ["$2$", "$4$", "$3$", "$5$"], ans: 1, hdg: "Số mũ cao nhất là $4$." }
];
const essaySeed = [
  {
    stem: "Giải phương trình $2x - 6 = 4$ và kết luận nghiệm.",
    rubric: [
      { id: "c1", label: "Chuyển vế tìm 2x = 10", max_pts: 0.5, keywords: ["chuyển vế", "10"] },
      { id: "c2", label: "Tìm đúng nghiệm x = 5", max_pts: 0.5, keywords: ["5"] },
      { id: "c3", label: "Kết luận tập nghiệm", max_pts: 0.5, keywords: ["kết luận"] }
    ],
    hdg: "+ Chuyển vế 2x = 10: 0,5đ\n+ Tìm x = 5: 0,5đ\n+ Kết luận: 0,5đ"
  },
  {
    stem: "Một khu vườn hình chữ nhật có diện tích $30\\text{ m}^2$ và chiều rộng $6\\text{ m}$. Tính chiều dài $x$ của khu vườn và kết luận.",
    rubric: [
      { id: "c1", label: "Lập hệ thức tính chiều dài 30 / 6", max_pts: 0.5, keywords: ["chuyển vế", "30", "10", "suy ra"] },
      { id: "c2", label: "Tính đúng giá trị x = 5", max_pts: 0.5, keywords: ["5"] },
      { id: "c3", label: "Kết luận rõ ràng", max_pts: 0.5, keywords: ["kết luận"] }
    ],
    hdg: "+ Lập phép tính: 0,5đ\n+ Tìm x = 5: 0,5đ\n+ Kết luận: 0,5đ"
  },
  {
    stem: "Một người đi bộ quãng đường $25\\text{ km}$ hết $5\\text{ giờ}$. Tính vận tốc trung bình $x$ (km/h) và kết luận.",
    rubric: [
      { id: "c1", label: "Áp dụng công thức vận tốc v = s / t", max_pts: 0.5, keywords: ["suy ra", "25", "chuyển vế", "10"] },
      { id: "c2", label: "Tính đúng x = 5", max_pts: 0.5, keywords: ["5"] },
      { id: "c3", label: "Kết luận rõ ràng", max_pts: 0.5, keywords: ["kết luận"] }
    ],
    hdg: "+ Lập công thức: 0,5đ\n+ Tìm x = 5: 0,5đ\n+ Kết luận: 0,5đ"
  }
];

mcSeed.forEach((m, idx) => {
  store.insertSplitQuestion(ctxSeed, {
    meta: { grade: 8, subject_code: "TOAN", q_type: "mc", taxonomy_tags: { bloom: "NB" }, folder_path: ["Chuong1"], precheck_sha256: String(idx + 1).repeat(64), status: "approved", pool_visibility: "exam_restricted" },
    content: { stem_html: m.stem, options_json: m.opts },
    keys: { answer_payload: { correct_index: m.ans }, hdg_html: m.hdg }
  });
});

essaySeed.forEach((e, idx) => {
  store.insertSplitQuestion(ctxSeed, {
    meta: { grade: 8, subject_code: "TOAN", q_type: "essay", taxonomy_tags: { bloom: "VD" }, folder_path: ["Chuong1"], precheck_sha256: String(idx + 5).repeat(64), status: "approved", pool_visibility: "exam_restricted" },
    content: { stem_html: e.stem },
    keys: {
      answer_payload: {},
      structured_rubric: { max_pts: 1.5, allow_alternative_method: true, criteria: e.rubric },
      hdg_html: e.hdg
    }
  });
});

const cloudSrv = createCloudCoreServer({ store, jwtSecret: JWT_SECRET });
await new Promise(r => cloudSrv.listen(CLOUD_PORT, "127.0.0.1", r));

const relaySrv = createCampusRelayServer({ relayId: "relay_demo_01", cloudBaseUrl: `http://127.0.0.1:${CLOUD_PORT}` });
await new Promise(r => relaySrv.listen(RELAY_PORT, "127.0.0.1", r));

const mime = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };
const webSrv = http.createServer((req, res) => {
  const u = decodeURIComponent((req.url || "/").split("?")[0]);
  const fp = path.join(root, "hosting_public", u === "/" ? "index-v2.html" : u);
  if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); return res.end("404"); }
  res.writeHead(200, { "Content-Type": mime[path.extname(fp).toLowerCase()] || "application/octet-stream" });
  fs.createReadStream(fp).pipe(res);
});
await new Promise(r => webSrv.listen(WEB_PORT, "127.0.0.1", r));

const adminJwt = signJwt({ uid: "u_admin_demo", school_id: "school_demo", academic_year_id: "2026-2027", scopes: ["school_admin", "exam_board", "dept_lead", "examiner", "proctor", "homeroom"] }, JWT_SECRET, 86400);
const stuJwt = signJwt({ uid: "u_stu_demo", school_id: "school_demo", academic_year_id: "2026-2027", scopes: ["student"] }, JWT_SECRET, 86400);

console.log("=== EDUSHIELD v7.5 LOCAL DEMO SAN SANG ===");
console.log(`DEMO_META=${JSON.stringify({ webPort: WEB_PORT, cloudPort: CLOUD_PORT, relayPort: RELAY_PORT, adminJwt, stuJwt })}`);
console.log("1. Trung tam Dieu hanh v7 (mo Cua so A - Giao vien):");
console.log(`   http://127.0.0.1:${WEB_PORT}/portal/trungtam-v7.html?v7_core=http://127.0.0.1:${CLOUD_PORT}&v7_relay=http://127.0.0.1:${RELAY_PORT}&v7_token=${adminJwt}`);
console.log("2. Phong thi Hoc sinh v7 - Cloud Core (mo Cua so B):");
console.log(`   http://127.0.0.1:${WEB_PORT}/index-v2.html?v7_core=http://127.0.0.1:${CLOUD_PORT}&v7_token=${stuJwt}`);
console.log("3. Phong thi Hoc sinh v7 - Tram Dem LAN (Campus Relay):");
console.log(`   http://127.0.0.1:${WEB_PORT}/index-v2.html?v7_relay=http://127.0.0.1:${RELAY_PORT}`);
console.log("(Giu cua so nay mo khi test thu cong — Nhan Ctrl + C de dung)");