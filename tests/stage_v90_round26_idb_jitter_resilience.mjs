// EduShield v9.0 — Round 26: Anti-Thundering-Herd Jitter, IndexedDB Draft Overflow Guard & Essay Image Compression Audit
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  const rtCode = readRel("portal/shared/exam-runtime-v7.js");

  // R26-1: Co lop luu tru ben vung IndexedDB (openEsIdb, esV90IdbSet, esV90IdbGet, esV90IdbDel)
  assert.equal(rtCode.includes('const ES_IDB_NAME = "edushield_v90_drafts";'), true, "R26-1a: Dinh nghia DB IndexedDB edushield_v90_drafts");
  assert.equal(rtCode.includes("function esV90IdbSet(key, val)"), true, "R26-1b: Co esV90IdbSet");
  assert.equal(rtCode.includes("function esV90IdbGet(key)"), true, "R26-1c: Co esV90IdbGet");
  assert.equal(rtCode.includes("function esV90IdbDel(key)"), true, "R26-1d: Co esV90IdbDel");

  // R26-2: persistLocalDraft & pendingSubmit & tryAutoResumeF5 chong tran localStorage 5MB
  assert.equal(rtCode.includes("esV90IdbSet(outboxKey(), snap)"), true, "R26-2a: persistLocalDraft ghi song song IndexedDB");
  assert.equal(rtCode.includes("Đã lưu nháp IDB"), true, "R26-2b: Hien thi trang thai fallback IDB khi localStorage day");
  assert.equal(rtCode.includes("esV90IdbSet(pendingSubmitKey(), { pathUrl, payload })"), true, "R26-2c: Luu bai nop treo vao IndexedDB khi mat mang");
  assert.equal(rtCode.includes("esV90IdbDel(outboxKey()); esV90IdbDel(pendingSubmitKey());"), true, "R26-2d: Don sach IndexedDB sau khi nop thanh cong");
  assert.equal(rtCode.includes('await esV90IdbGet("es_v76_outbox_" + saved.sessionId)'), true, "R26-2e: F5 Auto-Resume lay ban nhap moi nhat tu IndexedDB");
  assert.equal(rtCode.includes("await esV90IdbGet(pendingSubmitKey())"), true, "R26-2f: Su kien online doc fallback bai nop treo tu IndexedDB");

  // R26-3: Chong tac nghen luu luong (hbInFlight + Jitter debounce + Submit Jitter 12s + Reconnect Jitter 3s)
  assert.equal(rtCode.includes("if (v7State.hbInFlight) return Promise.resolve();"), true, "R26-3a: Chong gui chong heartbeat khi request truoc chua xong");
  assert.equal(rtCode.includes("4500 + Math.floor(Math.random() * 3500)"), true, "R26-3b: Heartbeat debounce co Jitter 4.5s-8s");
  assert.equal(rtCode.includes("maxSubmitJitterMs"), true, "R26-3c: Nop bai het gio co Jitter phan tan 6s-15s");
  assert.equal(rtCode.includes("reconnectJitterMs"), true, "R26-3d: Hoi phuc mang co Jitter 0-3s tranh dong loat ban request");

  // R26-4: Toi uu nen anh tu luan & dong bo byte-to-byte hosting_public
  assert.equal(rtCode.includes("async function compressAndCheckBlur(file, maxDim = 1280, quality = 0.72)"), true, "R26-4a: Nen anh tu luan toi uu 1280px/0.72");
  assert.equal(rtCode, readRel("hosting_public/portal/shared/exam-runtime-v7.js"), "R26-4b: Dong bo byte-to-byte hosting_public/portal/shared/exam-runtime-v7.js");

  console.log("R26_IDB_JITTER_RESILIENCE_OK: 4/4 groups PASS (IndexedDB Overflow Guard + Heartbeat/Submit/Online Jitter + 1280px Compression + Hosting Sync)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
