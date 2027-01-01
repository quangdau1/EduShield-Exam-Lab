
const ABOVE_VD_TAGS = new Set(["VD", "VDC", "PT", "TOH", "DG", "ĐG", "ST"]);

export function normalizeBloomTag(raw, collapseAboveVd = false) {
  let b = String(raw || "NB").trim().toUpperCase();
  if (b === "ĐG") b = "DG";
  if (b === "TOH" || b === "TỔNG HỢP") b = "TOH";
  if (collapseAboveVd && ABOVE_VD_TAGS.has(b)) return "VD";
  return b || "NB";
}

export function stripLeadingQuestionPrefix(html) {
  return String(html || "").replace(/^(\s*<(?:p|div|span|b|strong)[^>]*>\s*)*(?:Câu|Bài)\s*\d+\s*[:.)-]\s*/i, "$1").trim();
}

export function normalizeStemForSimilarity(html) {
  return stripLeadingQuestionPrefix(html)
    .replace(/<[^>]+>/g, " ")
    .toLowerCase()
    .normalize("NFC")
    .replace(/\d+(?:[.,]\d+)?/g, " # ")
    .replace(/\b[xyzabcmnpqk]\b/g, " v ")
    .replace(/[^\p{L}#\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function calcStemSimilarity(htmlA, htmlB) {
  const a = normalizeStemForSimilarity(htmlA);
  const b = normalizeStemForSimilarity(htmlB);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const tokA = a.split(" ").filter(Boolean);
  const tokB = b.split(" ").filter(Boolean);
  const makeShingles = (toks) => {
    const s = new Set();
    if (toks.length <= 2) { toks.forEach(t => s.add(t)); return s; }
    for (let i = 0; i < toks.length - 1; i++) s.add(toks[i] + " " + toks[i + 1]);
    return s;
  };
  const sA = makeShingles(tokA);
  const sB = makeShingles(tokB);
  let inter = 0;
  for (const x of sA) if (sB.has(x)) inter++;
  const union = sA.size + sB.size - inter;
  return union > 0 ? inter / union : 0;
}

import {
  buildQuestionSimProfile,
  areVariantSiblings
} from "../../../portal/shared/qbank-dedup.js";

function mulberry32(a) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle(arr, rng) {
  const c = arr.slice();
  for (let i = c.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [c[i], c[j]] = [c[j], c[i]];
  }
  return c;
}

function makeSimProfileFromBundle(bundle) {
  const m = bundle.meta;
  const c = bundle.content || {};
  return buildQuestionSimProfile({
    id: m.id,
    type: m.q_type,
    stem_html: c.stem_html || "",
    options: Array.isArray(c.options_json) ? c.options_json.map(o => (typeof o === "string" ? o : (o && o.html) || "")) : [],
    tf_statements: Array.isArray(c.options_json) ? c.options_json : [],
    variant_group_id: m.variant_group_id || "",
    stem_hash: m.stem_hash || ""
  });
}

function sanitizeStudentOptions(qType, opts) {
  if (!Array.isArray(opts)) return opts || [];
  if (String(qType || "").toLowerCase() === "tf") {
    return opts.map((st, idx) => {
      if (st && typeof st === "object") {
        const { is_true, ans, answer, correct, ...safe } = st;
        return { key: safe.key || String.fromCharCode(97 + idx), ...safe };
      }
      return st;
    });
  }
  return opts;
}

function cellMatches(bundle, cell) {
  const m = bundle.meta;
  if (cell.grade && Number(m.grade) !== Number(cell.grade)) return false;
  if (cell.subject_code && m.subject_code !== String(cell.subject_code).toUpperCase()) return false;
  if (cell.q_type && m.q_type !== String(cell.q_type).toLowerCase()) return false;
    if (cell.bloom && normalizeBloomTag(bundle.meta && bundle.meta.taxonomy_tags && bundle.meta.taxonomy_tags.bloom, Boolean(cell.collapse_above_vd)) !== normalizeBloomTag(cell.bloom, Boolean(cell.collapse_above_vd))) return false;
  if (cell.lesson && !(m.folder_path || []).includes(cell.lesson)) return false;
  if (cell.stimulus_only && !m.stimulus_id) return false;
    if (cell.knowledge_unit && cell.knowledge_unit !== "__ALL__") {
    const fp = Array.isArray(bundle.meta && bundle.meta.folder_path) ? bundle.meta.folder_path.map(x => String(x || "").trim()).filter(Boolean) : [];
    const targetKu = String(cell.knowledge_unit).trim().toLowerCase();
    const joined = fp.join(" / ").toLowerCase();
    const hit = joined === targetKu || joined.startsWith(targetKu + " /") || fp.some(seg => seg.toLowerCase() === targetKu);
    if (!hit) return false;
  }
  return true;
}

function countDistinctSlots(bundles) {
  const reps = [];
  for (const b of bundles) {
    const p = b._profile;
    if (!reps.some(r => areVariantSiblings(r, p))) reps.push(p);
  }
  return reps.length;
}

function buildAtomicUnits(candidates, allBundles) {
  const units = [];
  const seenStim = new Set();
  for (const b of candidates) {
    const sid = b.meta.stimulus_id;
    if (!sid) {
      units.push({ stimulus_id: null, items: [b] });
    } else if (!seenStim.has(sid)) {
      seenStim.add(sid);
      const group = allBundles
        .filter(x => x.meta.stimulus_id === sid)
        .sort((a, b2) => Number(a.meta.stimulus_order || 0) - Number(b2.meta.stimulus_order || 0));
      units.push({ stimulus_id: sid, items: group });
    }
  }
  return units;
}

function pickOneShift({ allBundles, cells, allowDupSet, priorShiftUsedIds, targetDurationSec, rng }) {
  const trials = 30;
  let best = null;

  for (let t = 0; t < trials; t++) {
    const picked = [];
    const pickedProfiles = [];
    const usedIds = new Set();
    const usedExclusions = new Set();
    let failedCell = null;

    for (const cell of cells) {
      const need = Number(cell.count || 0);
      if (need <= 0) continue;
      const cellKey = cell.key || `${cell.lesson || "*"}~${cell.q_type || "*"}~${cell.bloom || "*"}`;
      const unlocked = allowDupSet.has(cellKey);
      const candidates = allBundles.filter(b => cellMatches(b, cell) && !usedIds.has(b.meta.id));
      const units = buildAtomicUnits(candidates, allBundles);

      const freshUnits = seededShuffle(units.filter(u => u.items.every(x => !priorShiftUsedIds.has(x.meta.id))), rng);
      const reusedUnits = seededShuffle(units.filter(u => u.items.some(x => priorShiftUsedIds.has(x.meta.id))), rng);
      const orderedUnits = [...freshUnits, ...reusedUnits];

      const chosen = [];
      for (const u of orderedUnits) {
        if (chosen.length >= need) break;
        if (chosen.length + u.items.length > need) continue; // Khong bao gio xe le cum ngu lieu chum
        if (u.items.some(b => usedIds.has(b.meta.id))) continue;
        if (u.items.some(b => b.meta.exclusion_group_id && usedExclusions.has(b.meta.exclusion_group_id))) continue;
        if (!unlocked && u.items.some(b => pickedProfiles.some(p => areVariantSiblings(p, b._profile)))) continue;

        for (const b of u.items) {
          chosen.push(b);
          usedIds.add(b.meta.id);
          pickedProfiles.push(b._profile);
          if (b.meta.exclusion_group_id) usedExclusions.add(b.meta.exclusion_group_id);
        }
      }

      if (chosen.length < need) {
        failedCell = {
          cellKey,
          need,
          picked: chosen.length,
          distinctSlots: countDistinctSlots(candidates),
          rawCount: candidates.length
        };
        break;
      }
      picked.push(...chosen);
    }

    if (failedCell) {
      if (!best) best = { ok: false, failedCell };
      continue;
    }

    const reusePenalty = picked.filter(b => priorShiftUsedIds.has(b.meta.id)).length * 25;
    const totalSec = picked.reduce((s, b) => s + Number(b.meta.estimated_sec || 90), 0);
    const durPenalty = Math.abs(totalSec - targetDurationSec) / 60;
    const pVals = picked.map(b => b.meta.empirical_p).filter(v => v != null).map(Number);
    const avgP = pVals.length ? pVals.reduce((a, b) => a + b, 0) / pVals.length : 0.65;
    const score = reusePenalty + durPenalty + Math.abs(avgP - 0.65) * 10;

    if (!best || !best.ok || score < best.score) {
      best = { ok: true, picked, totalSec, avgP, score };
    }
  }
  return best;
}

// Dao de giu nguyen khoi cum ngu lieu chum (stimulus_id) lien mach theo dung thu tu cau con
function shufflePreservingStimulusBlocks(picked, rng) {
  const blocks = [];
  const stimMap = new Map();
  for (const b of picked) {
    const sid = b.meta.stimulus_id;
    if (!sid) {
      blocks.push([b]);
    } else if (!stimMap.has(sid)) {
      const grp = [b];
      stimMap.set(sid, grp);
      blocks.push(grp);
    } else {
      stimMap.get(sid).push(b);
    }
  }
  for (const grp of stimMap.values()) {
    grp.sort((a, b) => Number(a.meta.stimulus_order || 0) - Number(b.meta.stimulus_order || 0));
  }
  return seededShuffle(blocks, rng).flat();
}

export function assembleMultiShiftVaults({
  bundles,
  cells,
  shiftCount = 1,
  codesPerShift = 2,
  includeReserve = true,
  allowDupCells = [],
  targetDurationSec = 2700,
  seed = Date.now()
}) {
  const enriched = bundles.map(b => ({ ...b, _profile: makeSimProfileFromBundle(b) }));
  const allowDupSet = new Set(allowDupCells || []);
  const rng = mulberry32(Number(seed) >>> 0);

  let minDepth = Infinity;
  for (const cell of cells) {
    const need = Number(cell.count || 0);
    if (need <= 0) continue;
    const matched = enriched.filter(b => cellMatches(b, cell));
    const slots = countDistinctSlots(matched);
    minDepth = Math.min(minDepth, slots / need);
  }
  const poolDepthRatio = Number.isFinite(minDepth) ? Number(minDepth.toFixed(2)) : 0;

  const totalPacks = Number(shiftCount) + (includeReserve ? 1 : 0);
  const priorShiftUsedIds = new Set();
  const packs = [];

  for (let s = 1; s <= totalPacks; s++) {
    const isReserve = includeReserve && s === totalPacks;
    const res = pickOneShift({
      allBundles: enriched,
      cells,
      allowDupSet,
      priorShiftUsedIds,
      targetDurationSec,
      rng
    });
    if (!res || !res.ok) {
      return {
        ok: false,
        error: "INSUFFICIENT_DISTINCT_SLOTS",
        detail: res ? res.failedCell : null,
        pool_depth_ratio: poolDepthRatio
      };
    }

    for (const b of res.picked) priorShiftUsedIds.add(b.meta.id);

    const codes = [];
    for (let c = 1; c <= Math.max(1, Math.min(60, Number(codesPerShift || 2))); c++) {
      const pad2 = String(c).padStart(2, "0");
      const codeName = isReserve ? `R${pad2}` : `${s}${pad2}`;
      const orderedBundles = shufflePreservingStimulusBlocks(res.picked, rng);
      const shuffledQs = orderedBundles.map((b, idx) => {
        const q = {
          order: idx + 1,
          question_id: b.meta.id,
          rev: b.meta.verified_rev,
          q_type: b.meta.q_type,
          subject_code: b.meta.subject_code,
          folder_path: b.meta.folder_path,
          taxonomy_tags: b.meta.taxonomy_tags,
          stimulus_id: b.meta.stimulus_id || null,
          stimulus_order: Number(b.meta.stimulus_order || 0),
          variant_group_id: b.meta.variant_group_id || null,
          stem_html: b.content.stem_html,
          options_json: sanitizeStudentOptions(b.meta.q_type, b.content.options_json)
        };
        let option_perm = null;
        if (q.q_type === "mc" && Array.isArray(q.options_json) && q.options_json.length > 1) {
          const idxs = q.options_json.map((_, i) => i);
          option_perm = seededShuffle(idxs, rng);
          q.options_json = option_perm.map(origIdx => q.options_json[origIdx]);
        }
        return { cleanQuestion: q, option_perm };
      });

      codes.push({
        exam_code: codeName,
        question_ids: shuffledQs.map(x => x.cleanQuestion.question_id),
        option_perms: Object.fromEntries(shuffledQs.filter(x => x.option_perm).map(x => [x.cleanQuestion.question_id, x.option_perm])),
        clean_questions: shuffledQs.map(x => x.cleanQuestion)
      });
    }

    packs.push({
      shift_no: isReserve ? 0 : s,
      is_reserve: isReserve,
      total_estimated_sec: res.totalSec,
      avg_empirical_p: Number(res.avgP.toFixed(3)),
      question_ids: res.picked.map(b => b.meta.id),
      codes
    });
  }

  return {
    ok: true,
    pool_depth_ratio: poolDepthRatio,
    pool_depth_warning: poolDepthRatio < 1.5,
    shifts: packs.filter(p => !p.is_reserve),
    reserve: packs.find(p => p.is_reserve) || null
  };
}

export function assembleDirectWordPacks({
  bundles = [],
  codesPerShift = 2,
  shuffleQuestions = true,
  shuffleOptions = true,
  seed = Date.now()
}) {
  if (!Array.isArray(bundles) || !bundles.length) {
    return { ok: false, error: "EMPTY_DIRECT_WORD_BUNDLES" };
  }
  const rng = mulberry32(Number(seed) >>> 0);
  const totalSec = bundles.reduce((s, b) => s + Number(b.meta?.estimated_sec || 90), 0);
  const codes = [];
  const codeCount = Math.max(1, Math.min(60, Number(codesPerShift || 2)));
  for (let c = 1; c <= codeCount; c++) {
    const codeName = `1${String(c).padStart(2, "0")}`;
    const orderedBundles = shuffleQuestions ? shufflePreservingStimulusBlocks(bundles, rng) : bundles.slice();
    const shuffledQs = orderedBundles.map((b, idx) => {
      const q = {
        order: idx + 1,
        question_id: b.meta.id,
        rev: b.meta.verified_rev,
        q_type: b.meta.q_type,
        subject_code: b.meta.subject_code,
        folder_path: b.meta.folder_path,
        taxonomy_tags: b.meta.taxonomy_tags,
        stimulus_id: b.meta.stimulus_id || null,
        stimulus_order: Number(b.meta.stimulus_order || 0),
        variant_group_id: b.meta.variant_group_id || null,
        stem_html: b.content.stem_html,
        options_json: sanitizeStudentOptions(b.meta.q_type, b.content.options_json)
      };
      let option_perm = null;
      if (shuffleOptions && q.q_type === "mc" && Array.isArray(q.options_json) && q.options_json.length > 1) {
        const idxs = q.options_json.map((_, i) => i);
        option_perm = seededShuffle(idxs, rng);
        q.options_json = option_perm.map(origIdx => q.options_json[origIdx]);
      }
      return { cleanQuestion: q, option_perm };
    });
    codes.push({
      exam_code: codeName,
      question_ids: shuffledQs.map(x => x.cleanQuestion.question_id),
      option_perms: Object.fromEntries(shuffledQs.filter(x => x.option_perm).map(x => [x.cleanQuestion.question_id, x.option_perm])),
      clean_questions: shuffledQs.map(x => x.cleanQuestion)
    });
  }
  return {
    ok: true,
    pool_depth_ratio: 1,
    pool_depth_warning: false,
    shifts: [{
      shift_no: 1,
      is_reserve: false,
      total_estimated_sec: totalSec,
      avg_empirical_p: 0.65,
      question_ids: bundles.map(b => b.meta.id),
      codes
    }],
    reserve: null
  };
}

export function assembleDirectWordMatrixMix({
  fileGroups = [],
  matrixCells = [],
  shiftCount = 1,
  codesPerShift = 2,
  includeReserve = false,
  collapseAboveVd = false,
  linkSameOrderAcrossFiles = false,
  shuffleQuestions = true,
  shuffleOptions = true,
  seed = Date.now()
}) {
  const allEntries = [];
  for (const fg of fileGroups) {
    const fIdx = Number(fg.file_index || 0);
    for (const b of (fg.bundles || [])) {
      const qType = String((b.meta && b.meta.q_type) || "mc").toLowerCase();
      const rawBloom = (b.meta && b.meta.taxonomy_tags && b.meta.taxonomy_tags.bloom) || "NB";
      const origQNo = Number((b.meta && b.meta.taxonomy_tags && b.meta.taxonomy_tags.orig_q_no) || 0);
      const rawOpts = Array.isArray(b.content && b.content.options_json) ? b.content.options_json : [];
      const simProfile = buildQuestionSimProfile({
        id: b.meta.id,
        type: qType,
        stem_html: stripLeadingQuestionPrefix((b.content && b.content.stem_html) || ""),
        options: qType === "mc" ? rawOpts.map(o => (typeof o === "string" ? o : (o && (o.html || o.text)) || "")) : [],
        tf_statements: qType === "tf" ? rawOpts.map(st => ({ html: (st && (st.html || st.text)) || (typeof st === "string" ? st : "") })) : [],
        variant_group_id: (b.meta && b.meta.variant_group_id) || "",
        stem_hash: (b.meta && b.meta.stem_hash) || ""
      });
      allEntries.push({
        file_index: fIdx,
        file_name: fg.file_name || ("De_" + (fIdx + 1)),
        q_type: qType,
        bloom_raw: normalizeBloomTag(rawBloom, false),
        bloom_eff: normalizeBloomTag(rawBloom, collapseAboveVd),
        orig_q_no: origQNo,
        simProfile,
        bundle: b
      });
    }
  }
  if (!allEntries.length) return { ok: false, error: "EMPTY_WORD_QUESTIONS", message: "Chưa có câu hỏi hợp lệ nào trong các tệp Word." };

  // Xay dung do thi xung dot dung truc tiep loi qbank-dedup.js (Single Source of Truth voi tab Ngan hang)
  const conflictMap = new Map();
  const addConflict = (id1, id2) => {
    if (id1 === id2) return;
    if (!conflictMap.has(id1)) conflictMap.set(id1, new Set());
    if (!conflictMap.has(id2)) conflictMap.set(id2, new Set());
    conflictMap.get(id1).add(id2);
    conflictMap.get(id2).add(id1);
  };
  let similarPairsCount = 0;
  for (let i = 0; i < allEntries.length; i++) {
    for (let j = i + 1; j < allEntries.length; j++) {
      const e1 = allEntries[i];
      const e2 = allEntries[j];
      const id1 = e1.bundle.meta.id;
      const id2 = e2.bundle.meta.id;
      const sameOrd = Boolean(linkSameOrderAcrossFiles && e1.file_index !== e2.file_index && e1.q_type === e2.q_type && e1.orig_q_no > 0 && e1.orig_q_no === e2.orig_q_no);
      const isSim = sameOrd || areVariantSiblings(e1.simProfile, e2.simProfile);
      if (isSim) {
        addConflict(id1, id2);
        similarPairsCount++;
      }
    }
  }

  const activeCells = (matrixCells || []).filter(c => Number(c.count || 0) > 0);
  if (!activeCells.length) return { ok: false, error: "EMPTY_WORD_MATRIX_CELLS", message: "Vui lòng nhập số câu cần rút trong Bảng Ma trận đề gốc Word." };

  const rng = mulberry32(Number(seed) >>> 0);
  const totalPacks = Math.max(1, Number(shiftCount || 1)) + (includeReserve ? 1 : 0);
  const shifts = [];
  const qTypeLabels = { mc: "Nhiều lựa chọn", tf: "Đúng – Sai", short: "Điền đáp án", essay: "Tự luận" };

  function pickOneCodeQuestions(localRng) {
    let lastFailed = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      const chosen = [];
      const chosenIds = new Set();
      const blockedIds = new Set();
      let failedCell = null;

      for (const cell of activeCells) {
        const need = Number(cell.count || 0);
        const targetFile = cell.file_index !== undefined && cell.file_index !== null && cell.file_index !== "__ALL__" ? Number(cell.file_index) : null;
        const targetType = String(cell.q_type || "mc").toLowerCase();
        const targetBloom = normalizeBloomTag(cell.bloom || "NB", Boolean(collapseAboveVd || cell.collapse_above_vd));

        const pool = allEntries.filter(e => {
          if (targetFile !== null && e.file_index !== targetFile) return false;
          if (e.q_type !== targetType) return false;
          const eBloom = normalizeBloomTag(e.bloom_raw, Boolean(collapseAboveVd || cell.collapse_above_vd));
          if (eBloom !== targetBloom) return false;
          const qid = e.bundle.meta.id;
          if (chosenIds.has(qid) || blockedIds.has(qid)) return false;
          return true;
        });

        const shuffledPool = seededShuffle(pool, localRng);
        let pickedForCell = 0;
        for (const cand of shuffledPool) {
          if (pickedForCell >= need) break;
          const qid = cand.bundle.meta.id;
          if (chosenIds.has(qid) || blockedIds.has(qid)) continue;
          chosen.push(cand.bundle);
          chosenIds.add(qid);
          const conf = conflictMap.get(qid);
          if (conf) for (const cid of conf) blockedIds.add(cid);
          pickedForCell++;
        }
        if (pickedForCell < need) {
          const fgName = targetFile !== null && fileGroups[targetFile] ? fileGroups[targetFile].file_name : "Tất cả đề gốc";
          failedCell = { ...cell, file_name: fgName, needed: need, available_non_similar: pickedForCell };
          break;
        }
      }
      if (!failedCell) return { ok: true, picked: chosen };
      lastFailed = failedCell;
    }
    const qtLbl = (lastFailed && qTypeLabels[String(lastFailed.q_type || "mc").toLowerCase()]) || (lastFailed && lastFailed.q_type) || "";
    const msg = lastFailed
      ? `Không đủ câu độc lập (không trùng/biến thể) tại [${lastFailed.file_name} • ${qtLbl} • ${lastFailed.bloom}]: cần ${lastFailed.needed} câu nhưng chỉ còn ${lastFailed.available_non_similar} câu khả dụng sau khi loại trừ ${similarPairsCount} cặp trùng.`
      : "Không đủ câu hỏi độc lập sau khi loại trừ các câu trùng/biến thể giữa các đề gốc.";
    return { ok: false, error: "INSUFFICIENT_NON_SIMILAR_WORD_QUESTIONS", message: msg, failed_cell: lastFailed, similar_pairs_detected: similarPairsCount };
  }

  for (let s = 1; s <= totalPacks; s++) {
    const isReserve = Boolean(includeReserve && s === totalPacks);
    const codes = [];
    const shiftQIds = new Set();
    let totalSec = 0;

    for (let c = 1; c <= Math.max(1, Math.min(60, Number(codesPerShift || 2))); c++) {
      const pad2 = String(c).padStart(2, "0");
      const codeName = isReserve ? `R${pad2}` : `${s}${pad2}`;
      const pickRes = pickOneCodeQuestions(rng);
      if (!pickRes.ok) return pickRes;

      const ordered = shuffleQuestions ? shufflePreservingStimulusBlocks(pickRes.picked, rng) : pickRes.picked;
      const questions = ordered.map((b, idx) => {
        shiftQIds.add(b.meta.id);
        totalSec += Number(b.meta.estimated_sec || 90);
        const q = {
          order: idx + 1,
          question_id: b.meta.id,
          rev: b.meta.verified_rev || 1,
          q_type: b.meta.q_type,
          subject_code: b.meta.subject_code,
          folder_path: b.meta.folder_path,
          taxonomy_tags: b.meta.taxonomy_tags,
          stimulus_id: b.meta.stimulus_id || null,
          stimulus_order: Number(b.meta.stimulus_order || 0),
          variant_group_id: b.meta.variant_group_id || null,
          stem_html: stripLeadingQuestionPrefix(b.content.stem_html),
          options_json: sanitizeStudentOptions(b.meta.q_type, b.content.options_json)
        };
        let option_perm = null;
        if (shuffleOptions && q.q_type === "mc" && Array.isArray(q.options_json) && q.options_json.length > 1) {
          const idxs = q.options_json.map((_, i) => i);
          option_perm = seededShuffle(idxs, rng);
          q.options_json = option_perm.map(origIdx => q.options_json[origIdx]);
        }
        return { ...q, option_perm };
      });
      codes.push({ exam_code: codeName, questions });
    }
    shifts.push({
      shift_no: isReserve ? 0 : s,
      is_reserve: isReserve,
      codes,
      question_ids: Array.from(shiftQIds),
      total_estimated_sec: Math.round(totalSec / Math.max(1, codes.length)),
      avg_empirical_p: 0.65
    });
  }

  return { ok: true, shifts, similar_pairs_detected: similarPairsCount, dedup_engine: "qbank-dedup.js" };
}
