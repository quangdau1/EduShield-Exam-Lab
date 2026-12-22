// EduShield v4.7 - Bo chuyen doi tu dong MathType (OLE2 MTEF -> LaTeX + WMF -> SVG)

function extractEquationNative(u8) {
  if (!u8 || u8.length < 64) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  // Kiem tra chu ky OLE2 CFBF: D0 CF 11 E0 A1 B1 1A E1
  const isCfbf = u8[0] === 0xD0 && u8[1] === 0xCF && u8[2] === 0x11 && u8[3] === 0xE0 &&
                 u8[4] === 0xA1 && u8[5] === 0xB1 && u8[6] === 0x1A && u8[7] === 0xE1;
  if (!isCfbf) {
    if (dv.getUint16(0, true) === 28) return u8;
    return null;
  }

  const secSize = 1 << dv.getUint16(30, true);
  const miniSize = 1 << dv.getUint16(32, true);
  const firstDir = dv.getUint32(48, true);
  const miniCutoff = dv.getUint32(56, true);
  const firstMiniFat = dv.getUint32(60, true);
  const firstDifat = dv.getUint32(68, true);
  const numDifat = dv.getUint32(72, true);

  const fatSecs = [];
  for (let i = 0; i < 109; i++) {
    const s = dv.getUint32(76 + i * 4, true);
    if (s < 0xFFFFFFFA) fatSecs.push(s);
  }
  let difSec = firstDifat;
  for (let d = 0; d < numDifat && difSec < 0xFFFFFFFA; d++) {
    const base = (difSec + 1) * secSize;
    if (base + secSize > u8.length) break;
    const nEnt = (secSize >> 2) - 1;
    for (let i = 0; i < nEnt; i++) {
      const s = dv.getUint32(base + i * 4, true);
      if (s < 0xFFFFFFFA) fatSecs.push(s);
    }
    difSec = dv.getUint32(base + nEnt * 4, true);
  }

  const fat = [];
  for (const fs of fatSecs) {
    const base = (fs + 1) * secSize;
    if (base + secSize > u8.length) continue;
    for (let i = 0; i < secSize; i += 4) fat.push(dv.getUint32(base + i, true));
  }

  function readChain(startSec, maxLen) {
    const chunks = [];
    const seen = new Set();
    let cur = startSec, total = 0;
    while (cur < 0xFFFFFFFA && !seen.has(cur) && seen.size < 4096) {
      seen.add(cur);
      const off = (cur + 1) * secSize;
      if (off < 0 || off >= u8.length) break;
      const end = Math.min(off + secSize, u8.length);
      chunks.push(u8.subarray(off, end));
      total += (end - off);
      if (maxLen && total >= maxLen) break;
      cur = fat[cur] !== undefined ? fat[cur] : 0xFFFFFFFE;
    }
    const out = new Uint8Array(maxLen ? Math.min(total, maxLen) : total);
    let p = 0;
    for (const c of chunks) {
      const take = Math.min(c.length, out.length - p);
      out.set(c.subarray(0, take), p);
      p += take;
      if (p >= out.length) break;
    }
    return out;
  }

  const dirBuf = readChain(firstDir, 0);
  const dirDv = new DataView(dirBuf.buffer, dirBuf.byteOffset, dirBuf.byteLength);
  let rootStart = 0xFFFFFFFE, rootSize = 0;
  let targetEntry = null;

  for (let off = 0; off + 128 <= dirBuf.length; off += 128) {
    const objType = dirBuf[off + 66];
    if (objType === 0) continue;
    const nameLen = dirDv.getUint16(off + 64, true);
    let name = "";
    for (let j = 0; j + 2 <= Math.min(nameLen, 64); j += 2) {
      const ch = dirDv.getUint16(off + j, true);
      if (ch === 0) break;
      name += String.fromCharCode(ch);
    }
    const startSec = dirDv.getUint32(off + 116, true);
    const streamSize = dirDv.getUint32(off + 120, true);
    if (objType === 5) { rootStart = startSec; rootSize = streamSize; }
    const low = name.toLowerCase();
    if (objType === 2 && (low === "equation native" || low.includes("equation"))) {
      targetEntry = { startSec, streamSize };
    }
  }
  if (!targetEntry || !targetEntry.streamSize) return null;

  if (targetEntry.streamSize >= miniCutoff || rootStart >= 0xFFFFFFFA) {
    return readChain(targetEntry.startSec, targetEntry.streamSize);
  }

  const miniStream = readChain(rootStart, rootSize);
  const miniFatBuf = readChain(firstMiniFat, 0);
  const miniFatDv = new DataView(miniFatBuf.buffer, miniFatBuf.byteOffset, miniFatBuf.byteLength);
  const miniFat = [];
  for (let i = 0; i + 4 <= miniFatBuf.length; i += 4) miniFat.push(miniFatDv.getUint32(i, true));

  const out = new Uint8Array(targetEntry.streamSize);
  const seen = new Set();
  let cur = targetEntry.startSec, p = 0;
  while (cur < 0xFFFFFFFA && !seen.has(cur) && p < out.length && seen.size < 4096) {
    seen.add(cur);
    const off = cur * miniSize;
    if (off >= miniStream.length) break;
    const take = Math.min(miniSize, out.length - p, miniStream.length - off);
    out.set(miniStream.subarray(off, off + take), p);
    p += take;
    cur = miniFat[cur] !== undefined ? miniFat[cur] : 0xFFFFFFFE;
  }
  return out;
}

