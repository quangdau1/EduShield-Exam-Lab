async function sha256Short(str, len = 24) {
  const txt = String(str || "");
  try {
    if (globalThis.crypto && globalThis.crypto.subtle) {
      const buf = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt));
      return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("").slice(0, len);
    }
  } catch {}
  let h1 = 0xdeadbeef ^ txt.length, h2 = 0x41c6ce57 ^ txt.length;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return ((h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0")).slice(0, len);
}

export function makeLineageId() {
  const rnd = Math.random().toString(36).slice(2, 8);
  return "lin_" + Date.now().toString(36) + "_" + rnd;
}

export function normalizeForDedup(html) {
  let s = String(html || "").normalize("NFC");
  s = s.replace(/<img\b[^>]*>/gi, " [IMG] ");
  s = s.replace(/<br\s*\/?>/gi, " ");
  s = s.replace(/<[^>]+>/g, " ");
  s = s.replace(/\[\[\/?U\]\]/gi, "");
  s = s.replace(/^(?:câu|bài|question)\s*\d+\s*[:.)]\s*/i, "");
  s = s.replace(/\[\s*(?:NB|TH|VD|VDC|PT|ToH|ĐG|ST|TL|Tự\s*luận|TF|ĐS|TLN|MC)\s*\]/gi, " ");
  // Chuan hoa ky hieu LaTeX tuong duong de khong bao gia lech dap an do khac dau cach / \text / $
  s = s.replace(/\\(?:text|mathrm|textbf|textit|operatorname)\s*\{([^{}]*)\}/g, "$1");
  s = s.replace(/\\(?:left|right|quad|qquad|,|;|!|displaystyle|limits)\b/g, " ");
  s = s.replace(/\\cdot\b/g, "*").replace(/\\times\b/g, "*").replace(/[·×]/g, "*");
  s = s.replace(/\{([a-zA-Z0-9\u00C0-\u1EF9]+)\}/g, "$1");
  s = s.replace(/\$/g, "");
  s = s.replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">");
  s = s.replace(/\s*([=+\-*/^_(),.:;])\s*/g, "$1");
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

export function extractImgTokens(q) {
  const chunks = [
    q.stem_html || "",
    ...(Array.isArray(q.options) ? q.options : []),
    ...((Array.isArray(q.tf_statements) ? q.tf_statements : []).map(x => (x && x.html) || ""))
  ];
  const toks = [];
  const reAsset = /data-es-asset="([^"]+)"/gi;
  const reSrc = /src="(data:image\/[^"]{40,}|https?:\/\/[^"]+)"/gi;
  for (const c of chunks) {
    for (const m of String(c).matchAll(reAsset)) toks.push("A:" + m[1]);
    for (const m of String(c).matchAll(reSrc)) toks.push("S:" + m[1].slice(0, 80) + ":" + m[1].length);
  }
  return toks.sort();
}

function buildTokenSet(normText) {
  const cleaned = normText.replace(/[^a-z0-9\u00C0-\u1EF9]+/gi, " ").trim();
  const words = cleaned.split(/\s+/).filter(w => w.length >= 2);
  const set = new Set(words);
  for (let i = 0; i < words.length - 1; i++) set.add(words[i] + "_" + words[i + 1]);
  return set;
}

function jaccard(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let inter = 0;
  const small = setA.size <= setB.size ? setA : setB;
  const big = setA.size <= setB.size ? setB : setA;
  for (const w of small) if (big.has(w)) inter++;
  const uni = setA.size + setB.size - inter;
  return uni ? inter / uni : 0;
}

function extractNumbersKey(normText) {
  return (normText.match(/-?\d+(?:[.,]\d+)?/g) || []).join("|");
}

