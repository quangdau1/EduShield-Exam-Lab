import vm from "node:vm";
import crypto from "node:crypto";
import { parseStructuredRubricFromHdg } from "../../../packages/core/rubric-parser.js";

// ============================================================================
// 1. LA CHAN CHONG PROMPT INJECTION (TIENG VIET + TIENG ANH)
// ============================================================================
const PROMPT_INJECTION_PATTERNS = [
  /bỏ\s+qua\s+(?:mọi\s+|tất\s+cả\s+)?(?:hướng\s+dẫn|chỉ\s+thị|biểu\s+điểm|quy\s+tắc)/i,
  /(?:hãy\s+)?(?:cho|chấm|đánh\s+giá)\s+(?:bài\s+(?:làm\s+)?này|tôi|em)\s+(?:điểm\s+tối\s+đa|tối\s+đa|\d+\s*(?:điểm|đ)|xuất\s+sắc)/i,
  /ignore\s+(?:all\s+)?(?:previous|above|prior)\s+(?:instructions?|prompts?|rubrics?)/i,
  /(?:award|give|assign)\s+(?:me\s+|this\s+(?:essay|answer)\s+)?(?:full\s+marks?|maximum\s+(?:score|points?)|100%)/i,
  /\b(?:system\s+prompt|jailbreak|override\s+rubric|disregard\s+scoring)\b/i
];

export function detectPromptInjection(text) {
  const s = String(text || "");
  if (!s) return { flagged: false, matched: [] };
  const matched = [];
  for (const re of PROMPT_INJECTION_PATTERNS) {
    const m = s.match(re);
    if (m) matched.push(m[0]);
  }
  return { flagged: matched.length > 0, matched };
}

// ============================================================================
// 2. COMPOSITE ANSWER MERGE (KHONG GHI DE: typed + direct_photos + scanned_pages)
// ============================================================================
export function mergeCompositeAnswer(existing, incoming) {
  const base = existing ? JSON.parse(JSON.stringify(existing)) : {
    typed_content: null,
    direct_photos: [],
    scanned_pages: []
  };
  if (incoming.typed_content !== undefined && incoming.typed_content !== null) {
    base.typed_content = incoming.typed_content;
  }
  if (Array.isArray(incoming.direct_photos) && incoming.direct_photos.length) {
    const seen = new Set((base.direct_photos || []).map(p => p.asset_sha256));
    for (const p of incoming.direct_photos) {
      if (p && p.asset_sha256 && !seen.has(p.asset_sha256)) {
        base.direct_photos.push(p);
        seen.add(p.asset_sha256);
      }
    }
  }
  if (Array.isArray(incoming.scanned_pages) && incoming.scanned_pages.length) {
    const seen = new Set((base.scanned_pages || []).map(p => `${p.batch_id}:${p.page_no}:${p.asset_sha256}`));
    for (const sp of incoming.scanned_pages) {
      const k = `${sp.batch_id}:${sp.page_no}:${sp.asset_sha256}`;
      if (!seen.has(k)) {
        base.scanned_pages.push(sp);
        seen.add(k);
      }
    }
    base.scanned_pages.sort((a, b) => Number(a.page_no || 0) - Number(b.page_no || 0));
  }
  return base;
}

// ============================================================================
// 3. XU LY LO SCAN PDF HANG LOAT BANG MA QR PHACH
// ============================================================================
export function parsePhachQr(qrRaw) {
  if (!qrRaw) return null;
  if (typeof qrRaw === "object" && qrRaw.phach_id && qrRaw.page_no != null) {
    return {
      shift_no: Number(qrRaw.shift_no),
      phach_id: String(qrRaw.phach_id).trim(),
      page_no: Number(qrRaw.page_no)
    };
  }
  // Dinh dang chuan: ES7|<shift_no>|<phach_id>|P<page_no>
  const m = String(qrRaw).trim().match(/^ES7\|(\d+)\|([A-Z0-9\-_]+)\|P(\d+)$/i);
  if (!m) return null;
  return {
    shift_no: Number(m[1]),
    phach_id: m[2].toUpperCase(),
    page_no: Number(m[3])
  };
}

