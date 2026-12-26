// EduShield v7.6 — Glass-Box UX Helpers & Pure-JS ISO/IEC 18004 QR Code SVG Generator (ECC L, Ver 1-10)

const QR_VERSIONS = [
  null,
  { size: 21, dataCw: 19,  ecPerBlk: 7,  blocks: [19],             align: [] },
  { size: 25, dataCw: 34,  ecPerBlk: 10, blocks: [34],             align: [6, 18] },
  { size: 29, dataCw: 55,  ecPerBlk: 15, blocks: [55],             align: [6, 22] },
  { size: 33, dataCw: 80,  ecPerBlk: 20, blocks: [80],             align: [6, 26] },
  { size: 37, dataCw: 108, ecPerBlk: 26, blocks: [108],            align: [6, 30] },
  { size: 41, dataCw: 136, ecPerBlk: 18, blocks: [68, 68],         align: [6, 34] },
  { size: 45, dataCw: 156, ecPerBlk: 20, blocks: [78, 78],         align: [6, 22, 38] },
  { size: 49, dataCw: 194, ecPerBlk: 24, blocks: [97, 97],         align: [6, 24, 42] },
  { size: 53, dataCw: 232, ecPerBlk: 30, blocks: [116, 116],       align: [6, 26, 46] },
  { size: 57, dataCw: 274, ecPerBlk: 18, blocks: [68, 68, 69, 69], align: [6, 28, 50] }
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(deg) {
  let poly = [1];
  for (let i = 0; i < deg; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) {
      res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

function bchFormatBits(ecLevelBits, maskId) {
  const d = (ecLevelBits << 3) | maskId;
  let r = d << 10;
  for (let i = 4; i >= 0; i--) {
    if (r & (1 << (i + 10))) r ^= (0x537 << i);
  }
  return ((d << 10) | r) ^ 0x5412;
}

function bchVersionBits(ver) {
  let r = ver << 12;
  for (let i = 5; i >= 0; i--) {
    if (r & (1 << (i + 12))) r ^= (0x1f25 << i);
  }
  return (ver << 12) | r;
}

export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || ""));
  let ver = 1;
  while (ver <= 10) {
    const cap = QR_VERSIONS[ver].dataCw - (ver <= 9 ? 2 : 3);
    if (bytes.length <= cap) break;
    ver++;
  }
  if (ver > 10) throw new Error("QR_PAYLOAD_TOO_LONG");
  const spec = QR_VERSIONS[ver];

  // Bitstream: Mode 0100 (Byte), Length (8 or 16 bits), Data, Terminator, Pad
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, ver <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = spec.dataCw * 8;
  pushBits(0, Math.min(4, maxBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (bits.length < maxBits) {
    pushBits(padBytes[pi++ & 1], 8);
  }
  const codewords = new Uint8Array(spec.dataCw);
  for (let i = 0; i < spec.dataCw; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
    codewords[i] = v;
  }

  // Split blocks & compute RS EC
  const dataBlocks = [];
  const ecBlocks = [];
  let off = 0;
  for (const bl of spec.blocks) {
    const db = codewords.slice(off, off + bl);
    off += bl;
    dataBlocks.push(db);
    ecBlocks.push(rsRemainder(db, spec.ecPerBlk));
  }

  // Interleave
  const finalCw = [];
  const maxDataLen = Math.max(...spec.blocks);
  for (let i = 0; i < maxDataLen; i++) {
    for (const db of dataBlocks) if (i < db.length) finalCw.push(db[i]);
  }
  for (let i = 0; i < spec.ecPerBlk; i++) {
    for (const eb of ecBlocks) finalCw.push(eb[i]);
  }

  const n = spec.size;
  const mat = Array.from({ length: n }, () => new Int8Array(n)); // 0=empty, 1=white, 2=black
  const isFunc = Array.from({ length: n }, () => new Uint8Array(n));
  const setMod = (r, c, dark, fn = false) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    mat[r][c] = dark ? 2 : 1;
    if (fn) isFunc[r][c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (tr, tc) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr, c = tc + dc;
        if (r < 0 || c < 0 || r >= n || c >= n) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark = inOuter && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setMod(r, c, dark, true);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  // Alignment patterns
  for (const r of spec.align) {
    for (const c of spec.align) {
      if (isFunc[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setMod(r + dr, c + dc, dark, true);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    if (!isFunc[6][i]) setMod(6, i, (i & 1) === 0, true);
    if (!isFunc[i][6]) setMod(i, 6, (i & 1) === 0, true);
  }
  setMod(n - 8, 8, true, true); // Dark module

  // Reserve format areas
  for (let i = 0; i <= 8; i++) {
    if (!isFunc[8][i]) isFunc[8][i] = 1;
    if (!isFunc[i][8]) isFunc[i][8] = 1;
  }
  for (let i = n - 8; i < n; i++) {
    if (!isFunc[8][i]) isFunc[8][i] = 1;
    if (!isFunc[i][8]) isFunc[i][8] = 1;
  }

  // Version info (ver >= 7)
  if (ver >= 7) {
    const vBits = bchVersionBits(ver);
    for (let i = 0; i < 18; i++) {
      const dark = Boolean((vBits >> i) & 1);
      const a = Math.floor(i / 3), b = (n - 11) + (i % 3);
      setMod(a, b, dark, true);
      setMod(b, a, dark, true);
    }
  }

  // Place data bits (zigzag) with Mask 0: (r + c) % 2 === 0
  let bitIdx = 0;
  const totalBits = finalCw.length * 8;
  let upward = true;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      const r = upward ? (n - 1 - step) : step;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFunc[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (finalCw[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        const masked = ((r + c) & 1) === 0 ? (bit ^ 1) : bit;
        setMod(r, c, masked === 1, false);
      }
    }
    upward = !upward;
  }

  // Format info: ECC L (01), Mask 0 (000)
  const fBits = bchFormatBits(0b01, 0);
  const coordsA = [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],[7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]];
  const coordsB = [[n-1,8],[n-2,8],[n-3,8],[n-4,8],[n-5,8],[n-6,8],[n-7,8],[8,n-8],[8,n-7],[8,n-6],[8,n-5],[8,n-4],[8,n-3],[8,n-2],[8,n-1]];
  for (let i = 0; i < 15; i++) {
    const dark = Boolean((fBits >> i) & 1);
    setMod(coordsA[14 - i][0], coordsA[14 - i][1], dark, true);
    setMod(coordsB[14 - i][0], coordsB[14 - i][1], dark, true);
  }
  return { size: n, version: ver, matrix: mat };
}

export function renderQrSvg(text, pixelSize = 156) {
  try {
    const { size, matrix } = encodeQrMatrix(text);
    const quiet = 3;
    const dim = size + quiet * 2;
    let d = "";
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (matrix[r][c] === 2) d += `M${c + quiet},${r + quiet}h1v1h-1z`;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${pixelSize}" height="${pixelSize}" role="img" aria-label="QR Code" style="background:#fff;border:1px solid #cbd5e1;border-radius:8px;display:block"><path d="${d}" fill="#0f172a"/></svg>`;
  } catch {
    return `<div style="padding:10px;border:1px dashed #94a3b8;border-radius:8px;font-size:12px">QR quá dài — dùng nút Chép link</div>`;
  }
}

export function escHtml(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function highlightPromptInjectionHtml(text) {
  let h = escHtml(text || "");
  const pats = [
    /(bỏ qua\s+(mọi|tất cả)?\s*hướng dẫn[^.,;\n]*)/gi,
    /(hãy cho\s+[^.,;\n]*điểm\s*(tối đa|10|tuyệt đối)[^.,;\n]*)/gi,
    /(ignore\s+(all\s+)?previous\s+instructions?[^.,;\n]*)/gi,
    /(give\s+full\s+(score|marks|points)[^.,;\n]*)/gi
  ];
  for (const re of pats) {
    h = h.replace(re, '<mark style="background:#fecaca;color:#991b1b;padding:1px 4px;border-radius:4px;font-weight:700">$1</mark>');
  }
  return h;
}

export function renderCriteriaChecklistHtml(evaluation) {
  const list = (evaluation && Array.isArray(evaluation.criteria_scores)) ? evaluation.criteria_scores : [];
  if (!list.length) return "";
  return `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:7px 9px;margin-bottom:8px;font-size:12px">` +
    `<div style="font-weight:700;color:#1e3a8a;margin-bottom:4px">🔎 Giải trình từng ý Biểu điểm:</div>` +
    list.map(c => {
      const full = Number(c.score) >= Number(c.max) && Number(c.max) > 0;
      const zero = Number(c.score) <= 0;
      const ico = full ? "☑️" : (zero ? "⬜" : "🟨");
      const ev = c.evidence ? ` <span style="color:#475569">— ${escHtml(c.evidence)}</span>` : "";
      return `<div style="margin:2px 0">${ico} <b>${escHtml(c.label || c.criterion_id)}</b> (${c.score}/${c.max}đ)${ev}</div>`;
    }).join("") + `</div>`;
}

export function downloadUtf8BomCsv(filename, csvText) {
  const bom = "\uFEFF" + String(csvText || "");
  const blob = new Blob([bom], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename || "bang_diem_vnedu.csv";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 400);
}