export async function computeQuestionFingerprints(q) {
  const type = String(q.type || "mc");
  const normStem = normalizeForDedup(q.stem_html || "");
  const imgToks = extractImgTokens(q);
  const imgHash = imgToks.length ? await sha256Short(imgToks.join("|"), 16) : "noimg";

  let optSig = "";
  let ansSig = "";
  if (type === "mc") {
    const opts = (q.options || []).map(normalizeForDedup);
    const ci = Number(q.correct_index);
    ansSig = (ci >= 0 && ci < opts.length) ? opts[ci] : "";
    optSig = opts.slice().sort().join(" || ");
  } else if (type === "tf") {
    const sts = (q.tf_statements || []).map((st, i) => ({
      t: normalizeForDedup((st && st.html) || ""),
      v: Boolean(q.tf_answers && q.tf_answers[i])
    }));
    sts.sort((a, b) => a.t.localeCompare(b.t));
    optSig = sts.map(x => x.t).join(" || ");
    ansSig = sts.map(x => x.t + "=" + (x.v ? "1" : "0")).join(" || ");
  } else if (type === "short") {
    const keys = (q.short_answers || [q.short_answer || ""]).map(normalizeForDedup).filter(Boolean).sort();
    optSig = "SHORT";
    ansSig = keys.join(" || ");
  } else {
    optSig = "ESSAY";
    ansSig = normalizeForDedup(q.essay_rubric || q.hdg || "");
  }

  const stemHash = await sha256Short(type + "::" + normStem + "::" + imgHash, 24);
  const contentHash = await sha256Short(type + "::" + normStem + "::" + optSig + "::" + imgHash, 24);
  const ansHash = await sha256Short(type + "::" + ansSig, 20);
  const templateWords = normStem.replace(/\b[a-z]\s*=/gi, "#=").replace(/-?\d+(?:[.,]\d+)?/g, "#").replace(/[^a-z#\u00C0-\u1EF9]+/gi, " ").trim();
  const variantSig = await sha256Short(type + "::" + templateWords.slice(0, 160), 12);

  return {
    stem_hash: stemHash,
    content_hash: contentHash,
    ans_hash: ansHash,
    img_hash: imgHash,
    variant_sig: variantSig,
    _normStem: normStem,
    _nums: extractNumbersKey(normStem + " " + optSig),
    _tokens: buildTokenSet(normStem + " " + optSig)
  };
}

export async function analyzeDuplicates(incomingQs, existingEntries) {
  const liveExisting = existingEntries.filter(([, q]) => q && !q.is_meta && q.status !== "archived");
  const byLineage = new Map();
  const byContent = new Map();
  const byStem = new Map();
  const existingPool = [];

  // Luon tinh tuoi dau van tay tu noi dung that (tranh lech gia do ans_hash cu luu trong DB)
  for (const [id, q] of liveExisting) {
    const fp = await computeQuestionFingerprints(q);
    const rec = { id, q, fp };
    existingPool.push(rec);
    if (q.lineage_id && !byLineage.has(q.lineage_id)) byLineage.set(q.lineage_id, rec);
    if (!byContent.has(fp.content_hash)) byContent.set(fp.content_hash, rec);
    if (!byStem.has(fp.stem_hash)) byStem.set(fp.stem_hash, rec);
  }

  const results = [];
  const seenInBatchContent = new Map();

  for (let i = 0; i < incomingQs.length; i++) {
    const q = incomingQs[i];
    const fp = await computeQuestionFingerprints(q);
    let status = "unique", match = null, score = 0, note = "", variantGroup = "";

    // Tang 1: Trung pha he lineage_id
    if (q.lineage_id && byLineage.has(q.lineage_id)) {
      match = byLineage.get(q.lineage_id);
      if (match.fp.ans_hash && fp.ans_hash && match.fp.ans_hash !== fp.ans_hash) {
        status = "ans_conflict";
        score = 1;
        note = "CẢNH BÁO: Cùng câu trong kho nhưng LỆCH ĐÁP ÁN / BIỂU ĐIỂM!";
      } else {
        status = "lineage_dup";
        score = 1;
        note = "Đã từng đẩy câu này lên kho đích (cùng phả hệ)";
      }
    }
    // Tang 2a: Trung noi dung + cung anh -> kiem tra lech dap an
    else if (byContent.has(fp.content_hash)) {
      match = byContent.get(fp.content_hash);
      if (match.fp.ans_hash && fp.ans_hash && match.fp.ans_hash !== fp.ans_hash) {
        status = "ans_conflict";
        score = 1;
        note = "CẢNH BÁO: Trùng đề bài nhưng LỆCH ĐÁP ÁN với câu đã có!";
      } else {
        status = "exact_dup";
        score = 1;
        note = "Trùng hoàn toàn (kể cả đã đảo thứ tự phương án)";
      }
    }
    // Tang 2b: Trung de bai (stem_hash) nhung khac dap an
    else if (byStem.has(fp.stem_hash)) {
      match = byStem.get(fp.stem_hash);
      if (match.fp.ans_hash && fp.ans_hash && match.fp.ans_hash !== fp.ans_hash) {
        status = "ans_conflict";
        score = 0.98;
        note = "CẢNH BÁO: Giống hệt đề bài nhưng LỆCH ĐÁP ÁN!";
      } else {
        status = "exact_dup";
        score = 0.96;
        note = "Trùng đề bài với câu đã có trong kho";
      }
    }
    // Trung ngay trong chinh tep dang nap
    else if (seenInBatchContent.has(fp.content_hash)) {
      status = "exact_dup";
      score = 1;
      note = "Trùng với Câu " + (seenInBatchContent.get(fp.content_hash) + 1) + " trong chính tệp đang nạp";
    }
    // Tang 3: So khop mo (cung loai cau, cung chu ky anh)
    else {
      const qType = q.type || "mc";
      let best = null, bestSim = 0;
      for (const rec of existingPool) {
        if ((rec.q.type || "mc") !== qType) continue;
        if (rec.fp.img_hash !== fp.img_hash) continue;
        const sim = jaccard(fp._tokens, rec.fp._tokens);
        if (sim > bestSim) { bestSim = sim; best = rec; }
      }
      if (best && bestSim >= 0.80) {
        match = best;
        score = bestSim;
        const sameNums = fp._nums === best.fp._nums;
        if (bestSim >= 0.92 && sameNums) {
          status = "near_dup";
          note = "Nghi trùng (" + Math.round(bestSim * 100) + "%, cùng số liệu)";
        } else {
          status = "variant";
          variantGroup = best.q.variant_group_id || ("vg_" + fp.variant_sig);
          note = "Cùng khuôn / Đổi số liệu (" + Math.round(bestSim * 100) + "%) — nên giữ cả 2 làm biến thể";
        }
      }
    }
    seenInBatchContent.set(fp.content_hash, i);
    results.push({ idx: i, q, fp, status, match, score, note, variantGroup });
  }
  return results;
}

export async function scanExistingDuplicates(entries) {
  const normalized = (Array.isArray(entries) ? entries : Object.entries(entries || {})).map((item, idx) => {
    if (Array.isArray(item)) return item;
    if (item && typeof item === "object") return [item.id || item.question_id || ("q_" + idx), item];
    return [null, null];
  });
  const live = normalized.filter(([id, q]) => id && id !== "__meta_taxonomy" && q && !q.is_meta && q.status !== "archived");
  const groups = new Map();
  for (const [id, q] of live) {
    const fp = await computeQuestionFingerprints(q);
    const key = fp.stem_hash;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ id, q, fp });
  }
  const clusters = [];
  for (const [key, items] of groups.entries()) {
    if (items.length < 2) continue;
    const ansSet = new Set(items.map(x => x.fp.ans_hash).filter(Boolean));
    const hasConflict = ansSet.size > 1;
    items.sort((a, b) => {
      const sc = x => (x.q.status === "approved" ? 40 : 0) + (x.q.hdg ? 30 : 0) + (String(x.q.stem_html || "").includes("$") ? 15 : 0) - (x.q.created_at ? 0 : 5);
      return sc(b) - sc(a);
    });
    clusters.push({ key, hasConflict, items });
  }
  return clusters;
}