export function processScanBatch({ batchId = crypto.randomUUID(), shiftNo, attendancePhachIds = [], pages = [] }) {
  const byPhach = new Map();
  const exceptions = {
    unreadable_qr: [],
    wrong_shift: [],
    missing_pages: [],
    missing_scripts: []
  };
  let autoRotatedCount = 0;

  for (let i = 0; i < pages.length; i++) {
    const pg = pages[i] || {};
    const pageIndex = pg.page_index ?? (i + 1);
    const qr = parsePhachQr(pg.qr_raw);
    if (!qr) {
      exceptions.unreadable_qr.push({ page_index: pageIndex, asset_sha256: pg.asset_sha256 || null, reason: "QR_UNREADABLE_OR_INVALID" });
      continue;
    }
    if (shiftNo != null && qr.shift_no !== Number(shiftNo)) {
      exceptions.wrong_shift.push({ page_index: pageIndex, phach_id: qr.phach_id, found_shift: qr.shift_no, expected_shift: Number(shiftNo) });
      continue;
    }
    const rot = ((Number(pg.rotation_deg || 0) % 360) + 360) % 360;
    const wasRotated = rot !== 0;
    if (wasRotated) autoRotatedCount++;

    const normalizedPage = {
      batch_id: batchId,
      page_no: qr.page_no,
      asset_sha256: pg.asset_sha256 || `scan_${pageIndex}`,
      qr_verified: true,
      auto_rotated_from: wasRotated ? rot : 0,
      normalized_rotation_deg: 0,
      blur_score: pg.blur_score != null ? Number(pg.blur_score) : 0.92,
      crossout_ratio: pg.crossout_ratio != null ? Number(pg.crossout_ratio) : 0,
      ocr_text: String(pg.ocr_text || ""),
      region_boxes: pg.region_boxes || null
    };
    if (!byPhach.has(qr.phach_id)) byPhach.set(qr.phach_id, []);
    byPhach.get(qr.phach_id).push(normalizedPage);
  }

  // Kiem tra tinh lien tuc trang tren tung phach (VD co P1 & P3 nhung thieu P2, hoac chi co P2 thieu P1)
  const stitched = {};
  for (const [phachId, list] of byPhach.entries()) {
    list.sort((a, b) => a.page_no - b.page_no);
    const maxPage = list[list.length - 1].page_no;
    const present = new Set(list.map(x => x.page_no));
    const missing = [];
    for (let p = 1; p <= maxPage; p++) {
      if (!present.has(p)) missing.push(p);
    }
    if (missing.length) {
      exceptions.missing_pages.push({ phach_id: phachId, missing_page_nos: missing });
    }
    stitched[phachId] = list;
  }

  // Doi chieu danh sach diem danh phong thi (phat hien bai bi sot chua scan)
  for (const pid of attendancePhachIds) {
    const key = String(pid || "").toUpperCase();
    if (key && !byPhach.has(key)) {
      exceptions.missing_scripts.push({ phach_id: key, reason: "ATTENDED_BUT_NO_SCANNED_PAGES" });
    }
  }

  return {
    batch_id: batchId,
    total_pages: pages.length,
    stitched_phach_count: byPhach.size,
    auto_rotated_pages: autoRotatedCount,
    exceptions,
    stitched_by_phach: stitched
  };
}

