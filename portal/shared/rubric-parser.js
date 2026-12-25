// EduShield v7.1 — Structured Rubric Parser (Single Source of Truth: Precheck <-> Cloud Core)

const STOP_WORDS = new Set([
  "cua", "của", "và", "va", "là", "la", "các", "cac", "cho", "với", "voi", "trong", "được", "duoc",
  "theo", "này", "nay", "đó", "do", "khi", "thì", "thi", "để", "de", "một", "mot", "những", "nhung",
  "đúng", "dung", "điểm", "diem", "ý", "y", "bước", "buoc", "phần", "phan", "câu", "cau", "ta", "có", "co"
]);

function extractKeywords(text) {
  const clean = String(text || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/[^\p{L}\p{N}\s=+\-*/^()]/gu, " ")
    .toLowerCase();
  const words = clean.split(/\s+/).filter(w => w.length >= 2 && !STOP_WORDS.has(w));
  return [...new Set(words)].slice(0, 10);
}

function roundQuarter(n) {
  return Math.round(Number(n || 0) * 4) / 4;
}

/**
 * Boc tach [HDG] / bieu diem van ban thanh mang tieu chi cham vi phan (0.25d / 0.5d)
 * Ho tro cac dinh dang pho bien:
 *   + Lap dung phuong trinh: 0,5d
 *   - Bien doi dung ket qua (0,25 diem)
 *   Y 3: Doi chieu dieu kien va ket luan [0.5d]
 */
export function parseStructuredRubricFromHdg(hdgRaw, maxPts = 1.0, opts = {}) {
  const raw = String(hdgRaw || "").replace(/\r\n?/g, "\n").trim();
  const totalTarget = Math.max(0.25, Number(maxPts) || 1.0);
  const allowAltDefault = opts.allow_alternative_method !== false;

  if (!raw) {
    return {
      version: "v7.1",
      max_pts: totalTarget,
      allow_alternative_method: allowAltDefault,
      criteria: [
        { id: "c1", label: "Hoàn thành đúng yêu cầu bài toán", max_pts: totalTarget, keywords: [], allow_alt_method: allowAltDefault }
      ]
    };
  }

  const lines = raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .split("\n")
    .map(l => l.trim())
    .filter(Boolean);

  const allowAlt = /cách\s*(?:giải|làm)\s*khác|hợp\s*lệ|tương\s*đương/i.test(raw) || allowAltDefault;
  const ptRe = /(?:\(|\[|[:\-–—]\s*|\s+)(\d+(?:[.,]\d+)?)\s*(?:điểm|diem|đ|d|pts?)\b[\)\]]?\.?$/i;

  const parsed = [];
  for (const line of lines) {
    if (/^(?:lưu\s*ý|chú\s*ý)\s*:/i.test(line) && !ptRe.test(line)) continue;
    const m = line.match(ptRe);
    const pts = m ? Number(m[1].replace(",", ".")) : null;
    let label = m ? line.slice(0, m.index).trim() : line;
    label = label.replace(/^(?:[+\-•*]|\d+[.)]|ý\s*\d+\s*[:.)]?|bước\s*\d+\s*[:.)]?)\s*/i, "").replace(/[:\-–—]+$/, "").trim();
    if (!label) continue;
    parsed.push({ label, pts });
  }

  if (!parsed.length) {
    return {
      version: "v7.1",
      max_pts: totalTarget,
      allow_alternative_method: allowAlt,
      criteria: [
        { id: "c1", label: raw.slice(0, 180), max_pts: totalTarget, keywords: extractKeywords(raw), allow_alt_method: allowAlt }
      ]
    };
  }

  const explicitSum = parsed.reduce((s, x) => s + (x.pts != null ? x.pts : 0), 0);
  const missingCnt = parsed.filter(x => x.pts == null).length;

  let criteria;
  if (missingCnt === 0) {
    criteria = parsed.map((x, idx) => ({
      id: `c${idx + 1}`,
      label: x.label,
      max_pts: Number(x.pts.toFixed(2)),
      keywords: extractKeywords(x.label),
      allow_alt_method: allowAlt
    }));
  } else {
    const rem = Math.max(0, totalTarget - explicitSum);
    const perMissing = missingCnt > 0 ? roundQuarter(rem / missingCnt) || Number((rem / missingCnt).toFixed(2)) : 0;
    let acc = explicitSum;
    criteria = parsed.map((x, idx) => {
      let p = x.pts != null ? x.pts : perMissing;
      if (x.pts == null && idx === parsed.length - 1) {
        const diff = Number((totalTarget - (acc + p) + p).toFixed(2));
        if (diff > 0) p = diff;
      }
      if (x.pts == null) acc += p;
      return {
        id: `c${idx + 1}`,
        label: x.label,
        max_pts: Number(Math.max(0.25, p).toFixed(2)),
        keywords: extractKeywords(x.label),
        allow_alt_method: allowAlt
      };
    });
  }

  const finalMax = Number(criteria.reduce((s, c) => s + c.max_pts, 0).toFixed(2));
  return {
    version: "v7.1",
    max_pts: finalMax,
    allow_alternative_method: allowAlt,
    criteria
  };
}