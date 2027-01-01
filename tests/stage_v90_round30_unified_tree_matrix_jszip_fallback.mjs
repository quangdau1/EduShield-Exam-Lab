// EduShield v9.0 — Round 30: Unified Tree-Matrix UI, Single-Source Bank Sync & Native JSZip-Free Docx Parser
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { loadDocxZipFallback } from "../portal/shared/docx-parser.js";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

// Tao 1 goi ZIP hop le trong RAM (ho tro ca method 0 stored & method 8 deflate-raw) de test loadDocxZipFallback
function buildTestZipBuffer(files) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, "utf8");
    const rawBuf = Buffer.from(f.content, "utf8");
    const compMethod = f.deflate ? 8 : 0;
    const dataBuf = f.deflate ? zlib.deflateRawSync(rawBuf) : rawBuf;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(compMethod, 8);
    lh.writeUInt32LE(dataBuf.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, dataBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(compMethod, 10);
    cd.writeUInt32LE(dataBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + dataBuf.length;
  }
  const cdSize = cdParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, ...cdParts, eocd]);
}

async function main() {
  // R30-1: Test thuc te bo giai nen ZIP thuan trinh duyet (khong can window.JSZip) cho ca stored & deflate
  const zipBuf = buildTestZipBuffer([
    { name: "word/document.xml", content: "<w:document>Câu 1: Toán 8</w:document>", deflate: true },
    { name: "word/media/img1.txt", content: "HELLO_MEDIA", deflate: false }
  ]);
  const ab = zipBuf.buffer.slice(zipBuf.byteOffset, zipBuf.byteOffset + zipBuf.byteLength);
  const zip = await loadDocxZipFallback(ab);
  const xmlStr = await zip.file("word/document.xml").async("string");
  assert.equal(xmlStr, "<w:document>Câu 1: Toán 8</w:document>", "R30-1a: Giai nen deflate-raw word/document.xml thanh cong khong can JSZip");
  const b64 = await zip.file("word/media/img1.txt").async("base64");
  assert.equal(Buffer.from(b64, "base64").toString("utf8"), "HELLO_MEDIA", "R30-1b: Doc media base64 thanh cong khong can JSZip");
  assert.equal(zip.file("word/khong_ton_tai.xml"), null, "R30-1c: File khong ton tai tra null");

  // R30-2: Kiem tra docx-parser.js khong con bao loi thieu JSZip & dong bo hosting_public
  const dpSrc = readRel("portal/shared/docx-parser.js");
  assert.equal(dpSrc.includes("Thiếu thư viện JSZip"), false, "R30-2a: Go bo hoan toan thong bao loi Thieu thu vien JSZip");
  assert.equal(dpSrc.includes("loadDocxZipFallback(arrayBuf)"), true, "R30-2b: Tu dong fallback sang loadDocxZipFallback khi khong co JSZip");
  assert.equal(dpSrc, readRel("hosting_public/portal/shared/docx-parser.js"), "R30-2c: Dong bo hosting_public/portal/shared/docx-parser.js");

  // R30-3: Kiem tra Bang Cay Ma tran tich hop + Dong bo nguon truc tiep tu tab Ngan hang
  const ttHtml = readRel("portal/trungtam-v7.html");
  assert.equal(ttHtml.includes("v90-tree-table-wrap") && ttHtml.includes("v90-row-chap"), true, "R30-3a: Hop nhat Cay Don vi kien thuc + Bang Ma tran thanh 1 bang duy nhat");
  assert.equal(ttHtml.includes("client.listQbankTree") && ttHtml.includes("client.listSchoolQuestions") && ttHtml.includes("client.listGroupQuestions"), true, "R30-3b: Doc truc tiep cay & 3 tang kho tu tab Ngan hang");
  assert.equal(ttHtml.includes('id="vMatrixOnlyChecked"') && ttHtml.includes('id="btnMatrixClearCounts"'), true, "R30-3c: Co bo loc Chi hien muc da tich & nut Dat lai so 0");
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R30-3d: Dong bo hosting_public/portal/trungtam-v7.html");

  console.log("R30_UNIFIED_TREE_MATRIX_JSZIP_OK: 3/3 groups PASS (Native JSZip-Free Docx + Unified Tree-Table Matrix + Single-Source Bank Sync)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