// ===== v6.1: KHOA CHONG BOC 2 BIEN THE CUNG KHUON TRONG CUNG 1 MA DE =====
function buildTemplateTokenSet(normText) {
  const noVar = String(normText || "").replace(/\b[a-z]\s*=/gi, "=");
  const noNum = noVar.replace(/-?\d+(?:[.,]\d+)?/g, " ");
  const cleaned = noNum.replace(/[^a-z\u00C0-\u1EF9]+/gi, " ").trim();
  const words = cleaned.split(/\s+/).filter(w => w.length >= 2);
  const set = new Set(words);
  for (let i = 0; i < words.length - 1; i++) set.add(words[i] + "_" + words[i + 1]);
  return { set, wordCount: words.length };
}

function buildMathOpSignature(normText) {
  return (String(normText || "").match(/[=+\-*/^<>]|\\(?:frac|sqrt|le|ge|neq|perp|parallel|in|notin|triangle|angle)\b/g) || []).join("");
}

const GENERIC_STEM_PATTERNS = [
  /choose\s+the\s+(?:word|letter|best|correct|option|answer)/i,
  /mark\s+the\s+letter/i,
  /pronounced\s+differently/i,
  /stress\s+(?:pattern|position|syllable)/i,
  /(?:closest|opposite)\s+in\s+meaning/i,
  /complete\s+(?:each|the)\s+sentence/i,
  /find\s+the\s+(?:mistake|error)/i,
  /^(?:chọn|hãy\s+chọn)\s+(?:phát\s+biểu|đáp\s+án|phương\s+án|câu|khẳng\s+định|nhận\s+định)\s+(?:đúng|sai)/i,
  /^(?:phát\s+biểu|nhận\s+định|khẳng\s+định|câu|ý|đáp\s+án)\s+nào\s+(?:sau\s+đây|dưới\s+đây)/i,
  /^(?:trong\s+các\s+)?(?:phát\s+biểu|khẳng\s+định|nhận\s+định|câu)\s+(?:sau|dưới\s+đây)/i
];

