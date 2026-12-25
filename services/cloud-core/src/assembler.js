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

function cellMatches(bundle, cell) {
  const m = bundle.meta;
  if (cell.grade && Number(m.grade) !== Number(cell.grade)) return false;
  if (cell.subject_code && m.subject_code !== String(cell.subject_code).toUpperCase()) return false;
  if (cell.q_type && m.q_type !== String(cell.q_type).toLowerCase()) return false;
  if (cell.bloom && String((m.taxonomy_tags && m.taxonomy_tags.bloom) || "").toUpperCase() !== String(cell.bloom).toUpperCase()) return false;
  if (cell.lesson && !(m.folder_path || []).includes(cell.lesson)) return false;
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

      // Uu tien cau chua dung o cac ca truoc de xoay vong bien the giua cac ca thi
      const fresh = seededShuffle(candidates.filter(b => !priorShiftUsedIds.has(b.meta.id)), rng);
      const reused = seededShuffle(candidates.filter(b => priorShiftUsedIds.has(b.meta.id)), rng);
      const ordered = [...fresh, ...reused];

      const chosen = [];
      for (const b of ordered) {
        if (chosen.length >= need) break;
        if (b.meta.exclusion_group_id && usedExclusions.has(b.meta.exclusion_group_id)) continue;
        if (!unlocked && pickedProfiles.some(p => areVariantSiblings(p, b._profile))) continue;
        chosen.push(b);
        usedIds.add(b.meta.id);
        pickedProfiles.push(b._profile);
        if (b.meta.exclusion_group_id) usedExclusions.add(b.meta.exclusion_group_id);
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

    // Cham diem da muc tieu: do moi so voi ca truoc + sat thoi luong + can bang do kho p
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

  // Tinh Pool Depth Index (do day kho an toan)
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

    // Sinh nhieu ma de (101, 102... / R01...) bang cach tron thu tu cau & phuong an
    const codes = [];
    for (let c = 1; c <= Math.max(1, Number(codesPerShift)); c++) {
      const codeName = isReserve ? `R0${c}` : `${s}0${c}`;
      const shuffledQs = seededShuffle(res.picked, rng).map((b, idx) => {
        const q = {
          order: idx + 1,
          question_id: b.meta.id,
          rev: b.meta.verified_rev,
          q_type: b.meta.q_type,
          subject_code: b.meta.subject_code,
          folder_path: b.meta.folder_path,
          taxonomy_tags: b.meta.taxonomy_tags,
          variant_group_id: b.meta.variant_group_id || null,
          stem_html: b.content.stem_html,
          options_json: b.content.options_json
        };
        // Xao phuong an cho MC nhung luu ban do option_perm de cham dung tren may chu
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
        // clean_questions TUYET DOI 0 BYTE dap an / HDG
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