const MTCODE_MAP = {
  0x0025: "\\%", 0x0026: "\\&", 0x0023: "\\#", 0x005F: "\\_", 0x007B: "\\{", 0x007D: "\\}",
  0x00A0: " ", 0x00B0: "^\\circ ", 0x00B1: "\\pm ", 0x00B7: "\\cdot ", 0x00D7: "\\times ", 0x00F7: "\\div ",
  0x0393: "\\Gamma ", 0x0394: "\\Delta ", 0x0398: "\\Theta ", 0x039B: "\\Lambda ", 0x039E: "\\Xi ",
  0x03A0: "\\Pi ", 0x03A3: "\\Sigma ", 0x03A6: "\\Phi ", 0x03A8: "\\Psi ", 0x03A9: "\\Omega ",
  0x03B1: "\\alpha ", 0x03B2: "\\beta ", 0x03B3: "\\gamma ", 0x03B4: "\\delta ", 0x03B5: "\\varepsilon ",
  0x03B6: "\\zeta ", 0x03B7: "\\eta ", 0x03B8: "\\theta ", 0x03B9: "\\iota ", 0x03BA: "\\kappa ",
  0x03BB: "\\lambda ", 0x03BC: "\\mu ", 0x03BD: "\\nu ", 0x03BE: "\\xi ", 0x03C0: "\\pi ",
  0x03C1: "\\rho ", 0x03C3: "\\sigma ", 0x03C4: "\\tau ", 0x03C5: "\\upsilon ", 0x03C6: "\\varphi ",
  0x03C7: "\\chi ", 0x03C8: "\\psi ", 0x03C9: "\\omega ", 0x03D5: "\\phi ",
  0x2026: "\\dots ", 0x2032: "'", 0x2033: "''",
  0x2190: "\\leftarrow ", 0x2192: "\\to ", 0x2194: "\\leftrightarrow ",
  0x21D0: "\\Leftarrow ", 0x21D2: "\\Rightarrow ", 0x21D4: "\\Leftrightarrow ",
  0x2200: "\\forall ", 0x2202: "\\partial ", 0x2203: "\\exists ", 0x2205: "\\emptyset ",
  0x2208: "\\in ", 0x2209: "\\notin ", 0x220B: "\\ni ",
  0x2212: "-", 0x2213: "\\mp ", 0x2217: "*", 0x2218: "\\circ ", 0x2219: "\\cdot ", 0x221A: "\\sqrt ",
  0x221D: "\\propto ", 0x221E: "\\infty ", 0x2220: "\\angle ", 0x2223: "\\mid ", 0x2225: "\\parallel ",
  0x2227: "\\wedge ", 0x2228: "\\vee ", 0x2229: "\\cap ", 0x222A: "\\cup ",
  0x2234: "\\therefore ", 0x2235: "\\because ", 0x223C: "\\sim ", 0x2245: "\\cong ", 0x2248: "\\approx ",
  0x2260: "\\ne ", 0x2261: "\\equiv ", 0x2264: "\\le ", 0x2265: "\\ge ",
  0x2282: "\\subset ", 0x2283: "\\supset ", 0x2286: "\\subseteq ", 0x2287: "\\supseteq ",
  0x22A5: "\\perp ", 0x22C5: "\\cdot ", 0x22EF: "\\cdots ", 0x25B3: "\\triangle ",
  0x2115: "\\mathbb{N}", 0x211A: "\\mathbb{Q}", 0x211D: "\\mathbb{R}", 0x2124: "\\mathbb{Z}",
  0xEF00: "", 0xEF01: "\\,", 0xEF02: "\\,", 0xEF03: "\\;", 0xEF04: "\\quad ", 0xEF05: "\\qquad ",
  0xF020: " ", 0xF02B: "+", 0xF02D: "-", 0xF03D: "=", 0xF0B1: "\\pm ", 0xF0B4: "\\times ",
  0xF0B8: "\\div ", 0xF0B9: "\\ne ", 0xF0A3: "\\le ", 0xF0B3: "\\ge ", 0xF0D7: "\\cdot ",
  0xF0B0: "^\\circ ", 0xF0A5: "\\infty ", 0xF0DE: "\\Rightarrow ", 0xF0DB: "\\Leftrightarrow "
};