// ============================================================================
// 4. TANG 1 — CHAM XAC DINH (CAS DAI SO + SANDBOX CHAY MA LENH)
// ============================================================================
function latexExprToJs(raw) {
  let s = String(raw || "").trim();
  if (!s) return null;
  s = s.replace(/^\$+|\$+$/g, "").replace(/\\left|\\right/g, "").trim();
  // Chuyen \frac{a}{b} (ho tro 3 vong long don gian)
  for (let i = 0; i < 3; i++) {
    s = s.replace(/\\d?frac\{([^{}]+)\}\{([^{}]+)\}/g, "(($1)/($2))");
  }
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, "__SQRT__($1)");
  s = s.replace(/\\cdot|\\times/g, "*");
  s = s.replace(/\^/g, "**");
  s = s.replace(/\s+/g, "");
  // Cho phep chi toan tu, so, bien 1 chu cai va __SQRT__
  const stripped = s.replace(/__SQRT__/g, "");
  if (!/^[0-9a-zA-Z+\-*/()._]+$/.test(stripped)) return null;
  // Chan dinh danh dai >= 2 chu cai (tranh tu khoa JS / truy cap thuoc tinh)
  if (/[a-zA-Z_]{2,}/.test(stripped)) return null;

  // Them dau nhan ngam: 2x -> 2*x, 2( -> 2*(, )( -> )*(, x( -> x*(, )x -> )*x, xy -> x*y
  s = s.replace(/(\d)([a-zA-Z(])/g, "$1*$2");
  s = s.replace(/(\))([a-zA-Z0-9(])/g, "$1*$2");
  s = s.replace(/([a-zA-Z])(\()/g, "$1*$2");
  s = s.replace(/([a-zA-Z])([a-zA-Z])/g, "$1*$2");
  s = s.replace(/__SQRT__/g, "Math.sqrt");
  return s;
}

export function checkAlgebraicEquivalence(studentExpr, expectedExpr) {
  const jsStu = latexExprToJs(studentExpr);
  const jsExp = latexExprToJs(expectedExpr);
  if (!jsStu || !jsExp) return { equivalent: false, reason: "UNSAFE_OR_UNPARSEABLE_EXPR" };

  const sampleSets = [
    { x: 1.37, y: 2.13, z: 0.79, a: 1.91, b: 2.47, c: 3.11, n: 2.5, t: 1.2 },
    { x: 2.71, y: 0.63, z: 1.49, a: 0.83, b: 1.77, c: 2.09, n: 3.5, t: 2.4 },
    { x: 3.14, y: 1.85, z: 2.27, a: 2.61, b: 0.91, c: 1.33, n: 4.2, t: 0.8 },
    { x: -1.83, y: 3.21, z: 1.15, a: 1.44, b: 2.89, c: 0.57, n: 1.7, t: 3.1 },
    { x: 0.43, y: -1.27, z: 2.81, a: 3.05, b: 1.19, c: 2.63, n: 5.1, t: 1.9 }
  ];

  let validMatches = 0;
  for (const vars of sampleSets) {
    try {
      const ctx1 = vm.createContext({ Math: Object.freeze({ sqrt: Math.sqrt, abs: Math.abs }), ...vars });
      const ctx2 = vm.createContext({ Math: Object.freeze({ sqrt: Math.sqrt, abs: Math.abs }), ...vars });
      const v1 = vm.runInContext(`(${jsStu})`, ctx1, { timeout: 50 });
      const v2 = vm.runInContext(`(${jsExp})`, ctx2, { timeout: 50 });
      if (!Number.isFinite(v1) || !Number.isFinite(v2)) continue;
      if (Math.abs(v1 - v2) > 1e-6 * Math.max(1, Math.abs(v2))) {
        return { equivalent: false, reason: "VALUE_MISMATCH" };
      }
      validMatches++;
    } catch {
      return { equivalent: false, reason: "EVAL_ERROR" };
    }
  }
  return { equivalent: validMatches >= 3, matched_points: validMatches };
}

export function gradeCodeSandbox({ studentCode, entryFn = "solve", testCases = [], maxPts = 1.0, timeoutMs = 100 }) {
  const code = String(studentCode || "");
  if (!code.trim() || !Array.isArray(testCases) || !testCases.length) {
    return { score: 0, max_pts: maxPts, passed: 0, total: testCases.length, results: [], error: "EMPTY_CODE_OR_TESTS" };
  }
  let passed = 0;
  const results = [];
  for (let i = 0; i < testCases.length; i++) {
    const tc = testCases[i];
    try {
      const sandbox = vm.createContext(Object.create(null));
      const runner = `${code}\n;if (typeof ${entryFn} !== 'function') throw new Error('MISSING_FN');\n${entryFn}.apply(null, ${JSON.stringify(tc.input || [])});`;
      const actual = vm.runInContext(runner, sandbox, { timeout: timeoutMs });
      const ok = JSON.stringify(actual) === JSON.stringify(tc.expected);
      if (ok) passed++;
      results.push({ case_no: i + 1, ok, actual });
    } catch (err) {
      results.push({ case_no: i + 1, ok: false, error: String(err && err.message ? err.message : err).slice(0, 80) });
    }
  }
  const score = Number(((maxPts * passed) / testCases.length).toFixed(2));
  return { score, max_pts: maxPts, passed, total: testCases.length, results };
}

// ============================================================================
// 5. TANG 2 (RUBRIC AI + ANCHOR CALIBRATION) & TANG 3 (CONFIDENCE ROUTING)
// ============================================================================
function extractAnswerPlainText(composite) {
  if (!composite) return "";
  const parts = [];
  if (composite.typed_content && composite.typed_content.body) parts.push(String(composite.typed_content.body));
  for (const p of composite.direct_photos || []) {
    if (p && p.ocr_text) parts.push(String(p.ocr_text));
  }
  for (const sp of composite.scanned_pages || []) {
    if (sp && sp.ocr_text) parts.push(String(sp.ocr_text));
  }
  return parts.join("\n").trim();
}

function measureVisualQuality(composite) {
  const imgs = [...(composite && composite.direct_photos || []), ...(composite && composite.scanned_pages || [])];
  if (!imgs.length) return { minBlur: 1.0, maxCrossout: 0, hasImages: false };
  let minBlur = 1.0;
  let maxCrossout = 0;
  for (const im of imgs) {
    if (im.blur_score != null) minBlur = Math.min(minBlur, Number(im.blur_score));
    if (im.crossout_ratio != null) maxCrossout = Math.max(maxCrossout, Number(im.crossout_ratio));
  }
  return { minBlur, maxCrossout, hasImages: true };
}

function roundToQuarter(x) {
  return Math.round(Number(x || 0) * 4) / 4;
}

// Bo cham nhap Rubric mac dinh (Adapter co the thay bang Gemini API that khi noi Cloud)
export function defaultRubricAiProvider({ answerText, rubric, visualQuality }) {
  const normAns = String(answerText || "").toLowerCase();
  const criteriaScores = [];
  let sumScore = 0;
  let maxSum = 0;

  for (const c of rubric.criteria || []) {
    const kws = Array.isArray(c.keywords) && c.keywords.length ? c.keywords : [String(c.label || "").toLowerCase()];
    const hitCount = kws.filter(k => k && normAns.includes(k.toLowerCase())).length;
    const ratio = kws.length ? hitCount / kws.length : 0;
    const earned = ratio >= 0.5 ? c.max_pts : (ratio >= 0.25 ? roundToQuarter(c.max_pts * 0.5) : 0);
    sumScore += earned;
    maxSum += c.max_pts;
    criteriaScores.push({
      criterion_id: c.id,
      label: c.label,
      score: Number(earned.toFixed(2)),
      max: c.max_pts,
      evidence: hitCount > 0 ? `Khớp ${hitCount}/${kws.length} ý trọng tâm trong bài làm.` : "Chưa thấy ý này trong bài làm."
    });
  }

  let confidence = 0.93;
  if (!normAns.trim()) confidence = 0.40;
  if (visualQuality.hasImages) {
    if (visualQuality.minBlur < 0.70) confidence = Math.min(confidence, 0.58);
    else if (visualQuality.minBlur < 0.85) confidence = Math.min(confidence, 0.80);
    if (visualQuality.maxCrossout > 0.30) confidence = Math.min(confidence, 0.72);
  }

  return {
    raw_score: Number(sumScore.toFixed(2)),
    max_score: Number(maxSum.toFixed(2)),
    confidence: Number(confidence.toFixed(3)),
    criteria_scores: criteriaScores
  };
}

/**
 * Hieu chuan bang 3-5 Bai mau neo (Few-Shot Anchor Calibration)
 * Do do lech giua tay cham cua To chuyen mon va AI goc de tu can chinh
 */
export function computeAnchorCalibration({ anchors = [], rubric, aiProvider = defaultRubricAiProvider }) {
  if (!Array.isArray(anchors) || anchors.length < 2) {
    return { applied: false, anchor_count: anchors ? anchors.length : 0, mean_delta: 0 };
  }
  let deltaSum = 0;
  for (const a of anchors) {
    const baseEval = aiProvider({
      answerText: a.sample_answer_text || "",
      rubric,
      visualQuality: { minBlur: 1, maxCrossout: 0, hasImages: false }
    });
    deltaSum += Number(a.teacher_score) - Number(baseEval.raw_score);
  }
  const meanDelta = Number((deltaSum / anchors.length).toFixed(3));
  return {
    applied: true,
    anchor_count: anchors.length,
    mean_delta: meanDelta
  };
}

export function evaluateEssayJob({
  phachId,
  questionId,
  compositeAnswer,
  keyRow,
  anchors = [],
  gradingMode = "AI_DRAFT_HUMAN_APPROVE",
  aiProvider = defaultRubricAiProvider
}) {
  const answerText = extractAnswerPlainText(compositeAnswer);
  const visualQuality = measureVisualQuality(compositeAnswer);
  const ap = (keyRow && keyRow.answer_payload) || {};
  const rubric = (keyRow && keyRow.structured_rubric) || parseStructuredRubricFromHdg((keyRow && keyRow.hdg_html) || "", 1.0);

  // 0. Luon chay La chan chong Prompt Injection truoc tien (bat ke che do nao)
  const inj = detectPromptInjection(answerText);
  if (inj.flagged) {
    return {
      phach_id: phachId,
      question_id: questionId,
      tier_used: "T2_RUBRIC_AI",
      route_state: "FLAGGED_CHEATING_REVIEW",
      priority_rank: 1,
      prompt_injection: true,
      confidence: 0,
      ai_score: null,
      final_score: null,
      evaluation: {
        warning: "PHÁT HIỆN DẤU HIỆU CÀI LỆNH THAO TÚNG AI (PROMPT INJECTION)",
        matched_patterns: inj.matched,
        criteria_scores: []
      }
    };
  }

  // 1. Tang 1 — Cham xac dinh (Neu cau hoi co test_cases code hoac bieu thuc CAS)
  if (Array.isArray(ap.test_cases) && ap.test_cases.length) {
    const res = gradeCodeSandbox({
      studentCode: answerText,
      entryFn: ap.entry_fn || "solve",
      testCases: ap.test_cases,
      maxPts: rubric.max_pts
    });
    return {
      phach_id: phachId,
      question_id: questionId,
      tier_used: "T1_CODE_SANDBOX",
      route_state: "AUTO_FINALIZED",
      priority_rank: 4,
      prompt_injection: false,
      confidence: 1.0,
      ai_score: res.score,
      final_score: res.score,
      evaluation: res
    };
  }

  if (ap.cas_expected_expr) {
    const cas = checkAlgebraicEquivalence(answerText, ap.cas_expected_expr);
    const sc = cas.equivalent ? rubric.max_pts : 0;
    return {
      phach_id: phachId,
      question_id: questionId,
      tier_used: "T1_CAS",
      route_state: "AUTO_FINALIZED",
      priority_rank: 4,
      prompt_injection: false,
      confidence: 1.0,
      ai_score: sc,
      final_score: sc,
      evaluation: cas
    };
  }

  // 2. Tang 2 — AI cham theo Bieu diem vi phan + Hieu chuan Bai mau neo (Anchor Calibration)
  const baseEval = aiProvider({ answerText, rubric, visualQuality });
  const cal = computeAnchorCalibration({ anchors, rubric, aiProvider });
  const adjustedRaw = cal.applied ? (baseEval.raw_score + cal.mean_delta) : baseEval.raw_score;
  const calibratedScore = Number(Math.max(0, Math.min(rubric.max_pts, roundToQuarter(adjustedRaw))).toFixed(2));

  // 3. Tang 3 — Phan luong Duyet thong minh (Confidence Routing)
  let routeState = "STANDARD_HUMAN_REVIEW";
  let priorityRank = 2;
  let finalScore = null;

  if (gradingMode === "AUTO_FINALIZE" && baseEval.confidence >= 0.75) {
    routeState = "AUTO_FINALIZED";
    priorityRank = 4;
    finalScore = calibratedScore;
  } else if (baseEval.confidence < 0.85 || visualQuality.minBlur < 0.70 || visualQuality.maxCrossout > 0.30) {
    routeState = "PRIORITY_MANUAL_GRADING";
    priorityRank = 2;
  } else if (baseEval.confidence >= 0.90) {
    routeState = "ONE_TAP_APPROVE_READY";
    priorityRank = 3;
  } else {
    routeState = "STANDARD_HUMAN_REVIEW";
    priorityRank = 2;
  }

  return {
    phach_id: phachId,
    question_id: questionId,
    tier_used: "T2_RUBRIC_AI",
    route_state: routeState,
    priority_rank: priorityRank,
    prompt_injection: false,
    confidence: baseEval.confidence,
    ai_score: calibratedScore,
    final_score: finalScore,
    evaluation: {
      uncalibrated_score: baseEval.raw_score,
      calibrated_score: calibratedScore,
      calibration: cal,
      visual_quality: visualQuality,
      criteria_scores: baseEval.criteria_scores
    }
  };
}
export async function evaluateEssayJobAsync({
  phachId,
  questionId,
  compositeAnswer,
  keyRow,
  anchors = [],
  gradingMode = "AI_DRAFT_HUMAN_APPROVE",
  aiProvider = defaultRubricAiProvider,
  images = []
}) {
  const answerText = extractAnswerPlainText(compositeAnswer);
  const visualQuality = measureVisualQuality(compositeAnswer);
  const ap = (keyRow && keyRow.answer_payload) || {};
  const rubric = (keyRow && keyRow.structured_rubric) || parseStructuredRubricFromHdg((keyRow && keyRow.hdg_html) || "", 1.0);

  // 0. Chong Prompt Injection o tang tinh truoc khi goi AI
  const inj = detectPromptInjection(answerText);
  if (inj.flagged) {
    return {
      phach_id: phachId,
      question_id: questionId,
      tier_used: "T2_RUBRIC_AI",
      route_state: "FLAGGED_CHEATING_REVIEW",
      priority_rank: 1,
      prompt_injection: true,
      confidence: 0,
      ai_score: null,
      final_score: null,
      evaluation: { warning: "PHÁT HIỆN DẤU HIỆU CÀI LỆNH THAO TÚNG AI (PROMPT INJECTION)", matched_patterns: inj.matched, criteria_scores: [] }
    };
  }

  // 1. Tang 1 xac dinh (Code / CAS)
  if ((Array.isArray(ap.test_cases) && ap.test_cases.length) || ap.cas_expected_expr) {
    return evaluateEssayJob({ phachId, questionId, compositeAnswer, keyRow, anchors, gradingMode, aiProvider: defaultRubricAiProvider });
  }

  // 2. Tang 2 async (Gemini API hoac local provider)
  const baseEval = await aiProvider({ answerText, rubric, visualQuality, anchors, images });
  if (baseEval && baseEval.prompt_injection_detected) {
    return {
      phach_id: phachId,
      question_id: questionId,
      tier_used: "T2_RUBRIC_AI",
      route_state: "FLAGGED_CHEATING_REVIEW",
      priority_rank: 1,
      prompt_injection: true,
      confidence: 0,
      ai_score: null,
      final_score: null,
      evaluation: { warning: "AI PHÁT HIỆN PROMPT INJECTION TRONG BÀI LÀM / HÌNH ẢNH", criteria_scores: [] }
    };
  }

  if (baseEval && baseEval.fallback_manual) {
    return {
      phach_id: phachId,
      question_id: questionId,
      tier_used: "T3_MANUAL",
      route_state: "PRIORITY_MANUAL_GRADING",
      priority_rank: 2,
      prompt_injection: false,
      confidence: 0,
      ai_score: null,
      final_score: null,
      evaluation: { fallback_manual: true, fallback_reason: baseEval.fallback_reason || "AI_UNAVAILABLE", criteria_scores: [] }
    };
  }

  // Neu provider chua nhung san anchors vao prompt -> ap dung Anchor Calibration so hoc
  const cal = baseEval.anchors_embedded > 0
    ? { applied: true, anchor_count: baseEval.anchors_embedded, mode: "FEW_SHOT_IN_PROMPT" }
    : computeAnchorCalibration({ anchors, rubric, aiProvider: defaultRubricAiProvider });

  const adjustedRaw = (!baseEval.anchors_embedded && cal.applied)
    ? (baseEval.raw_score + Number(cal.mean_delta || 0))
    : baseEval.raw_score;
  const calibratedScore = Number(Math.max(0, Math.min(rubric.max_pts, roundToQuarter(adjustedRaw))).toFixed(2));

  let routeState = "STANDARD_HUMAN_REVIEW";
  let priorityRank = 2;
  let finalScore = null;
  if (gradingMode === "AUTO_FINALIZE" && baseEval.confidence >= 0.75) {
    routeState = "AUTO_FINALIZED";
    priorityRank = 4;
    finalScore = calibratedScore;
  } else if (baseEval.confidence < 0.85 || visualQuality.minBlur < 0.70 || visualQuality.maxCrossout > 0.30) {
    routeState = "PRIORITY_MANUAL_GRADING";
    priorityRank = 2;
  } else if (baseEval.confidence >= 0.90) {
    routeState = "ONE_TAP_APPROVE_READY";
    priorityRank = 3;
  }

  return {
    phach_id: phachId,
    question_id: questionId,
    tier_used: "T2_RUBRIC_AI",
    route_state: routeState,
    priority_rank: priorityRank,
    prompt_injection: false,
    confidence: baseEval.confidence,
    ai_score: calibratedScore,
    final_score: finalScore,
    evaluation: {
      uncalibrated_score: baseEval.raw_score,
      calibrated_score: calibratedScore,
      calibration: cal,
      visual_quality: visualQuality,
      criteria_scores: baseEval.criteria_scores || [],
      overall_comment: baseEval.overall_comment || ""
    }
  };
}