export function isGenericStemText(normStem, type, wordCount, opSig) {
  const txt = String(normStem || "").trim();
  if (!txt) return true;
  if (GENERIC_STEM_PATTERNS.some(re => re.test(txt))) return true;
  if ((type === "mc" || type === "tf") && wordCount <= 7 && !opSig) return true;
  return false;
}

export function buildQuestionSimProfile(q) {
  const type = String((q && q.type) || "mc");
  const normStem = normalizeForDedup((q && q.stem_html) || "");
  let optSig = "";
  if (type === "mc") {
    optSig = ((q && q.options) || []).map(normalizeForDedup).sort().join(" || ");
  } else if (type === "tf") {
    optSig = ((q && q.tf_statements) || []).map(st => normalizeForDedup((st && st.html) || "")).sort().join(" || ");
  }
  const imgKey = extractImgTokens(q || {}).join("|") || "noimg";
  const tpl = buildTemplateTokenSet(normStem);
  const optTpl = buildTemplateTokenSet(optSig);
  const opSig = buildMathOpSignature(normStem);
  return {
    type,
    variant_group_id: String((q && q.variant_group_id) || "").trim(),
    lineage_id: String((q && q.lineage_id) || "").trim(),
    stem_hash: String((q && q.stem_hash) || "").trim(),
    content_hash: String((q && q.content_hash) || "").trim(),
    normStem,
    optSig,
    imgKey,
    rawTokens: buildTokenSet(normStem + (optSig ? (" " + optSig) : "")),
    stemTplTokens: tpl.set,
    stemWordCount: tpl.wordCount,
    optTplTokens: optTpl.set,
    optWordCount: optTpl.wordCount,
    opSig,
    isGenericStem: isGenericStemText(normStem, type, tpl.wordCount, opSig)
  };
}

