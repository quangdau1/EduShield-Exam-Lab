import assert from "node:assert/strict";
import {
  buildQuestionSimProfile,
  areVariantSiblings,
  countDistinctVariantSlots,
  pickDistinctVariantQuestions
} from "../portal/shared/qbank-dedup.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) {
    console.log("  [PASS] " + name);
    passed++;
  } else {
    console.error("  [FAIL] " + name + (detail ? " -> " + detail : ""));
    failed++;
  }
}

console.log("=== CONG 5: VARIANT DRAW LOCK GATE (v6.1) ===");

// Mau thuc te Cau 19 (3 bien the KHONG co variant_group_id, doi ten bien A/B va doi so lieu)
const q19_v1 = { id: "q19_1", type: "short", level: "VD", stem_html: "Tính giá trị của biểu thức $A = (6 - x)(x + 6) - (x + 2)^2$ tại $x = \\frac{1}{2}$ (kết quả viết dưới dạng số thập phân).", short_answer: "29.5" };
const q19_v2 = { id: "q19_2", type: "short", level: "VD", stem_html: "Tính giá trị của biểu thức $B = (7 - x)(x + 7) - (x - 4)^2$ tại $x = \\frac{1}{2}$ (kết quả viết dưới dạng số thập phân).", short_answer: "36.5" };
const q19_v3 = { id: "q19_3", type: "short", level: "VD", stem_html: "Tính giá trị của biểu thức $A = (8 - x)(x + 8) - (x + 5)^2$ tại $x = \\frac{1}{2}$ (kết quả viết dưới dạng số thập phân).", short_answer: "33.5" };

// Mau thuc te Cau 16 (3 bien the bo so Pitago 12-16-20, 15-20-25, 18-24-30, KHONG co variant_group_id)
const q16_v1 = { id: "q16_1", type: "tf", level: "VD", stem_html: "Cho $\\triangle ABC$ vuông tại $A$ có $AB = 12$ cm, $AC = 16$ cm, $BC = 20$ cm, đường cao $AH$ ($H \\in BC$). Từ $H$ kẻ $HM \\perp AB$ ($M \\in AB$), $HN \\perp AC$ ($N \\in AC$). Tia phân giác góc $BAC$ cắt $BC$ tại $D$. Qua $D$ kẻ $DE \\parallel AB$ ($E \\in AC$). Xét tính đúng hoặc sai của các phát biểu sau:" };
const q16_v2 = { id: "q16_2", type: "tf", level: "VD", stem_html: "Cho $\\triangle ABC$ vuông tại $A$ có $AB = 15$ cm, $AC = 20$ cm, $BC = 25$ cm, đường cao $AH$ ($H \\in BC$). Từ $H$ kẻ $HM \\perp AB$ ($M \\in AB$), $HN \\perp AC$ ($N \\in AC$). Tia phân giác góc $BAC$ cắt $BC$ tại $D$. Qua $D$ kẻ $DE \\parallel AB$ ($E \\in AC$). Xét tính đúng hoặc sai của các phát biểu sau:" };
const q16_v3 = { id: "q16_3", type: "tf", level: "VD", stem_html: "Cho $\\triangle ABC$ vuông tại $A$ có $AB = 18$ cm, $AC = 24$ cm, $BC = 30$ cm, đường cao $AH$ ($H \\in BC$). Từ $H$ kẻ $HM \\perp AB$ ($M \\in AB$), $HN \\perp AC$ ($N \\in AC$). Tia phân giác góc $BAC$ cắt $BC$ tại $D$. Qua $D$ kẻ $DE \\parallel AB$ ($E \\in AC$). Xét tính đúng hoặc sai của các phát biểu sau:" };

// Cac cau doc lap khac dang (khong duoc gop nham)
const q21 = { id: "q21", type: "short", level: "VD", stem_html: "Cho $\\triangle ABC$ vuông tại $A$ có $AB = 15$ cm, $AC = 20$ cm, $BC = 25$ cm. Tia phân giác của góc $BAC$ cắt $BC$ tại $D$, qua $D$ kẻ $DE \\parallel AB$ ($E \\in AC$). Tính tích $7 \\cdot DE$ (đơn vị: cm).", short_answer: "60" };
const qOther1 = { id: "qo1", type: "short", level: "VD", stem_html: "Tìm giá trị nhỏ nhất của đa thức $P(x) = x^2 - 6x + 14$.", short_answer: "5" };
const qOther2 = { id: "qo2", type: "short", level: "VD", stem_html: "Một hình chóp tứ giác đều có cạnh đáy $6$ cm và chiều cao $8$ cm. Tính thể tích hình chóp (đơn vị: $\\text{cm}^3$).", short_answer: "96" };
const qOther3 = { id: "qo3", type: "short", level: "VD", stem_html: "Hệ số của hạng tử $x^2y$ sau khi thu gọn đa thức $(2x + y)^3 - 8x^3$ là bao nhiêu?", short_answer: "12" };

