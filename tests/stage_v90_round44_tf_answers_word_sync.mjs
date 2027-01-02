// EduShield v9.0 — Round 44: Preserve tf_answers in Direct-Word Upload + Fix Vietnamese "ĐÚNG/SAI" & "a)." HDG Recovery
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

async function main() {
  // R44-1: trungtam-v7.html giu nguyen tf_answers va gan is_true tren tung menh de
  const ttHtml = readRel("portal/trungtam-v7.html");
  assert.equal(ttHtml.includes("tf_answers: Array.isArray(q.tf_answers) ? q.tf_answers.map(Boolean) : []"), true, "R44-1a: parseOneWordFileRich giu nguyen tf_answers tu docx-parser");
  assert.equal(ttHtml, readRel("hosting_public/portal/trungtam-v7.html"), "R44-1b: Dong bo hosting_public/portal/trungtam-v7.html");

  // R44-2: server.js parseTfFromHdgFallback doc chuan dang "a). [NB] Phát biểu là SAI..." & "b). [NB] Phát biểu là ĐÚNG..."
  const srvJs = readRel("services/cloud-core/src/server.js");
  const fnMatch = srvJs.match(/function parseTfFromHdgFallback\(hdgHtml, expectedLen = 4\) \{[\s\S]*?\n\}/);
  assert.ok(fnMatch, "R44-2a: Tim thay parseTfFromHdgFallback trong server.js");
  const parseTfFromHdgFallback = new Function("hdgHtml", "expectedLen", fnMatch[0] + "\nreturn parseTfFromHdgFallback(hdgHtml, expectedLen);");

  const sampleHdg = [
    "a). [NB] Phát biểu là SAI vì $M = (x-4)(3x+1)$. (0,25 điểm)",
    "b). [NB] Phát biểu là ĐÚNG vì $N = (x-1)(x+7)$. (0,25 điểm)",
    "c). [TH] Phát biểu là ĐÚNG vì $M = 0$. (0,25 điểm)",
    "d). [VD] Phát biểu là SAI vì không có nghiệm chung. (0,25 điểm)"
  ].join("<br/>");
  assert.deepEqual(parseTfFromHdgFallback(sampleHdg, 4), [false, true, true, false], "R44-2b: Doc chuan SDDS tu [HDG] co ky hieu a). va chu ĐÚNG co dau");

  const sampleHdgAllTrue = "a) Đúng.<br>b) ĐÚNG.<br>c) đúng.<br>d) Đúng.";
  assert.deepEqual(parseTfFromHdgFallback(sampleHdgAllTrue, 4), [true, true, true, true], "R44-2c: Doc chuan DDDD khi ca 4 y deu Dung");

  // R44-3: v90-docx-vault-parser.js ho tro a). va dong bo hosting_public
  const vpJs = readRel("portal/shared/v90-docx-vault-parser.js");
  assert.equal(vpJs.includes("const tfM = txt.match(/^([a-d])\\s*[.)]+\\s*(.+)$/);"), true, "R44-3a: Ho tro ky hieu a). trong bo doc du phong");
  assert.equal(vpJs, readRel("hosting_public/portal/shared/v90-docx-vault-parser.js"), "R44-3b: Dong bo hosting_public/portal/shared/v90-docx-vault-parser.js");

  console.log("R44_TF_ANSWERS_WORD_SYNC_OK: 3/3 groups PASS (Preserved tf_answers + Fixed Vietnamese ĐÚNG/SAI & a). HDG Recovery + Zero Regression)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
