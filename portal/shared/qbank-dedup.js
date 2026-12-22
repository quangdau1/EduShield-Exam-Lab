async function sha256Short(str, len = 24) {
  const txt = String(str || "");
  try {
    if (window.crypto && window.crypto.subtle) {
      const buf = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt));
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
  // Chuan hoa nhe LaTeX nhung giu nguyen so lieu va phep toan
  s = s.replace(/\\(?:left|right|quad|qquad|,|;|!|displaystyle)\b/g, " ");
  s = s.replace(/\{([a-zA-Z0-9])\}/g, "$1");
  s = s.replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">");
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
    ansSig = normalizeForDedup(q.essay_rubric || q.hdg || "").slice(0, 120);
  }

  const stemHash = await sha256Short(type + "::" + normStem + "::" + imgHash, 24);
  const contentHash = await sha256Short(type + "::" + normStem + "::" + optSig + "::" + imgHash, 24);
  const ansHash = await sha256Short(type + "::" + ansSig, 20);
  const templateWords = normStem.replace(/-?\d+(?:[.,]\d+)?/g, "#").replace(/[^a-z#\u00C0-\u1EF9]+/gi, " ").trim();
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

  for (const [id, q] of liveExisting) {
    const fp = (q.stem_hash && q.content_hash && q.ans_hash)
      ? {
          stem_hash: q.stem_hash, content_hash: q.content_hash, ans_hash: q.ans_hash,
          img_hash: q.img_hash || "noimg", variant_sig: q.variant_group_id || "",
          _normStem: normalizeForDedup(q.stem_html || ""),
          _nums: extractNumbersKey(normalizeForDedup(q.stem_html || "")),
          _tokens: buildTokenSet(normalizeForDedup(q.stem_html || ""))
        }
      : await computeQuestionFingerprints(q);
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
      status = "lineage_dup";
      score = 1;
      note = "Đã từng đẩy câu này lên kho đích (cùng phả hệ)";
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
  const live = entries.filter(([id, q]) => id !== "__meta_taxonomy" && q && !q.is_meta && q.status !== "archived");
  const groups = new Map();
  for (const [id, q] of live) {
    const fp = (q.stem_hash && q.content_hash && q.ans_hash)
      ? { stem_hash: q.stem_hash, content_hash: q.content_hash, ans_hash: q.ans_hash }
      : await computeQuestionFingerprints(q);
    const key = fp.stem_hash;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ id, q, fp });
  }
  const clusters = [];
  for (const [key, items] of groups.entries()) {
    if (items.length < 2) continue;
    const ansSet = new Set(items.map(x => x.fp.ans_hash).filter(Boolean));
    const hasConflict = ansSet.size > 1;
    // Cham diem chat luong de goi y ban khuyen giu (co HDG, da duyet, khong loi anh)
    items.sort((a, b) => {
      const sc = x => (x.q.status === "approved" ? 40 : 0) + (x.q.hdg ? 30 : 0) + (String(x.q.stem_html || "").includes("$") ? 15 : 0) - (x.q.created_at ? 0 : 5);
      return sc(b) - sc(a);
    });
    clusters.push({ key, hasConflict, items });
  }
  return clusters;
}