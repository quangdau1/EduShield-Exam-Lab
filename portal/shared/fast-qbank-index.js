// EduShield v7.2 — Fast Inverted Index for Large Question Banks (>5,000 items in <1s)

const STOP = new Set([
  "cau", "câu", "cho", "cua", "của", "trong", "sau", "day", "đây", "la", "là", "va", "và",
  "cac", "các", "mot", "một", "nay", "này", "khi", "thi", "thì", "voi", "với", "bang", "bằng"
]);

function normalizeText(raw) {
  return String(raw || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\$+/g, " ")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(norm) {
  if (!norm) return [];
  const raw = norm.split(" ");
  const set = new Set();
  for (let i = 0; i < raw.length; i++) {
    const w = raw[i];
    if (w.length >= 2 && !STOP.has(w)) set.add(w);
  }
  return [...set];
}

export class FastQbankIndex {
  constructor() {
    this.items = [];
    this.normStems = [];
    this.tokenLists = [];
    this.byToken = new Map();
    this.byExact = new Map();
    this.byFacet = new Map(); // facetKey -> Int32Array / array of indices
  }

  _addFacet(key, idx) {
    let arr = this.byFacet.get(key);
    if (!arr) { arr = []; this.byFacet.set(key, arr); }
    arr.push(idx);
  }

  build(questions = []) {
    this.items = questions;
    this.normStems = new Array(questions.length);
    this.tokenLists = new Array(questions.length);
    this.byToken.clear();
    this.byExact.clear();
    this.byFacet.clear();

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i] || {};
      const norm = normalizeText(q.stem_html || q.stem || "");
      const toks = tokenize(norm);
      this.normStems[i] = norm;
      this.tokenLists[i] = toks;

      if (norm) {
        let ex = this.byExact.get(norm);
        if (!ex) { ex = []; this.byExact.set(norm, ex); }
        ex.push(i);
      }
      for (let k = 0; k < toks.length; k++) {
        const tk = toks[k];
        let posting = this.byToken.get(tk);
        if (!posting) { posting = []; this.byToken.set(tk, posting); }
        posting.push(i);
      }

      if (q.grade != null) this._addFacet(`g:${q.grade}`, i);
      if (q.subject_code) this._addFacet(`s:${String(q.subject_code).toUpperCase()}`, i);
      if (q.q_type || q.type) this._addFacet(`t:${String(q.q_type || q.type).toLowerCase()}`, i);
      const lv = q.level || (q.taxonomy_tags && q.taxonomy_tags.bloom);
      if (lv) this._addFacet(`b:${String(lv).toUpperCase()}`, i);
      if (q.status) this._addFacet(`st:${q.status}`, i);
    }
    return { indexed: questions.length, unique_tokens: this.byToken.size };
  }

  query(filters = {}) {
    const sets = [];
    if (filters.grade != null) sets.push(this.byFacet.get(`g:${filters.grade}`) || []);
    if (filters.subject_code) sets.push(this.byFacet.get(`s:${String(filters.subject_code).toUpperCase()}`) || []);
    if (filters.q_type) sets.push(this.byFacet.get(`t:${String(filters.q_type).toLowerCase()}`) || []);
    if (filters.bloom) sets.push(this.byFacet.get(`b:${String(filters.bloom).toUpperCase()}`) || []);
    if (filters.status) sets.push(this.byFacet.get(`st:${filters.status}`) || []);

    if (filters.search) {
      const sToks = tokenize(normalizeText(filters.search));
      for (const tk of sToks) sets.push(this.byToken.get(tk) || []);
    }

    if (!sets.length) return this.items.slice();
    sets.sort((a, b) => a.length - b.length);
    if (!sets[0].length) return [];

    let cur = sets[0];
    for (let s = 1; s < sets.length; s++) {
      const lookup = new Set(sets[s]);
      cur = cur.filter(idx => lookup.has(idx));
      if (!cur.length) return [];
    }
    return cur.map(idx => this.items[idx]);
  }

  findNearDuplicates(threshold = 0.78, opts = {}) {
    const n = this.items.length;
    const maxDf = opts.maxDf || Math.max(40, Math.floor(n * 0.08));
    const pairs = [];
    const seenPair = new Set();

    // 1. Trung chinh xac 100%
    for (const grp of this.byExact.values()) {
      if (grp.length < 2) continue;
      for (let a = 0; a < grp.length; a++) {
        for (let b = a + 1; b < grp.length; b++) {
          const k = `${grp[a]}:${grp[b]}`;
          seenPair.add(k);
          pairs.push({ i: grp[a], j: grp[b], idA: this.items[grp[a]].id, idB: this.items[grp[b]].id, similarity: 1.0, kind: "exact" });
        }
      }
    }

    // 2. Trung gan bang chi muc nguoc (gieo ung vien tu hiem + cat tia can tren do dai chinh xac)
    const overlapCounts = new Map();
    const hasUltraRareHit = new Set();
    const ultraRareDf = Math.min(12, maxDf);

    for (let i = 0; i < n; i++) {
      const toksA = this.tokenLists[i];
      const lenA = toksA.length;
      if (lenA < 3) continue;
      overlapCounts.clear();
      hasUltraRareHit.clear();

      for (let t = 0; t < lenA; t++) {
        const posting = this.byToken.get(toksA[t]);
        if (!posting || posting.length < 2 || posting.length > maxDf) continue;
        const isUltra = posting.length <= ultraRareDf;
        for (let pIdx = 0; pIdx < posting.length; pIdx++) {
          const j = posting[pIdx];
          if (j <= i) continue;
          overlapCounts.set(j, (overlapCounts.get(j) || 0) + 1);
          if (isUltra) hasUltraRareHit.add(j);
        }
      }

      if (!overlapCounts.size) continue;
      const setA = new Set(toksA);

      for (const [j, rareInter] of overlapCounts.entries()) {
        if (rareInter < 2 && !hasUltraRareHit.has(j)) continue;
        const toksB = this.tokenLists[j];
        const lenB = toksB.length;
        // Can tren toan hoc chinh xac cua Jaccard: min(|A|,|B|) / max(|A|,|B|) >= threshold
        if (Math.min(lenA, lenB) / Math.max(lenA, lenB) < threshold) continue;
        const k = `${i}:${j}`;
        if (seenPair.has(k)) continue;
        let exactInter = 0;
        for (let t = 0; t < lenB; t++) if (setA.has(toksB[t])) exactInter++;
        const sim = exactInter / (lenA + lenB - exactInter);
        if (sim >= threshold) {
          seenPair.add(k);
          pairs.push({
            i, j,
            idA: this.items[i].id,
            idB: this.items[j].id,
            similarity: Number(sim.toFixed(3)),
            kind: "near"
          });
        }
      }
    }

    return pairs;
  }
}