function mtCharToLatex(code, embells) {
  let ch = "";
  if (MTCODE_MAP[code] !== undefined) {
    ch = MTCODE_MAP[code];
  } else if (code >= 0x20 && code <= 0x7E) {
    ch = String.fromCharCode(code);
  } else if (code >= 0x00C0 && code <= 0x1EFF) {
    ch = String.fromCharCode(code);
  } else if (code >= 0xE000 && code <= 0xF8FF) {
    if (code >= 0xEF00 && code <= 0xEF08) ch = " ";
    else ch = "";
  } else if (code > 0) {
    ch = String.fromCharCode(code);
  }
  for (const em of (embells || [])) {
    if (em === 2) ch = "\\dot{" + ch + "}";
    else if (em === 3) ch = "\\ddot{" + ch + "}";
    else if (em === 5) ch = ch + "'";
    else if (em === 6) ch = ch + "''";
    else if (em === 8) ch = "\\tilde{" + ch + "}";
    else if (em === 9) ch = "\\hat{" + ch + "}";
    else if (em === 10) ch = "\\not " + ch;
    else if (em === 11) ch = "\\vec{" + ch + "}";
    else if (em === 12) ch = "\\overleftarrow{" + ch + "}";
    else if (em === 13) ch = "\\overleftrightarrow{" + ch + "}";
    else if (em === 17) ch = "\\bar{" + ch + "}";
    else if (em === 18) ch = ch + "'''";
  }
  return ch;
}

