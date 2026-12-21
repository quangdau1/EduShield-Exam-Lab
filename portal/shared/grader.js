/**
 * EduShield Assessment Suite - Loi cham diem 2 tang (Tam thoi -> Chinh thuc) v4.3
 * - Cham tu mobile_vault/answer_keys (Zero-Answer-Leak)
 * - Tuong thich 100% ca dap an App Android (JSON string, TF object {a..d}, type "fill")
 *   lan dap an Portal v4 (TF array, type "short")
 * - Dung/Sai chuan GDPT 2018: 1 y=10%, 2 y=25%, 3 y=50%, 4 y=100%
 */

export function normalizeShortToken(s) {
  return String(s ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/,/g, ".");
}

export function checkShortAnswer(input, keyStr) {
  const normIn = normalizeShortToken(input);
  if (!normIn) return false;
  const accepted = String(keyStr ?? "").split("|").map(normalizeShortToken).filter(Boolean);
  if (accepted.includes(normIn)) return true;
  const numIn = Number(normIn);
  if (!Number.isNaN(numIn)) {
    return accepted.some(k => {
      const nk = Number(k);
      return !Number.isNaN(nk) && Math.abs(nk - numIn) < 1e-9;
    });
  }
  return false;
}

export async function sha256Hex(text) {
  const buf = new TextEncoder().encode(String(text));
  const hash = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, "0")).join("");
}

