import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  shieldMath, unshieldMath, cleanMathExpr,
  protectMathForHtml, fromUtf8B64, auditQuestionMath
} from "../portal/shared/safe-math-renderer.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let passed = 0, failed = 0;

function check(name, cond, detail = "") {
  if (cond) {
    passed++;
    console.log("  [PASS]", name);
  } else {
    failed++;
    console.error("  [FAIL]", name, detail ? ("-> " + detail) : "");
  }
}

console.log("=== GOLDEN CORPUS GATE (v4.9.1) ===");

{
  const raw = "B. Sai, vì nếu $2 < a < 3$ thì $M \\cdot N > 0$.";
  const html = protectMathForHtml(raw);
  check("Case 1: Bao ve '<a' trong $2 < a < 3$ bang data-b64", !html.includes("<a") && html.includes('class="es-math-slot"'), html);
  const m = html.match(/data-b64="([^"]+)"/);
  check("Case 1b: Giai ma data-b64 tra nguyen ven '2 < a < 3'", m && fromUtf8B64(m[1]) === "2 < a < 3", m ? fromUtf8B64(m[1]) : "no match");
}

{
  const raw = "a) [VD] $P=(2x^{2}y)\\cdot (3xy^{2})\\cdot (a\\cdot x^{2}y)=(2\\cdot 3\\cdot a)\\cdot (x^{2}\\cdot x\\cdot x^{2})\\cdot (y\\cdot y^{2}\\cdot y)=6a\\cdot x^{5}y^{4}$.";
  const sh = shieldMath(raw);
  const splitTest = sh.text.replace(/(^|\s+)([a-d])\)\s*/gi, "\n<$2>) ");
  const restored = unshieldMath(splitTest, sh.tokens);
  const aSplits = (restored.match(/<a>\)/g) || []).length;
  check("Case 2: Math-Shield chong cat nham 'a)' trong cong thuc", aSplits === 1 && restored.includes("(2\\cdot 3\\cdot a)"), restored);
}

{
  const raw = "Suy ra $1^{3}<\\left( 1+\\frac{1}{y} \\right)^{3}\\le 2^{3}\\Rightarrow 1<m\\le 8$.";
  const html = protectMathForHtml(raw);
  const rep = auditQuestionMath({ type: "essay", stem_html: raw });
  check("Case 3: Bat dang thuc 1^3 < (...)^3 khong loi HTML & dat audit", !html.includes("<\\left") && rep.ok, JSON.stringify(rep.issues));
}

{
  const cleaned = cleanMathExpr("\\quad n\\in \\mathbb{N}^");
  check("Case 4: Got \\quad va sua \\mathbb{N}^ -> \\mathbb{N}^{*}", cleaned === "n\\in \\mathbb{N}^{*}", cleaned);
}

{
  const c1 = cleanMathExpr("E_{m?i} = 5(2x)^2");
  const c2 = cleanMathExpr("K_{t?ng} = 5h^2p");
  check("Case 5: Sua tu dong E_{m?i} va K_{t?ng}", c1.includes("\\text{mới}") && c2.includes("\\text{tổng}"), c1 + " | " + c2);
}

{
  const rep = auditQuestionMath({ type: "mc", stem_html: "Tính $X_{q?z} + 1$" });
  check("Case 6: Bat loi hong font la X_{q?z} dua vao needs_review", rep.needs_review === true && rep.issues.length >= 1, JSON.stringify(rep));
}

{
  const rep1 = auditQuestionMath({ type: "mc", stem_html: "Giá trị $x = 5 + y" });
  const rep2 = auditQuestionMath({ type: "mc", stem_html: "Biểu thức \\frac{1}{2} + x" });
  check("Case 7: Bat le dau $ va lenh LaTeX lot ngoai", rep1.needs_review && rep2.needs_review, JSON.stringify([rep1.issues, rep2.issues]));
}