function parseMtef5ToLatex(buf) {
  let pos = 5;
  while (pos < buf.length && buf[pos] !== 0) pos++;
  pos += 2; // qua ky tu null cua appKey va 1 byte eqnOptions

  const readB = () => (pos < buf.length ? buf[pos++] : 0);
  const readU16 = () => { const lo = readB(), hi = readB(); return lo | (hi << 8); };
  const readI16 = () => { const v = readU16(); return v >= 0x8000 ? v - 0x10000 : v; };
  const readUVar = () => { const b = readB(); return b < 255 ? b : readU16(); };
  const readSVar = () => { const b = readB(); return b < 255 ? (b - 128) : (readU16() - 32768); };
  const readCStr = () => { while (pos < buf.length && buf[pos] !== 0) pos++; if (pos < buf.length) pos++; };
  const readNudge = () => { const dx = readB(), dy = readB(); if (dx === 128 && dy === 128) { readI16(); readI16(); } };
  const readRuler = () => { const n = readB(); pos += n * 3; };
  const readDimArr = () => {
    const cnt = readB();
    let seen = 0;
    while (seen < cnt && pos < buf.length) {
      const b = readB();
      if (((b >> 4) & 0x0F) === 0x0F) seen++;
      if (seen < cnt && (b & 0x0F) === 0x0F) seen++;
    }
  };
  const readStyleArr = () => {
    const cnt = readB();
    for (let i = 0; i < cnt && pos < buf.length; i++) {
      const f = readUVar();
      if (f !== 0) readB();
    }
  };

  function readList(depth) {
    if (depth > 40) return [];
    const items = [];
    let guard = 0;
    while (pos < buf.length && guard++ < 4000) {
      const tag = readB();
      if (tag === 0) break;
      if (tag === 1) { // LINE
        const opts = readB();
        if (opts & 0x08) readNudge();
        if (opts & 0x04) readU16();
        if (opts & 0x02) { if (buf[pos] === 7) pos++; readRuler(); }
        if (opts & 0x01) { items.push({ kind: "line", items: [], isNull: true }); }
        else { items.push({ kind: "line", items: readList(depth + 1), isNull: false }); }
      } else if (tag === 2) { // CHAR
        const opts = readB();
        if (opts & 0x08) readNudge();
        const typeface = readSVar();
        const mtcode = (opts & 0x20) ? 0 : readU16();
        const enc8 = (opts & 0x04) ? readB() : 0;
        const enc16 = (opts & 0x10) ? readU16() : 0;
        const embells = [];
        if (opts & 0x01) {
          let eg = 0;
          while (pos < buf.length && eg++ < 32) {
            const et = readB();
            if (et === 0) break;
            if (et === 6) {
              const eo = readB();
              if (eo & 0x08) readNudge();
              embells.push(readB());
            } else break;
          }
        }
        items.push({ kind: "char", code: mtcode || enc16 || enc8, typeface, embells });
      } else if (tag === 3) { // TMPL
        const opts = readB();
        if (opts & 0x08) readNudge();
        const selector = readB();
        const v1 = readB();
        const variation = (v1 & 0x80) ? ((v1 & 0x7F) | (readB() << 8)) : v1;
        const tmplOpts = readB();
        const children = readList(depth + 1);
        items.push({ kind: "tmpl", selector, variation, tmplOpts, children });
      } else if (tag === 4) { // PILE
        const opts = readB();
        if (opts & 0x08) readNudge();
        readB(); readB();
        if (opts & 0x02) { if (buf[pos] === 7) pos++; readRuler(); }
        items.push({ kind: "pile", lines: readList(depth + 1) });
      } else if (tag === 5) { // MATRIX
        const opts = readB();
        if (opts & 0x08) readNudge();
        readB(); readB(); readB();
        const rows = readB(), cols = readB();
        pos += Math.ceil((rows + 1) / 4) + Math.ceil((cols + 1) / 4);
        items.push({ kind: "matrix", rows, cols, cells: readList(depth + 1) });
      } else if (tag === 6) { // EMBELL
        const opts = readB();
        if (opts & 0x08) readNudge();
        readB();
      } else if (tag === 7) { readRuler(); }
      else if (tag === 8) { readUVar(); readB(); }
      else if (tag === 9) {
        const ls = readB();
        if (ls === 101) pos += 2;
        else if (ls === 100) pos += 3;
        else pos += 1;
      } else if (tag >= 10 && tag <= 14) { /* FULL..SUBSYM */ }
      else if (tag === 15) { readUVar(); }
      else if (tag === 16) {
        const co = readB();
        pos += (co & 0x01) ? 8 : 6;
        if (co & 0x04) readCStr();
      } else if (tag === 17) { readUVar(); readCStr(); }
      else if (tag === 18) { readB(); readDimArr(); readDimArr(); readStyleArr(); }
      else if (tag === 19) { readCStr(); }
      else if (tag >= 100) { const sk = readUVar(); pos += sk; }
      else break;
    }
    return items;
  }

  function renderNode(node) {
    if (!node) return "";
    if (node.kind === "char") return mtCharToLatex(node.code, node.embells);
    if (node.kind === "line") {
      if (node.isNull) return "";
      return (node.items || []).map(renderNode).join("");
    }
    if (node.kind === "pile") {
      const rows = (node.lines || []).filter(x => x.kind === "line" && !x.isNull).map(renderNode);
      if (rows.length <= 1) return rows[0] || "";
      return "\\begin{aligned} " + rows.join(" \\\\ ") + " \\end{aligned}";
    }
    if (node.kind === "matrix") {
      const cells = (node.cells || []).filter(x => x.kind === "line").map(renderNode);
      const cols = Math.max(1, node.cols || 1);
      const rows = [];
      for (let r = 0; r < cells.length; r += cols) rows.push(cells.slice(r, r + cols).join(" & "));
      return "\\begin{matrix} " + rows.join(" \\\\ ") + " \\end{matrix}";
    }
    if (node.kind === "tmpl") {
      const slots = (node.children || []).filter(c => c.kind !== "char");
      const s = i => renderNode(slots[i]);
      const sel = node.selector, v = node.variation;
      if (sel >= 0 && sel <= 8) {
        const pairs = [
          ["\\langle", "\\rangle"], ["(", ")"], ["\\{", "\\}"], ["[", "]"],
          ["|", "|"], ["\\|", "\\|"], ["\\lfloor", "\\rfloor"], ["\\lceil", "\\rceil"], ["\\llbracket", "\\rrbracket"]
        ];
        const [L, R] = pairs[sel] || ["(", ")"];
        const hasL = (v & 1) !== 0 || (v & 3) === 0;
        const hasR = (v & 2) !== 0 || (v & 3) === 0;
        if (sel === 2 && hasL && !hasR && slots[0] && slots[0].kind === "pile") {
          const rows = (slots[0].lines || []).filter(x => x.kind === "line" && !x.isNull).map(renderNode);
          return "\\begin{cases} " + rows.join(" \\\\ ") + " \\end{cases}";
        }
        return "\\left" + (hasL ? L : ".") + " " + s(0) + " \\right" + (hasR ? R : ".");
      }
      if (sel === 10) { // ROOT
        const idx = (v === 1 && slots[1] && !slots[1].isNull) ? s(1).trim() : "";
        return idx ? ("\\sqrt[" + idx + "]{" + s(0) + "}") : ("\\sqrt{" + s(0) + "}");
      }
      if (sel === 11) return "\\frac{" + s(0) + "}{" + s(1) + "}"; // FRACT
      if (sel === 12) return "\\underline{" + s(0) + "}";
      if (sel === 13) return "\\overline{" + s(0) + "}";
      if (sel === 14 || sel === 31) return "\\overrightarrow{" + s(0) + "}";
      if (sel >= 15 && sel <= 22) {
        const ops = { 15: "\\int", 16: "\\sum", 17: "\\prod", 18: "\\coprod", 19: "\\bigcup", 20: "\\bigcap", 21: "\\int", 22: "\\sum" };
        const lo = s(1).trim(), hi = s(2).trim();
        return (ops[sel] || "\\sum") + (lo ? "_{" + lo + "}" : "") + (hi ? "^{" + hi + "}" : "") + " " + s(0);
      }
      if (sel === 23) { const lo = s(1).trim(); return "\\lim" + (lo ? "_{" + lo + "}" : "") + " " + s(0); }
      if (sel === 24) return (v & 1) ? ("\\overbrace{" + s(0) + "}^{" + s(1) + "}") : ("\\underbrace{" + s(0) + "}_{" + s(1) + "}");
      if (sel === 27) { const sub = s(0).trim(); return sub ? ("_{" + sub + "}") : ""; }
      if (sel === 28) {
        const sup = (slots[1] && !slots[1].isNull ? s(1) : s(0)).trim();
        return sup ? ("^{" + sup + "}") : "";
      }
      if (sel === 29) {
        const sub = s(0).trim(), sup = s(1).trim();
        return (sub ? "_{" + sub + "}" : "") + (sup ? "^{" + sup + "}" : "");
      }
      if (sel === 32) return "\\widetilde{" + s(0) + "}";
      if (sel === 33) return "\\widehat{" + s(0) + "}";
      if (sel === 34) return "\\overset{\\frown}{" + s(0) + "}";
      if (sel === 37) return "\\boxed{" + s(0) + "}";
      return slots.map(renderNode).join(" ");
    }
    return "";
  }

  const ast = readList(0);
  const raw = ast.map(renderNode).join("").replace(/\s{2,}/g, " ").trim();
  return raw;
}
export function convertOleToLatex(u8) {
  try {
    const eq = extractEquationNative(u8);
    if (!eq || eq.length < 34) return "";
    const dv = new DataView(eq.buffer, eq.byteOffset, eq.byteLength);
    const cbHdr = dv.getUint16(0, true);
    const cbObj = dv.getUint32(8, true);
    const start = (cbHdr >= 16 && cbHdr < eq.length) ? cbHdr : 28;
    const end = cbObj > 0 ? Math.min(eq.length, start + cbObj) : eq.length;
    const mtef = eq.subarray(start, end);
    if (!mtef.length) return "";
    if (mtef[0] === 5) return parseMtef5ToLatex(mtef);
    return "";
  } catch {
    return "";
  }
}