export function areVariantSiblings(a, b) {
  if (!a || !b) return false;
  if (a.variant_group_id && b.variant_group_id && a.variant_group_id === b.variant_group_id) return true;
  if (a.lineage_id && b.lineage_id && a.lineage_id === b.lineage_id) return true;
  if (a.content_hash && b.content_hash && a.content_hash === b.content_hash) return true;

  if (a.type !== b.type) return false;
  if (a.imgKey !== b.imgKey) return false;

  const isChoice = a.type === "mc" || a.type === "tf";
  const bothGeneric = isChoice && (a.isGenericStem || b.isGenericStem);
  const optSim = (a.optTplTokens && b.optTplTokens) ? jaccard(a.optTplTokens, b.optTplTokens) : 0;

  // Chong bay gom nham de dan khung rong (Tieng Anh "Choose the word...", "Chon phat bieu dung...")
  if (bothGeneric) {
    if (a.optSig && b.optSig && a.optSig === b.optSig && a.normStem === b.normStem) return true;
    const minOptW = Math.min(a.optWordCount || 0, b.optWordCount || 0);
    if (a.normStem === b.normStem && minOptW >= 3 && optSim >= 0.68) return true;
    return false;
  }

  if (a.stem_hash && b.stem_hash && a.stem_hash === b.stem_hash) return true;
  if (a.normStem && b.normStem && a.normStem === b.normStem) return true;

  const minWords = Math.min(a.stemWordCount, b.stemWordCount);
  const minRawTokens = Math.min(a.rawTokens.size, b.rawTokens.size);
  const simRaw = jaccard(a.rawTokens, b.rawTokens);
  const simTpl = jaccard(a.stemTplTokens, b.stemTplTokens);

  if (minRawTokens >= 10 && simRaw >= 0.78) return true;
  if (minWords >= 6 && simTpl >= 0.80) return true;
  if (minWords >= 3 && simTpl >= 0.86 && a.opSig && a.opSig === b.opSig) return true;
  if (minWords >= 1 && simTpl >= 0.90 && a.opSig && a.opSig.length >= 2 && a.opSig === b.opSig) return true;
  return false;
}

export function clusterVariantGroups(questions) {
  const clusters = [];
  for (const q of (questions || [])) {
    const prof = buildQuestionSimProfile(q);
    let placed = false;
    for (const cl of clusters) {
      if (cl.members.some(m => areVariantSiblings(m.prof, prof))) {
        cl.members.push({ q, prof });
        placed = true;
        break;
      }
    }
    if (!placed) clusters.push({ members: [{ q, prof }] });
  }
  return clusters;
}

export function countDistinctVariantSlots(questions) {
  return clusterVariantGroups(questions).length;
}

export function pickDistinctVariantQuestions(cands, need, alreadyPickedProfiles = []) {
  const k = Math.max(0, Number(need || 0));
  if (!k || !Array.isArray(cands) || !cands.length) return { picked: [], profiles: [] };

  // Loai bo ngay moi ung vien cung khuon voi cac cau da rut o cac o truoc trong cung ma de
  const eligible = [];
  for (const q of cands) {
    const prof = buildQuestionSimProfile(q);
    if (alreadyPickedProfiles.some(p => areVariantSiblings(p, prof))) continue;
    eligible.push({ q, prof });
  }

  // Gom thanh cac cum khuon doc lap de moi khuon co xac suat duoc boc cong bang
  const clusters = [];
  for (const item of eligible) {
    let placed = false;
    for (const cl of clusters) {
      if (cl.some(m => areVariantSiblings(m.prof, item.prof))) {
        cl.push(item);
        placed = true;
        break;
      }
    }
    if (!placed) clusters.push([item]);
  }

  // Xao tron thu tu cac cum khuon (Fisher-Yates)
  for (let i = clusters.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [clusters[i], clusters[j]] = [clusters[j], clusters[i]];
  }

  const picked = [];
  const profiles = [];
  for (const cl of clusters) {
    if (picked.length >= k) break;
    // Chon ngau nhien 1 bien the dai dien trong cum khuon nay
    const chosen = cl[Math.floor(Math.random() * cl.length)];
    picked.push(chosen.q);
    profiles.push(chosen.prof);
  }
  return { picked, profiles };
}