try {
  const mod = await import("../portal/shared/docx-parser.js");
  const fn = mod.parseRawText || mod.parseTextQuestions || mod.parsePlainText;
  if (typeof fn !== "function") throw new Error("Export keys: " + Object.keys(mod).join(", "));

  const sampleDoc = [
    "Câu 1. [VD] Hai đơn thức $M=(a-2)x^4y^2$ và $N=(3-a)x^4y^2$. Khẳng định nào đúng?",
    "A. Đúng, vì $M \\cdot N < 0$.",
    "[[U]]B. Sai, vì nếu $2 < a < 3$ thì $M, N$ cùng dấu.[[/U]]",
    "C. Đúng, vì tổng $M + N > 0$.",
    "D. Vô số. Hướng dẫn giải chi tiết: Xét tích $M\\cdot N = (a-2)(3-a)x^8y^4$. Với $2 < a < 3$ ta có $M\\cdot N > 0$.",
    "",
    "Câu 2. [TL] [VD] Cho biểu thức $P = x^2 - 4y^2$ với $\\quad x,y\\in \\mathbb{N}^$.",
    "a) [VD] Phân tích $P$ thành nhân tử.",
    "b) [VDC] Tìm nghiệm nguyên dương của $P = 5$.",
    "c) [PT] Tính $K_{t?ng}$ khi $x = 3$.",
    "d) [ST] Chứng minh $P \\ne 2026$.",
    "[HDG] a) $P=(x-2y)(x+2y)$. b) $(x-2y)(x+2y)=5$."
  ].join("\n");

  const rawRes = await fn(sampleDoc);
  const qs = Array.isArray(rawRes) ? rawRes : (rawRes && Array.isArray(rawRes.questions) ? rawRes.questions : null);
  if (!qs) throw new Error("Ket qua parseRawText khong co mang questions: " + JSON.stringify(rawRes).slice(0, 200));

  const q1 = qs[0], q2 = qs[1];
  check("Case 8a: parseRawText tach du 2 cau (1 MC + 1 Essay)", qs.length === 2 && q1.type === "mc" && q2.type === "essay", JSON.stringify(qs.map(x => x.type)));
  check("Case 8b: Y D tach sach 'Huong dan giai chi tiet:' sang hdg", q1 && q1.options[3] === "Vô số." && q1.hdg.includes("2 < a < 3"), JSON.stringify({ D: q1 && q1.options[3], hdg: q1 && q1.hdg }));
  check("Case 8c: Y B giu nguyen bat dang thuc $2 < a < 3$ & nhan dap an B", q1 && q1.correct_index === 1 && q1.options[1].includes("2 < a < 3"), JSON.stringify({ ci: q1 && q1.correct_index, B: q1 && q1.options[1] }));
  check("Case 8d: Cau [TL] sua \\mathbb{N}^ va K_{t?ng}, 0 loi needs_review", q2 && q2.stem_html.includes("\\mathbb{N}^{*}") && q2.stem_html.includes("\\text{tổng}") && !q2.needs_review, JSON.stringify({ stem: q2 && q2.stem_html, issues: q2 && q2.review_issues }));

  const corpusDir = path.join(__dirname, "golden_corpus");
  if (fs.existsSync(corpusDir)) {
    const extraFiles = fs.readdirSync(corpusDir).filter(f => /\.(txt|md)$/i.test(f) && !/^readme/i.test(f));
    for (const ef of extraFiles) {
      const txt = fs.readFileSync(path.join(corpusDir, ef), "utf8");
      const rr = await fn(txt);
      const rqs = Array.isArray(rr) ? rr : (rr && rr.questions) || [];
      const bad = rqs.filter(x => x.needs_review).length;
      check("Corpus file [" + ef + "] (" + rqs.length + " cau, " + bad + " needs_review)", rqs.length > 0 && bad === 0, "Co " + bad + " cau loi cong thuc");
    }
  }
} catch (e) {
  console.warn("  [WARN] Loi Case 8 docx-parser:\n" + (e && e.stack ? e.stack : e));
  failed++;
}

console.log(`\n=== KET QUA GOLDEN GATE: ${passed} PASS / ${failed} FAIL ===`);
if (failed > 0) process.exit(1);