// Tang 2 du phong: Dựng WMF vector -> data:image/svg+xml (hoac rut MTEF tu WMF Escape)
function escXml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function extractMtefFromWmf(u8) {
  try {
    if (!u8 || u8.length < 40) return "";
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let pos = (u8[0] === 0xD7 && u8[1] === 0xCD && u8[2] === 0xC6 && u8[3] === 0x9A) ? 40 : 18;
    let chunks = [];
    while (pos + 6 <= u8.length) {
      const words = dv.getUint32(pos, true);
      const fn = dv.getUint16(pos + 4, true);
      if (words < 3 || pos + words * 2 > u8.length) break;
      if (fn === 0x0626 && words > 10) { // META_ESCAPE
        const escFn = dv.getUint16(pos + 6, true);
        if (escFn === 15) { // MFCOMMENT
          const byteCnt = dv.getUint16(pos + 8, true);
          const dataOff = pos + 10;
          if (dataOff + 8 <= u8.length) {
            const sig = String.fromCharCode(u8[dataOff], u8[dataOff+1], u8[dataOff+2], u8[dataOff+3], u8[dataOff+4], u8[dataOff+5], u8[dataOff+6]);
            if (sig === "AppsMFC" && byteCnt > 16) {
              chunks.push(u8.subarray(dataOff + 16, Math.min(u8.length, dataOff + byteCnt)));
            }
          }
        }
      }
      pos += words * 2;
    }
    if (!chunks.length) return "";
    const tot = chunks.reduce((s, c) => s + c.length, 0);
    const merged = new Uint8Array(tot);
    let p = 0;
    for (const c of chunks) { merged.set(c, p); p += c.length; }
    if (merged[0] === 5) return parseMtef5ToLatex(merged);
    return "";
  } catch {
    return "";
  }
}