// V1: 3 bien the Cau 19 khong co variant_group_id -> gom dung 1 khuon
const p19 = [q19_v1, q19_v2, q19_v3].map(buildQuestionSimProfile);
check(
  "V1: 3 bien the Cau 19 (du khong co variant_group_id & doi ten bien A/B) gom thanh dung 1 khuon",
  areVariantSiblings(p19[0], p19[1]) && areVariantSiblings(p19[1], p19[2]) && areVariantSiblings(p19[0], p19[2]) && countDistinctVariantSlots([q19_v1, q19_v2, q19_v3]) === 1
);

// V2: 3 bien the Cau 16 bo so Pitago khac nhau -> gom dung 1 khuon
check(
  "V2: 3 bien the Cau 16 (bo so 12-16-20, 15-20-25, 18-24-30) gom thanh dung 1 khuon",
  countDistinctVariantSlots([q16_v1, q16_v2, q16_v3]) === 1
);

// V3: Khong gop nham cac cau doc lap khac dang (ke ca 2 cau ngan khac phep toan)
const shortDiff1 = { id: "sd1", type: "mc", stem_html: "Tìm $x$ biết $x + 2 = 5$." };
const shortDiff2 = { id: "sd2", type: "mc", stem_html: "Tìm $x$ biết $3 \\cdot x = 9$." };
check(
  "V3: Khong gop nham cau khac dang (q19 vs q21 vs qOther1..3 -> 5 khuon; 2 cau ngan khac phep tinh -> 2 khuon)",
  countDistinctVariantSlots([q19_v1, q21, qOther1, qOther2, qOther3]) === 5 &&
  !areVariantSiblings(buildQuestionSimProfile(shortDiff1), buildQuestionSimProfile(shortDiff2))
);

// V4: Stress test 200 ma de tu kho 7 cau short (3 bien the Cau 19 + 4 cau doc lap = 5 khuon)
const shortPool = [q19_v1, q19_v2, q19_v3, q21, qOther1, qOther2, qOther3];
let dupViolations = 0;
const seenQ19Ids = new Set();
for (let trial = 0; trial < 200; trial++) {
  const res = pickDistinctVariantQuestions(shortPool, 4, []);
  const q19Picked = res.picked.filter(x => x.id.startsWith("q19_"));
  if (res.picked.length !== 4 || q19Picked.length > 1) dupViolations++;
  q19Picked.forEach(x => seenQ19Ids.add(x.id));
}
check(
  "V4: Rut 200 ma de ngau nhien -> 0/200 lan trung bien the Cau 19 & xoay vong du ca 3 bien the qua cac ma de",
  dupViolations === 0 && seenQ19Ids.size === 3,
  JSON.stringify({ dupViolations, seenQ19Ids: [...seenQ19Ids] })
);

// V5: Khoa xuyen o ma tran (O 1 da boc q19_v1 -> O 2 khong bao gio boc q19_v2 hay q19_v3)
const cell1 = pickDistinctVariantQuestions([q19_v1], 1, []);
const cell2 = pickDistinctVariantQuestions([q19_v2, q19_v3, qOther1], 2, cell1.profiles);
check(
  "V5: Khoa xuyen o ma tran (O 1 da boc bien the #1 -> O 2 tu dong loai bien the #2 & #3, chi con qOther1)",
  cell2.picked.length === 1 && cell2.picked[0].id === "qo1",
  JSON.stringify(cell2.picked.map(x => x.id))
);

// V6: Khoa cung theo variant_group_id ngay ca khi loi van khac nhau nhieu
const vgA = { id: "vga", type: "mc", variant_group_id: "vg_custom_01", stem_html: "Bài toán thực tế về vận tốc ô tô đi từ A đến B." };
const vgB = { id: "vgb", type: "mc", variant_group_id: "vg_custom_01", stem_html: "Một tàu hỏa di chuyển giữa hai ga với quãng đường khác." };
check(
  "V6: Khoa cung theo variant_group_id khi 2 cau duoc gan chung nhom bien the",
  countDistinctVariantSlots([vgA, vgB]) === 1
);

console.log(`\n=== KET QUA CONG 5 (VARIANT DRAW LOCK): ${passed} PASS / ${failed} FAIL ===`);
if (failed > 0) process.exit(1);