function tfScoreRatio(correctCount, totalStatements) {
  if (totalStatements === 4) {
    if (correctCount <= 0) return 0;
    if (correctCount === 1) return 0.1;
    if (correctCount === 2) return 0.25;
    if (correctCount === 3) return 0.5;
    return 1.0;
  }
  if (totalStatements <= 0) return 0;
  return Math.max(0, Math.min(1, correctCount / totalStatements));
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function gradeSubmission(paperQuestions, answerKeysMap, rawAnswersInput) {
  const qs = Array.isArray(paperQuestions) ? paperQuestions : [];
  const keys = answerKeysMap || {};
  let ansObj = rawAnswersInput || {};
  if (typeof ansObj === "string") {
    try { ansObj = JSON.parse(ansObj); } catch { ansObj = {}; }
  }
  if (!ansObj || typeof ansObj !== "object") ansObj = {};

  let totalScore = 0;
  let maxScore = 0;
  let correctFullCount = 0;
  const trackScores = {};
  const itemResults = {};

  qs.forEach((q, idx) => {
    const qKey = q.qKey || q.id || `Q${idx + 1}`;
    const k = keys[qKey] || keys[q.id] || {};
    const qType = (q.type === "fill" || k.type === "fill") ? "short" : (q.type || k.type || "mc");
    const pts = Number(k.points ?? q.points ?? (qs.length ? 10 / qs.length : 0));
    const trackKey = q.sub_subject || k.sub_subject || "core";
    const trackName = q.sub_subject_name || trackKey;

    if (!trackScores[trackKey]) {
      trackScores[trackKey] = { name: trackName, score: 0, max: 0 };
    }
    maxScore += pts;
    trackScores[trackKey].max += pts;

    const studentVal = Array.isArray(ansObj)
      ? ansObj[idx]
      : (ansObj[qKey] ?? ansObj[q.id] ?? ansObj[String(idx)] ?? ansObj[`q${idx + 1}`]);
    let ratio = 0;

    if (qType === "mc") {
      let idxPicked = -1;
      if (typeof studentVal === "number") idxPicked = studentVal;
      else if (typeof studentVal === "string") {
        const s = studentVal.trim().toUpperCase();
        if (/^\d+$/.test(s)) idxPicked = parseInt(s, 10);
        else if (/^[A-F]$/.test(s)) idxPicked = s.charCodeAt(0) - 65;
      }
      if (idxPicked >= 0 && idxPicked === Number(k.correct_index)) ratio = 1;
    } else if (qType === "tf") {
      const expected = Array.isArray(k.tf_answers) ? k.tf_answers : [];
      const stList = q.tf_statements || q.sub_items || [];
      let matchCnt = 0;
      for (let i = 0; i < expected.length; i++) {
        const stKey = (stList[i] && stList[i].key) ? String(stList[i].key).toLowerCase() : String.fromCharCode(97 + i);
        let picked = undefined;
        if (Array.isArray(studentVal)) picked = studentVal[i];
        else if (studentVal && typeof studentVal === "object") {
          picked = studentVal[stKey] ?? studentVal[stKey.toUpperCase()] ?? studentVal[String(i)];
        }
        if (typeof picked === "boolean" && picked === Boolean(expected[i])) {
          matchCnt++;
        }
      }
      ratio = tfScoreRatio(matchCnt, expected.length);
    } else if (qType === "short") {
      if (checkShortAnswer(studentVal, k.short_answer)) ratio = 1;
    }

    const earned = pts * ratio;
    totalScore += earned;
    trackScores[trackKey].score += earned;
    if (ratio >= 0.999) correctFullCount++;

    itemResults[qKey] = {
      type: qType,
      level: q.level || "TH",
      sub_subject: trackKey,
      topic: q.topic || "",
      earned: round2(earned),
      max: round2(pts),
      ratio: round2(ratio)
    };
  });

  const score10 = maxScore > 0 ? round2((totalScore / maxScore) * 10) : 0;
  const cleanTrack = {};
  Object.entries(trackScores).forEach(([tk, tv]) => {
    cleanTrack[tk] = {
      name: tv.name,
      score: round2(tv.score),
      max: round2(tv.max)
    };
  });

  return {
    total_score: round2(totalScore),
    max_score: round2(maxScore),
    score_10: score10,
    correct_full: correctFullCount,
    total_questions: qs.length,
    track_scores: cleanTrack,
    item_results: itemResults
  };
}

export function formatTrackBreakdown(trackScores) {
  const entries = Object.values(trackScores || {});
  if (entries.length <= 1) return "";
  return entries.map(t => `${t.name}: ${Number(t.score).toFixed(2).replace(/\.00$/, "")}/${Number(t.max).toFixed(2).replace(/\.00$/, "")}`).join(" • ");
}

function decodeBase64Utf8(b64) {
  const std = String(b64 || "").replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(std);
  try {
    return decodeURIComponent(escape(bin));
  } catch {
    return bin;
  }
}

export function parseOfflineQr(qrText) {
  const raw = String(qrText ?? "").trim();
  const parts = raw.split("|");
  if (parts[0] === "ESLAB" && parts.length >= 6) {
    const numMatch = String(parts[3] || "").match(/(\d+(?:[.,]\d+)?)/);
    const scoreNum = numMatch ? Number(numMatch[1].replace(",", ".")) : null;
    return {
      version: 1,
      sessionId: parts[1].trim(),
      sbd: parts[2].trim(),
      scoreText: parts[3].trim(),
      scoreNum,
      violations: parseInt(String(parts[4] || "V0").replace(/^V/i, ""), 10) || 0,
      riskScore: parseInt(String(parts[5] || "R0").replace(/^R/i, ""), 10) || 0,
      ts: parseInt(parts[6] || "0", 10) || Date.now(),
      rawAnswers: null
    };
  }
  if (parts[0] === "ESLAB2" && parts.length >= 7) {
    let parsedAns = null;
    try { parsedAns = JSON.parse(decodeBase64Utf8(parts[6])); } catch {}
    return {
      version: 2,
      sessionId: parts[1].trim(),
      sbd: parts[2].trim(),
      scoreText: "Chờ chấm từ Két sắt (QR v2)",
      scoreNum: null,
      violations: parseInt(String(parts[3] || "V0").replace(/^V/i, ""), 10) || 0,
      riskScore: parseInt(String(parts[4] || "R0").replace(/^R/i, ""), 10) || 0,
      ts: parseInt(parts[5] || "0", 10) || Date.now(),
      rawAnswers: parsedAns
    };
  }
  return null;
}