export function convertWmfToSvgDataUrl(u8) {
  try {
    if (!u8 || u8.length < 40) return "";
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let pos = 0, wLeft = 0, wTop = 0, wRight = 600, wBottom = 200;
    if (u8[0] === 0xD7 && u8[1] === 0xCD && u8[2] === 0xC6 && u8[3] === 0x9A) {
      wLeft = dv.getInt16(6, true);
      wTop = dv.getInt16(8, true);
      wRight = dv.getInt16(10, true);
      wBottom = dv.getInt16(12, true);
      pos = 22;
    }
    pos += 18; // qua WMF header
    let orgX = wLeft, orgY = wTop, extX = Math.max(1, wRight - wLeft), extY = Math.max(1, wBottom - wTop);
    const objs = [];
    const allocObj = o => { const idx = objs.indexOf(null); if (idx >= 0) { objs[idx] = o; return idx; } objs.push(o); return objs.length - 1; };
    let curFont = { size: 220, italic: false, bold: false, name: "Times New Roman" };
    let curColor = "#0f172a";
    let curX = 0, curY = 0;
    const elems = [];

    let guard = 0;
    while (pos + 6 <= u8.length && guard++ < 5000) {
      const words = dv.getUint32(pos, true);
      const fn = dv.getUint16(pos + 4, true);
      if (words < 3 || pos + words * 2 > u8.length) break;
      const p = pos + 6;
      if (fn === 0x0000) break;
      else if (fn === 0x020B) { orgY = dv.getInt16(p, true); orgX = dv.getInt16(p + 2, true); }
      else if (fn === 0x020C) { extY = Math.abs(dv.getInt16(p, true)) || extY; extX = Math.abs(dv.getInt16(p + 2, true)) || extX; }
      else if (fn === 0x0209) { curColor = "rgb(" + u8[p] + "," + u8[p + 1] + "," + u8[p + 2] + ")"; }
      else if (fn === 0x02FB) { // CREATEFONTINDIRECT
        const h = Math.abs(dv.getInt16(p, true)) || 200;
        const wt = dv.getUint16(p + 8, true);
        const it = u8[p + 10] !== 0;
        let fnm = "";
        for (let k = p + 18; k < pos + words * 2 && u8[k] !== 0; k++) fnm += String.fromCharCode(u8[k]);
        allocObj({ kind: "font", size: h, bold: wt >= 600, italic: it, name: fnm || "serif" });
      } else if (fn === 0x02FA || fn === 0x02FC || fn === 0x01F7 || fn === 0x01F9) {
        allocObj({ kind: "other" });
      } else if (fn === 0x012D) { // SELECTOBJECT
        const idx = dv.getUint16(p, true);
        if (objs[idx] && objs[idx].kind === "font") curFont = objs[idx];
      } else if (fn === 0x01F0) { // DELETEOBJECT
        const idx = dv.getUint16(p, true);
        if (idx < objs.length) objs[idx] = null;
      } else if (fn === 0x0214) { curY = dv.getInt16(p, true); curX = dv.getInt16(p + 2, true); }
      else if (fn === 0x0213) {
        const ny = dv.getInt16(p, true), nx = dv.getInt16(p + 2, true);
        elems.push('<line x1="' + curX + '" y1="' + curY + '" x2="' + nx + '" y2="' + ny + '" stroke="' + curColor + '" stroke-width="' + Math.max(12, Math.round(extY / 45)) + '"/>');
        curX = nx; curY = ny;
      } else if (fn === 0x0325 || fn === 0x0324) { // POLYLINE / POLYGON
        const n = dv.getUint16(p, true);
        const pts = [];
        for (let i = 0; i < n && p + 2 + i * 4 + 4 <= pos + words * 2; i++) {
          pts.push(dv.getInt16(p + 2 + i * 4, true) + "," + dv.getInt16(p + 4 + i * 4, true));
        }
        if (pts.length) {
          const tag = fn === 0x0324 ? "polygon" : "polyline";
          elems.push('<' + tag + ' points="' + pts.join(" ") + '" fill="' + (fn === 0x0324 ? curColor : "none") + '" stroke="' + curColor + '" stroke-width="' + Math.max(12, Math.round(extY / 45)) + '"/>');
        }
      } else if (fn === 0x0A32) { // EXTTEXTOUT
        const y = dv.getInt16(p, true), x = dv.getInt16(p + 2, true);
        const len = dv.getUint16(p + 4, true), opts = dv.getUint16(p + 6, true);
        let sOff = p + 8 + ((opts & 0x06) ? 8 : 0);
        let txt = "";
        for (let i = 0; i < len && sOff + i < pos + words * 2; i++) txt += String.fromCharCode(u8[sOff + i]);
        if (txt.trim()) {
          const sty = (curFont.italic ? ' font-style="italic"' : '') + (curFont.bold ? ' font-weight="bold"' : '');
          elems.push('<text x="' + x + '" y="' + (y + Math.round(curFont.size * 0.8)) + '" font-family="' + escXml(curFont.name) + ',serif" font-size="' + curFont.size + '" fill="' + curColor + '"' + sty + '>' + escXml(txt) + '</text>');
        }
      }
      pos += words * 2;
    }
    if (!elems.length) return "";
    const pxH = Math.max(20, Math.min(84, Math.round((extY / Math.max(1, extX)) * 60 + 18)));
    const pxW = Math.max(18, Math.round(pxH * (extX / Math.max(1, extY))));
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + orgX + ' ' + orgY + ' ' + extX + ' ' + extY + '" width="' + pxW + '" height="' + pxH + '">' + elems.join("") + '</svg>';
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  } catch {
    return "";
  }
}