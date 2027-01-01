import { shieldMath, unshieldMath, sanitizeRichMathText, auditQuestionMath } from "./safe-math-renderer.js";
function sanitizeInlineMath(html) { return sanitizeRichMathText(html); }
import { convertOleToLatex, extractMtefFromWmf, convertWmfToSvgDataUrl } from "./mathtype-converter.js";
import { preNormalizeRawText, normalizeQuestionHeaderTagOrder } from "./exam-normalizer.js";
import { compressImageDataUrl } from "./img-compress.js";
/**
 * EduShield Assessment Suite - Bo doc ngan hang cau hoi da dinh dang (v4.2)
 * Ho tro:
 *  - Tep .docx (gach chan chu cai/dau cham/ca dong, to do RGB, highlight, OMML, LaTeX, anh,
 *               tu phan biet Bang du lieu <table> voi Bang dan phuong an A/B/C/D)
 *  - Tep .txt, .md, .json va dan truc tiep van ban/Markdown
 *  - Du phong doc dap an tu [HDG] (MC: "Dap an dung: C", TF: "a) ... la DUNG/SAI")
 *  - Tu tach nhan [NB..ST] o tung y a/b/c/d cua cau Dung/Sai & xoa sach dong "Dap an: [[...]]"
 */

export const LEVEL_META = {
  NB:   { label: "Nhận biết",    sec: 40,  group: "NB"  },
  TH:   { label: "Thông hiểu",   sec: 75,  group: "TH"  },
  VD:   { label: "Vận dụng",     sec: 150, group: "VD"  },
  VDC:  { label: "Vận dụng cao", sec: 240, group: "VDC" },
  PT:   { label: "Phân tích",    sec: 140, group: "VD"  },
  ToH:  { label: "Tổng hợp",     sec: 160, group: "VD"  },
  "ĐG": { label: "Đánh giá",     sec: 190, group: "VDC" },
  ST:   { label: "Sáng tạo",     sec: 240, group: "VDC" }
};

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

function escapeHtmlLite(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function childByLocal(node, name) {
  if (!node || !node.childNodes) return null;
  for (const c of node.childNodes) {
    if (c.nodeType === 1 && c.localName === name) return c;
  }
  return null;
}

function childrenByLocal(node, name) {
  const out = [];
  if (!node || !node.childNodes) return out;
  for (const c of node.childNodes) {
    if (c.nodeType === 1 && c.localName === name) out.push(c);
  }
  return out;
}

function getAttrLocal(node, name) {
  if (!node || !node.attributes) return "";
  for (const a of node.attributes) {
    if (a.localName === name) return a.value || "";
  }
  return "";
}

function isRedHex(hex) {
  if (!hex || !/^[0-9A-F]{6}$/i.test(hex)) return false;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return r >= 165 && g <= 95 && b <= 95;
}

function ommlToLatex(node) {
  if (!node) return "";
  if (node.nodeType === 3) return node.nodeValue || "";
  if (node.nodeType !== 1) return "";
  const ln = node.localName;

  if (ln === "t") return node.textContent || "";
  if (ln === "f") {
    const num = ommlToLatex(childByLocal(node, "num"));
    const den = ommlToLatex(childByLocal(node, "den"));
    return `\\frac{${num}}{${den}}`;
  }
  if (ln === "sSup") {
    const e = ommlToLatex(childByLocal(node, "e"));
    const sup = ommlToLatex(childByLocal(node, "sup"));
    return `{${e}}^{${sup}}`;
  }
  if (ln === "sSub") {
    const e = ommlToLatex(childByLocal(node, "e"));
    const sub = ommlToLatex(childByLocal(node, "sub"));
    return `{${e}}_{${sub}}`;
  }
  if (ln === "sSubSup") {
    const e = ommlToLatex(childByLocal(node, "e"));
    const sub = ommlToLatex(childByLocal(node, "sub"));
    const sup = ommlToLatex(childByLocal(node, "sup"));
    return `{${e}}_{${sub}}^{${sup}}`;
  }
  if (ln === "rad") {
    const deg = ommlToLatex(childByLocal(node, "deg")).trim();
    const e = ommlToLatex(childByLocal(node, "e"));
    return deg ? `\\sqrt[${deg}]{${e}}` : `\\sqrt{${e}}`;
  }
  if (ln === "d") {
    const pr = childByLocal(node, "dPr");
    const beg = pr ? (getAttrLocal(childByLocal(pr, "begChr"), "val") || "(") : "(";
    const end = pr ? (getAttrLocal(childByLocal(pr, "endChr"), "val") || ")") : ")";
    const inner = childrenByLocal(node, "e").map(ommlToLatex).join(", ");
    const lb = beg === "{" ? "\\{" : beg;
    const rb = end === "}" ? "\\}" : end;
    return `\\left${lb}${inner}\\right${rb}`;
  }
  if (ln === "nary") {
    const pr = childByLocal(node, "naryPr");
    const chr = pr ? (getAttrLocal(childByLocal(pr, "chr"), "val") || "\\sum") : "\\sum";
    const sub = ommlToLatex(childByLocal(node, "sub")).trim();
    const sup = ommlToLatex(childByLocal(node, "sup")).trim();
    const e = ommlToLatex(childByLocal(node, "e"));
    return `${chr}${sub ? `_{${sub}}` : ""}${sup ? `^{${sup}}` : ""} ${e}`;
  }
  if (ln === "bar") return `\\overline{${ommlToLatex(childByLocal(node, "e"))}}`;
  if (ln === "acc") {
    const pr = childByLocal(node, "accPr");
    const chr = pr ? getAttrLocal(childByLocal(pr, "chr"), "val") : "";
    const e = ommlToLatex(childByLocal(node, "e"));
    if (chr === "\u20D7" || chr === "→") return `\\overrightarrow{${e}}`;
    return `\\widehat{${e}}`;
  }
  if (ln === "rPr" || ln === "fPr" || ln === "dPr" || ln === "radPr" || ln === "ctrlPr") return "";

  let res = "";
  for (const c of node.childNodes) res += ommlToLatex(c);
  return res;
}

function findBlipEmbed(node) {
  if (!node || node.nodeType !== 1) return "";
  if (node.localName === "blip") {
    const id = getAttrLocal(node, "embed");
    if (id) return id;
  }
  if (node.localName === "imagedata") {
    const id = getAttrLocal(node, "id");
    if (id) return id;
  }
  for (const c of node.childNodes) {
    const found = findBlipEmbed(c);
    if (found) return found;
  }
  return "";
}

function hasOleObject(node) {
  if (!node || node.nodeType !== 1) return false;
  if (node.localName === "object" || node.localName === "OLEObject") return true;
  for (const c of node.childNodes) {
    if (hasOleObject(c)) return true;
  }
  return false;
}

function findOleRelId(node) {
  const stack = [node];
  while (stack.length) {
    const cur = stack.pop();
    if (!cur || cur.nodeType !== 1) continue;
    if (cur.localName === "OLEObject") {
      for (const attr of Array.from(cur.attributes || [])) {
        if (attr.localName === "id" && attr.value) return attr.value;
      }
    }
    for (const ch of Array.from(cur.childNodes || [])) stack.push(ch);
  }
  return "";
}

function findAnyImgRelId(node) {
  const viaBlip = findBlipEmbed(node);
  if (viaBlip) return viaBlip;
  const stack = [node];
  while (stack.length) {
    const cur = stack.pop();
    if (!cur || cur.nodeType !== 1) continue;
    const ln = cur.localName;
    if (ln === "imagedata" || ln === "blip") {
      for (const attr of Array.from(cur.attributes || [])) {
        if (attr.localName === "id" || attr.localName === "embed" || attr.localName === "relid") {
          if (attr.value) return attr.value;
        }
      }
    }
    for (const ch of Array.from(cur.childNodes || [])) stack.push(ch);
  }
  return "";
}

function renderParagraph(pNode, mediaMap, flags) {
  let out = "";
  for (const child of pNode.childNodes) {
    if (child.nodeType !== 1) continue;
    const ln = child.localName;
    if (ln === "oMath" || ln === "oMathPara") {
      const tex = ommlToLatex(child).trim();
      if (tex) out += " $" + tex + "$ ";
      continue;
    }
    if (ln === "AlternateContent") {
      const choice = childByLocal(child, "Choice");
      const fb = childByLocal(child, "Fallback");
      const t1 = choice ? renderParagraph(choice, mediaMap, flags) : "";
      out += t1 || (fb ? renderParagraph(fb, mediaMap, flags) : "");
      continue;
    }
    if (ln === "sdt") {
      const sc = childByLocal(child, "sdtContent");
      if (sc) out += renderParagraph(sc, mediaMap, flags);
      continue;
    }
    if (ln === "hyperlink" || ln === "ins" || ln === "smartTag" || ln === "fldSimple" || ln === "sdtContent") {
      out += renderParagraph(child, mediaMap, flags);
      continue;
    }
    if (ln === "r") {
      // flags.hasOle chi bat neu khong convert duoc sang LaTeX/SVG
      const rPr = childByLocal(child, "rPr");
      const uNode = rPr ? childByLocal(rPr, "u") : null;
      const isUnderlined = Boolean(uNode && getAttrLocal(uNode, "val") !== "none");
      const bNode = rPr ? childByLocal(rPr, "b") : null;
      const isBold = Boolean(bNode && getAttrLocal(bNode, "val") !== "0" && getAttrLocal(bNode, "val") !== "false");
      const colorNode = rPr ? childByLocal(rPr, "color") : null;
      const colorVal = colorNode ? getAttrLocal(colorNode, "val").toUpperCase() : "";
      const hlNode = rPr ? childByLocal(rPr, "highlight") : null;
      const hlVal = hlNode ? getAttrLocal(hlNode, "val").toLowerCase() : "";
      const isHighlight = Boolean(hlVal && hlVal !== "none" && hlVal !== "white");
      const isMarked = isUnderlined || isRedHex(colorVal) || isHighlight;

      let rText = "";
      for (const rc of child.childNodes) {
        if (rc.nodeType !== 1) continue;
        const rln = rc.localName;
        if (rln === "t") rText += escapeHtmlLite(rc.textContent || "");
        else if (rln === "tab") rText += "\t";
        else if (rln === "br" || rln === "cr") rText += "<br/>";
        else if (rln === "oMath" || rln === "oMathPara") {
          const tex = ommlToLatex(rc).trim();
          if (tex) rText += " $" + tex + "$ ";
        } else if (rln === "drawing" || rln === "pict" || rln === "object") {
          const oleId = rln === "object" ? findOleRelId(rc) : "";
          const oleTex = oleId ? mediaMap["ole:" + oleId] : "";
          if (oleTex) {
            rText += "$" + oleTex + "$";
          } else {
            const rid = findAnyImgRelId(rc);
            const mv = rid ? mediaMap[rid] : "";
            if (mv && mv.startsWith("__MT_TEX__:")) {
              rText += "$" + mv.slice(11) + "$";
            } else if (mv && mv !== "__WMF__") {
              const cls = rln === "object" ? 'class="es-q-img" style="display:inline;vertical-align:middle;max-height:2.4em"' : 'class="es-q-img"';
              rText += '<img ' + cls + ' src="' + mv + '" alt="Cong thuc" />';
            } else if (rln === "object" || mv === "__WMF__") {
              flags.hasOle = true;
              rText += ' <span class="badge badge-danger" style="font-size:11px">[MathType chưa chuyển được]</span> ';
            }
          }
        }
      }
      if (!rText) continue;
      if (isBold) rText = "<b>" + rText + "</b>";
      if (isMarked) rText = "[[U]]" + rText + "[[/U]]";
      out += rText;
    }
  }
  return out
    .replace(/\[\[\/U\]\]\[\[U\]\]/g, "")
    .replace(/<\/b><b>/g, "")
    .replace(/[ ]{2,}/g, " ")
    .trim();
}

const OPTION_CELL_RE = /^(?:<b>|\[\[U\]\]|\s)*[*#]?(?:<b>|\[\[U\]\]|\s)*(?:[A-D]|[a-d])(?:<\/b>|\[\[\/U\]\]|\s)*[.)]/;

function extractTableNode(tblNode, mediaMap, flags) {
  const rows = childrenByLocal(tblNode, "tr");
  if (!rows.length) return { kind: "empty", lines: [], html: "" };

  const cellTexts = [];
  const rowMatrix = [];
  rows.forEach(tr => {
    const rowCells = [];
    childrenByLocal(tr, "tc").forEach(tc => {
      const tcPr = childByLocal(tc, "tcPr");
      const gsNode = tcPr ? childByLocal(tcPr, "gridSpan") : null;
      const colspan = gsNode ? parseInt(getAttrLocal(gsNode, "val") || "1", 10) : 1;
      const ps = childrenByLocal(tc, "p").map(p => renderParagraph(p, mediaMap, flags)).filter(Boolean);
      const joined = ps.join("<br/>").trim();
      rowCells.push({ html: joined, colspan });
      if (joined) cellTexts.push(joined);
    });
    rowMatrix.push(rowCells);
  });

  // Phan biet Bang dan phuong an A/B/C/D vs Bang so lieu thong ke
  const optMatches = cellTexts.filter(c => OPTION_CELL_RE.test(c));
  if (optMatches.length >= 2 && optMatches.length >= Math.ceil(cellTexts.length * 0.6)) {
    return { kind: "options", lines: cellTexts, html: "" };
  }

  let html = '<table class="es-word-table"><tbody>';
  rowMatrix.forEach((cells, rIdx) => {
    html += "<tr>";
    cells.forEach(c => {
      const cleanCell = c.html.replace(/\[\[\/?U\]\]/g, "");
      const tag = rIdx === 0 ? "th" : "td";
      const spanAttr = c.colspan > 1 ? ` colspan="${c.colspan}"` : "";
      html += `<${tag}${spanAttr}>${cleanCell || "&nbsp;"}</${tag}>`;
    });
    html += "</tr>";
  });
  html += "</tbody></table>";
  return { kind: "table", lines: [], html };
}

function stripUMarkers(s) {
  return String(s ?? "").replace(/\[\[\/?U\]\]/g, "").trim();
}

function stripAllHtml(s) {
  return stripUMarkers(s).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function resolveLevel(q, fallbackPolicy = "auto") {
  if (q.raw_level && LEVEL_META[q.raw_level]) {
    const m = LEVEL_META[q.raw_level];
    return { level: m.group, raw_level: q.raw_level, level_source: "explicit", time_budget_sec: m.sec };
  }
  if (fallbackPolicy && LEVEL_META[fallbackPolicy]) {
    const m = LEVEL_META[fallbackPolicy];
    return { level: m.group, raw_level: fallbackPolicy, level_source: "fallback", time_budget_sec: m.sec };
  }
  const plain = stripAllHtml(q.stem_html);
  const mathCount = (plain.match(/\$|\\\(/g) || []).length / 2;
  let est = "TH";
  if (q.type === "mc" && plain.length < 110 && mathCount <= 1 && !q.hdg) est = "NB";
  else if (q.type === "tf" || q.type === "short" || mathCount >= 3 || plain.length > 220) est = "VD";
  if (plain.length > 360 || /chứng minh|tìm giá trị lớn nhất|tìm giá trị nhỏ nhất|min|max/i.test(plain)) est = "VDC";
  const m = LEVEL_META[est];
  return { level: m.group, raw_level: est, level_source: "auto", time_budget_sec: m.sec };
}

async function buildReverseCheck(q) {
  if (!q.hdg || stripAllHtml(q.hdg).length < 12) return null;
  const cleanHdg = stripAllHtml(q.hdg);
  const steps = cleanHdg.split(/(?:\.\s+|\n|;|⇒|=>)/).map(s => s.trim()).filter(s => s.length >= 8);
  const rawStep = steps[0] || cleanHdg;
  let keyStep = rawStep.slice(0, 160);
  const cntDol = s => (s.replace(/\\\$/g, "").match(/\$/g) || []).length;
  if (cntDol(keyStep) % 2 !== 0) {
    const nextClose = rawStep.indexOf("$", keyStep.length);
    if (nextClose > 0 && nextClose <= 280) {
      keyStep = rawStep.slice(0, nextClose + 1);
    } else {
      const lastOpen = keyStep.lastIndexOf("$");
      if (lastOpen > 10) keyStep = keyStep.slice(0, lastOpen).trim();
    }
  }
  const distractors = [
    "Áp dụng trực tiếp công thức nghịch đảo không cần kiểm tra điều kiện",
    "Thay ngẫu nhiên một giá trị đặc biệt mà bỏ qua giả thiết của đề bài",
    "Đổi dấu toàn bộ các hạng tử ở hai vế mà không biến đổi tương đương"
  ];
  const opts = [keyStep, ...distractors];
  const seed = (q.num || 1) % 4;
  const rotated = opts.map((_, i) => opts[(i + seed) % 4]);
  const correctIdx = rotated.indexOf(keyStep);
  const hash = await sha256Hex(`${q.num || 0}:${correctIdx}:${keyStep}`);
  return {
    prompt: "Để giải đúng câu vừa làm, bước suy luận / căn cứ chính xác nhất là:",
    options: rotated,
    correct_index: correctIdx,
    answer_hash: hash
  };
}

// Chuan hoa ket qua tach MC (uu tien tung dong -> sau do moi tach cung dong)
function parseMcOptionsFromLines(mcRawPieces) {
  const combined = mcRawPieces.join("\n");
  const lineStartRe = /(?:^|\n)((?:<b>|\[\[U\]\]|\s)*)([*#])?((?:<b>|\[\[U\]\]|\s)*)([A-D])((?:<\/b>|\[\[\/U\]\]|\s)*)[.):]((?:<\/b>|\[\[\/U\]\])*)\s*/g;
  const inlineRe    = /(?:^|[\n\t]|\s+)((?:<b>|\[\[U\]\]|\s)*)([*#])?((?:<b>|\[\[U\]\]|\s)*)([A-D])((?:<\/b>|\[\[\/U\]\]|\s)*)[.)]((?:<\/b>|\[\[\/U\]\])*)\s+/g;

  let rawMatches = [...combined.matchAll(lineStartRe)];
  if (rawMatches.length < 2) {
    rawMatches = [...combined.matchAll(inlineRe)];
  }
  // Loc theo thu tu chu cai A -> B -> C -> D de khong nhan nham diem hinh hoc (VD: "tai A.")
  const valid = [];
  let lastCode = 64;
  for (const m of rawMatches) {
    const code = m[4].charCodeAt(0);
    if (code > lastCode) {
      valid.push(m);
      lastCode = code;
    }
  }
  if (valid.length < 2) return { options: [], correctIdx: -1, pinned: [], letters: [] };

  const options = [];
  const letters = [];
  const pinned = [];
  let correctIdx = -1;
  const boldFlags = [];
  const starFlags = [];

  for (let i = 0; i < valid.length; i++) {
    const cur = valid[i];
    const next = valid[i + 1];
    const start = cur.index + cur[0].length;
    const end = next ? next.index : combined.length;
    const rawBody = combined.slice(start, end).trim();
    const pre = (cur[1] || "") + (cur[3] || "");
    const post = (cur[5] || "") + (cur[6] || "");
    const hasMark = pre.includes("[[U]]") || post.includes("[[/U]]") || rawBody.startsWith("[[U]]");
    const isBoldLbl = pre.includes("<b>") || post.includes("</b>");
    const pinSym = cur[2] || "";

    if (hasMark && correctIdx < 0) correctIdx = options.length;
    if (pinSym === "#") pinned.push(options.length);
    starFlags.push(pinSym === "*");
    boldFlags.push(isBoldLbl);
    letters.push(cur[4]);
    options.push(stripUMarkers(rawBody.replace(/\t+/g, " ").trim()));
  }

  // Du phong: neu khong co [[U]], kiem tra xem co dung 1 phuong an gan dau * (kieu Markdown *C.) hay khong
  if (correctIdx < 0) {
    const starIdxs = starFlags.map((v, i) => v ? i : -1).filter(i => i >= 0);
    if (starIdxs.length === 1) correctIdx = starIdxs[0];
    else starIdxs.forEach(i => pinned.push(i));
  }
  // Du phong 2: neu chi co dung 1 chu cai duoc in dam duy nhat (Markdown **C.**)
  if (correctIdx < 0) {
    const boldIdxs = boldFlags.map((v, i) => v ? i : -1).filter(i => i >= 0);
    if (boldIdxs.length === 1) correctIdx = boldIdxs[0];
  }

  return { options: Array.isArray(options) ? options.map(sanitizeInlineMath) : options, correctIdx, pinned, letters };
}

function detectMcFromHdg(hdgText, letters) {
  const plain = stripAllHtml(hdgText);
  if (!plain) return -1;
  const m = plain.match(/(?:Đáp án(?:\s+đúng)?|Chọn(?:\s+đáp\s+án)?|ĐA)\s*[:.]?\s*([A-D])\b/i);
  if (!m) return -1;
  const target = m[1].toUpperCase();
  const idx = (letters || ["A", "B", "C", "D"]).indexOf(target);
  return idx >= 0 ? idx : (target.charCodeAt(0) - 65);
}

function detectTfFromHdg(hdgText, tfKeys) {
  const plain = stripAllHtml(hdgText);
  if (!plain) return null;
  const out = [];
  let foundAny = false;
  for (const k of tfKeys) {
    const re = new RegExp(`(?:^|\\s)${k}\\s*[.):-][^\\n]{0,260}?\\b(ĐÚNG|SAI)\\b`, "i");
    const m = plain.match(re);
    if (m) {
      foundAny = true;
      out.push(m[1].toUpperCase() === "ĐÚNG");
    } else {
      out.push(false);
    }
  }
  return foundAny ? out : null;
}

async function finalizeQuestion(block, idx, fallbackPolicy) {
  const rawLines = block.lines;
  const firstRaw = rawLines[0] || "";
  const qNumMatch = firstRaw.match(/^(?:<b>|\[\[U\]\]|\s)*(?:Câu|Bài|Question)\s*(\d+)\s*[:.)]\s*/i);
  const num = qNumMatch ? parseInt(qNumMatch[1], 10) : (idx + 1);

  let joined = rawLines.join("\n");
  joined = joined.replace(/^(?:<b>|\[\[U\]\]|\s)*(?:Câu|Bài|Question)\s*\d+\s*[:.)]\s*(?:<\/b>|\[\[\/U\]\])*/i, "");
  /*V49_SHIELD_START*/
  const __sh = shieldMath(joined);
  joined = __sh.text;

  // Tach [HDG] / Loi giai
  let hdg = "";
  /*V481_HDG_SPLIT*/
  const hdgMarkerRe = /(?:(?:^|\n)\s*|\s+|(?<=[.!?;:)\]}>$⟫]))(?:<(?:b|strong|i|em|u)>|\[\[U\]\]|\s)*(?:\[\s*HDG\s*\]|(?:Hướng\s+dẫn\s+giải|Lời\s+giải|Giải\s+thích|HDG)(?:\s+(?:chi\s+tiết|ngắn\s+gọn|gợi\s+ý|nhanh))?(?:<\/(?:b|strong|i|em|u)>|\[\[\/U\]\]|\s)*:)(?:<\/(?:b|strong|i|em|u)>|\[\[\/U\]\]|\s)*/i;
  const hdgMatch = joined.match(hdgMarkerRe);
  if (hdgMatch && hdgMatch.index >= 0) {
    hdg = joined.slice(hdgMatch.index + hdgMatch[0].length).trim();
    joined = joined.slice(0, hdgMatch.index).replace(/(?:<br\s*\/?>|\s)+$/i, "").trim();
  }

  // Tach nhan muc do o dau cau (truoc khi dung a) b) c) d) de khong an nhan cua y phu)
  let rawLevel = "";
  const firstLineEnd = joined.indexOf("\n");
  const headSlice = firstLineEnd >= 0 ? joined.slice(0, firstLineEnd) : joined;
  const lvMatch = headSlice.match(/\[(NB|TH|VD|VDC|PT|ToH|ĐG|ST)\]/i);
  if (lvMatch) {
    const upper = lvMatch[1].toUpperCase();
    rawLevel = upper === "TOH" ? "ToH" : (upper === "ĐG" ? "ĐG" : upper);
    joined = joined.replace(lvMatch[0], "").trim();
  }

  // Kiem tra the [TF] / [TLN] / [MC]
  const hasExplicitTf = /\[TF\]|\[ĐS\]/i.test(headSlice);
  joined = joined.replace(/\[TF\]|\[ĐS\]|\[TLN\]|\[MC\]/gi, "").trim();

  // Tim dap an dien ngan "Dap an: [[ 10000 ]]" hoac "[[ 10000 ]]" hoac "Dap an: 10000"
  let shortKey = "";
  const fullShortRe = /(?:^|\n)\s*(?:<b>)?(?:Đáp án|Đáp số|KQ|Key)\s*[:.]\s*(?:<\/b>)?\s*\[\[(?!\/?U\]\])([^\]]+)\]\]\s*/i;
  const mFullShort = joined.match(fullShortRe);
  if (mFullShort) {
    shortKey = stripAllHtml(mFullShort[1]);
    joined = joined.replace(mFullShort[0], "\n").trim();
  } else {
    const shortBracket = joined.match(/\[\[(?!\/?U\]\])([^\]]+)\]\]/);
    if (shortBracket) {
      shortKey = stripAllHtml(shortBracket[1]);
      joined = joined.replace(shortBracket[0], "").trim();
      joined = joined.replace(/(?:^|\n)\s*(?:<b>)?(?:Đáp án|Đáp số|KQ)\s*[:.]?\s*(?:<\/b>)?\s*(?=\n|$)/gi, "").trim();
    }
  }
  const shortLine = joined.match(/(?:^|\n)\s*(?:<b>)?(?:Đáp án(?:\s+đúng)?|Đáp số|KQ)\s*[:.]\s*(?:<\/b>)?\s*([^\n]+)/i);
  let inlineAnswerHint = "";
  if (shortLine) {
    inlineAnswerHint = stripAllHtml(shortLine[1]);
    joined = joined.replace(shortLine[0], "").trim();
  }

  const lines = joined.split("\n").map(l => l.trim()).filter(Boolean);

  // 1) Thu tach Dung/Sai (ho tro [[U]]a[[/U]]), <b>a</b>), a., a) [NB] ..., (Đ)/(S))
  const tfLineRe = /^((?:<b>|\[\[U\]\]|\s)*)([a-d])((?:<\/b>|\[\[\/U\]\]|\s)*)[.)]+(?:\s*\.)?((?:<\/b>|\[\[\/U\]\])*)\s*(.+)$/;
  const tfItems = [];
  const tfStemLines = [];
  let inTf = false;
  for (const ln of lines) {
    const m = ln.match(tfLineRe);
    if (m) {
      inTf = true;
      const prefix = (m[1] || "") + (m[3] || "") + (m[4] || "");
      let text = m[5].replace(/^\s*[.)]+\s*/, "");
      // Tach the muc do phu o tung y a) [NB] ...
      let subLevel = "";
      const subLvM = text.match(/^\s*\[(NB|TH|VD|VDC|PT|ToH|ĐG|ST)\]\s*/i);
      if (subLvM) {
        subLevel = subLvM[1].toUpperCase();
        text = text.slice(subLvM[0].length);
      }
      const hasRightMark = /\(Đ\)|\[Đ\]|→\s*Đúng|\(Đúng\)|\[Đúng\]/i.test(text);
      const hasWrongMark = /\(S\)|\[S\]|→\s*Sai|\(Sai\)|\[Sai\]/i.test(text);
      text = text.replace(/\s*(?:\(Đ\)|\(S\)|\[Đ\]|\[S\]|\(Đúng\)|\(Sai\)|\[Đúng\]|\[Sai\]|→\s*Đúng|→\s*Sai)\s*$/i, "");
      const hasUnderline = prefix.includes("[[U]]") || text.startsWith("[[U]]");
      const isTrue = hasRightMark ? true : (hasWrongMark ? false : hasUnderline);
      tfItems.push({ key: m[2].toLowerCase(), sub_level: subLevel, text: stripUMarkers(text), is_true: isTrue });
    } else if (!inTf) {
      tfStemLines.push(ln);
    } else if (tfItems.length) {
      tfItems[tfItems.length - 1].text += "<br/>" + stripUMarkers(ln);
    }
  }

  // 2) Thu tach MC (A. B. C. D.)
  const mcStartRe = /^(?:<b>|\[\[U\]\]|\s)*[*#]?(?:<b>|\[\[U\]\]|\s)*[A-D](?:<\/b>|\[\[\/U\]\]|\s)*[.):]/;
  const stemLinesMc = [];
  const mcRawPieces = [];
  let seenMc = false;
  for (const ln of lines) {
    if (mcStartRe.test(ln)) {
      seenMc = true;
      mcRawPieces.push(ln);
    } else if (!seenMc) {
      stemLinesMc.push(ln);
    } else {
      mcRawPieces[mcRawPieces.length - 1] += " " + ln;
    }
  }

  const mcParsed = (!hasExplicitTf && mcRawPieces.length > 0)
    ? parseMcOptionsFromLines(mcRawPieces)
    : { options: [], correctIdx: -1, pinned: [], letters: [] };

  let type = "mc";
  let stemHtml = "";
  let options = [];
  let mcCorrect = mcParsed.correctIdx;
  let mcPinned = mcParsed.pinned;
  let tfStatements = [];
  let tfAnswers = [];
  let essayRubric = "";
  const hasExplicitEssay = /\[\s*(?:TL|Tự\s*luận|TU\s*LUAN|ESSAY)\s*\]/i.test(stripAllHtml(stripUMarkers(lines.join(" "))));

  /*V47_ESSAY_FIRST*/
  if (hasExplicitEssay) {
    type = "essay";
    stemHtml = stripUMarkers(lines.join("<br/>"))
      .replace(/(?:<\/?b>|\s)*\[\s*(?:TL|Tự\s*luận|TU\s*LUAN|ESSAY)\s*\](?:<\/?b>|\s)*/gi, " ")
      .replace(/^\s*<br\s*\/?>\s*/i, "")
      .trim();
    essayRubric = hdg || inlineAnswerHint || "";
  } else if (hasExplicitTf || (tfItems.length >= 2 && mcParsed.options.length < 2)) {
    type = "tf";
    stemHtml = stripUMarkers(tfStemLines.join("<br/>"));
    tfStatements = tfItems.map(it => ({ key: it.key, sub_level: it.sub_level, html: it.text }));
    tfAnswers = tfItems.map(it => Boolean(it.is_true));
    // Du phong doc Dung/Sai tu [HDG] neu chua gach chan hoac gan (Đ)/(S)
    if (tfAnswers.every(v => v === false)) {
      const fromHdg = detectTfFromHdg(hdg, tfItems.map(it => it.key));
      if (fromHdg) tfAnswers = fromHdg;
    }
  } else if (mcParsed.options.length >= 2) {
    type = "mc";
    stemHtml = stripUMarkers(stemLinesMc.join("<br/>"));
    options = mcParsed.options;
    // Du phong doc dap an MC tu dong "Dap an: C" hoac [HDG]
    if (mcCorrect < 0 && inlineAnswerHint) {
      const mIn = inlineAnswerHint.match(/^([A-D])\b/i);
      if (mIn) mcCorrect = mcParsed.letters.indexOf(mIn[1].toUpperCase());
    }
    if (mcCorrect < 0 && hdg) {
      mcCorrect = detectMcFromHdg(hdg, mcParsed.letters);
    }
  } else {
    type = "short";
    stemHtml = stripUMarkers(lines.join("<br/>"));
    if (!shortKey && inlineAnswerHint) shortKey = inlineAnswerHint;
    if (!shortKey && hdg) {
      const mS = stripAllHtml(hdg).match(/(?:Đáp án(?:\s+đúng)?|Đáp số|KQ)\s*[:.]\s*([^\n.;]+)/i);
      if (mS) shortKey = mS[1].trim();
    }
  }

  // Kiem dinh chat luong cau hoi
  const errors = [];
  const warnings = [];
  if (!stripAllHtml(stemHtml) && !stemHtml.includes("<img") && !stemHtml.includes("<table")) {
    errors.push("Nội dung đề câu hỏi bị trống.");
  }
  if (type === "mc") {
    if (options.length < 2) errors.push("Trắc nghiệm có ít hơn 2 phương án.");
    if (mcCorrect < 0) errors.push("Chưa xác định được đáp án đúng (gạch chân/tô đỏ chữ cái A–D, hoặc ghi 'Đáp án đúng: X' trong [HDG]).");
  } else if (type === "tf") {
    if (tfStatements.length !== 4) warnings.push(`Câu Đúng/Sai hiện có ${tfStatements.length} ý (chuẩn GDPT 2018 là 4 ý a–d).`);
  } else if (type === "essay") {
    if (!essayRubric && !hdg) warnings.push("Câu Tự luận chưa có Hướng dẫn chấm [HDG].");
  } else if (type === "short") {
    if (!shortKey) errors.push("Câu Điền ngắn chưa có đáp án (dùng [[đáp án]] hoặc dòng Đáp án: ...).");
  }
  if (block.hasOle) warnings.push("Có đối tượng MathType cũ (OLE) — nên dùng Toggle TeX trong Word để hiển thị KaTeX sắc nét.");

  /*V49_UNSHIELD_END*/
  const __un = s => sanitizeRichMathText(unshieldMath(s, __sh.tokens));
  const __stemFinal = __un(stemHtml);
  const __optsFinal = Array.isArray(options) ? options.map(__un) : options;
  const __tfFinal = Array.isArray(tfStatements) ? tfStatements.map(x => ({ ...x, html: __un(x.html || "") })) : tfStatements;
  const __hdgFinal = __un(stripUMarkers(hdg));
  const __rubricFinal = type === "essay" ? __un(stripUMarkers(essayRubric || hdg || "")) : "";
  const __shortFinal = shortKey ? unshieldMath(shortKey, __sh.tokens) : "";
  const __audit49 = auditQuestionMath({
    type,
    stem_html: __stemFinal,
    options: __optsFinal,
    tf_statements: __tfFinal,
    hdg: __hdgFinal,
    essay_rubric: __rubricFinal
  });

  const baseQ = {
    num,
    type,
    stem_html: __stemFinal,
    options: __optsFinal,
    correct_index: mcCorrect,
    pinned_indices: mcPinned,
    tf_statements: __tfFinal,
    tf_answers: tfAnswers,
    short_answer: __shortFinal,
    essay_rubric: __rubricFinal,
    hdg: __hdgFinal,
    raw_level: rawLevel,
    needs_review: __audit49.needs_review,
    review_issues: __audit49.issues,
    errors,
    warnings
  };

  const lv = resolveLevel(baseQ, fallbackPolicy);
  baseQ.level = lv.level;
  baseQ.raw_level = lv.raw_level;
  baseQ.level_source = lv.level_source;
  baseQ.time_budget_sec = lv.time_budget_sec;
  baseQ.reverse_check = await buildReverseCheck(baseQ);

  return baseQ;
}

function buildSummary(questions) {
  return {
    total: questions.length,
    mc: questions.filter(q => q.type === "mc").length,
    tf: questions.filter(q => q.type === "tf").length,
    short: questions.filter(q => q.type === "short").length,
    essay: questions.filter(q => q.type === "essay").length,
    errorCount: questions.filter(q => q.errors.length > 0).length,
    autoLevelCount: questions.filter(q => q.level_source !== "explicit").length,
    reverseCount: questions.filter(q => Boolean(q.reverse_check)).length
  };
}

export async function parseRawText(rawText, fileName = "VanBan_DanTrucTiep.txt", fallbackPolicy = "auto") {
  let text = preNormalizeRawText(String(rawText ?? ""));
  // Chuyen cu phap Markdown/HTML danh dau dap an sang [[U]]...[[/U]]
  text = text
    .replace(/<u>([\s\S]*?)<\/u>/gi, "[[U]]$1[[/U]]")
    .replace(/__([^_\n]+)__/g, "[[U]]$1[[/U]]")
    .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");

  const qStartRe = /^(?:<b>|\[\[U\]\]|\s)*(?:Câu|Bài|Question)\s*\d+\s*[:.)]/i;
  const blocks = [];
  let current = null;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (qStartRe.test(line)) {
      if (current) blocks.push(current);
      current = { lines: [line], hasOle: false };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) blocks.push(current);

  const questions = [];
  for (let i = 0; i < blocks.length; i++) {
    questions.push(await finalizeQuestion(blocks[i], i, fallbackPolicy));
  }
  return { fileName, questions, summary: buildSummary(questions) };
}

async function inflateRawNative(u8) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Trình duyệt không hỗ trợ giải nén tệp .docx (cần Chrome/Edge mới).");
  }
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  writer.write(u8);
  writer.close();
  const out = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(out);
}

function uint8ToBase64Native(u8) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  }
  if (typeof btoa === "function") return btoa(bin);
  if (typeof Buffer !== "undefined") return Buffer.from(u8).toString("base64");
  return "";
}

export async function loadDocxZipFallback(arrayBuf) {
  const buf = new Uint8Array(arrayBuf);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = Math.max(0, buf.length - 65557); i <= buf.length - 22; i++) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Tệp không phải định dạng Word (.docx) hợp lệ.");
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder("utf-8");
  const entries = new Map();
  let ptr = cdOffset;
  const end = cdOffset + cdSize;
  while (ptr < end && ptr + 46 <= buf.length) {
    if (dv.getUint32(ptr, true) !== 0x02014b50) break;
    const compMethod = dv.getUint16(ptr + 10, true);
    const compSize = dv.getUint32(ptr + 20, true);
    const nameLen = dv.getUint16(ptr + 28, true);
    const extraLen = dv.getUint16(ptr + 30, true);
    const commentLen = dv.getUint16(ptr + 32, true);
    const localOff = dv.getUint32(ptr + 42, true);
    const name = dec.decode(buf.subarray(ptr + 46, ptr + 46 + nameLen)).replace(/^\/+/, "");
    entries.set(name, { compMethod, compSize, localOff });
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  const cache = new Map();
  async function readEntryBytes(name) {
    if (cache.has(name)) return cache.get(name);
    const e = entries.get(name);
    if (!e) return null;
    const lNameLen = dv.getUint16(e.localOff + 26, true);
    const lExtraLen = dv.getUint16(e.localOff + 28, true);
    const dataStart = e.localOff + 30 + lNameLen + lExtraLen;
    const slice = buf.subarray(dataStart, dataStart + e.compSize);
    let raw;
    if (e.compMethod === 0) raw = new Uint8Array(slice);
    else if (e.compMethod === 8) raw = await inflateRawNative(slice);
    else throw new Error("Phương thức nén ZIP (" + e.compMethod + ") không được hỗ trợ.");
    cache.set(name, raw);
    return raw;
  }
  return {
    file(filePath) {
      const clean = String(filePath || "").replace(/^\/+/, "");
      if (!entries.has(clean)) return null;
      return {
        async async(type) {
          const bytes = await readEntryBytes(clean);
          if (!bytes) return null;
          if (type === "string") return dec.decode(bytes);
          if (type === "uint8array") return bytes;
          if (type === "base64") return uint8ToBase64Native(bytes);
          if (type === "arraybuffer") return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          return bytes;
        }
      };
    }
  };
}

export async function parseDocxFile(file, fallbackPolicy = "auto") {
  const arrayBuf = await file.arrayBuffer();
  const zip = (typeof window !== "undefined" && window.JSZip)
    ? await window.JSZip.loadAsync(arrayBuf)
    : await loadDocxZipFallback(arrayBuf);

  const docFile = zip.file("word/document.xml");
  if (!docFile) throw new Error("Tệp không phải định dạng Word (.docx) hợp lệ.");

  const mediaMap = {};
  let autoMtLatexCnt = 0, autoMtSvgCnt = 0;
  const relsFile = zip.file("word/_rels/document.xml.rels");
  if (relsFile) {
    const relsXml = await relsFile.async("string");
    const relsDoc = new DOMParser().parseFromString(relsXml, "application/xml");
    const rels = relsDoc.getElementsByTagName("Relationship");
    for (const r of rels) {
      const id = r.getAttribute("Id");
      const target = r.getAttribute("Target") || "";
      if (id && target.includes("media/")) {
        const cleanPath = target.startsWith("word/") ? target : ("word/" + target.replace(/^\/+/, ""));
        const mf = zip.file(cleanPath);
        if (mf) {
          const ext = cleanPath.split(".").pop().toLowerCase();
          if (ext === "wmf" || ext === "emf") {
            const wmfBytes = await mf.async("uint8array");
            const fromEsc = ext === "wmf" ? extractMtefFromWmf(wmfBytes) : "";
            if (fromEsc) { mediaMap[id] = "__MT_TEX__:" + fromEsc; autoMtLatexCnt++; }
            else {
              const svgUrl = ext === "wmf" ? convertWmfToSvgDataUrl(wmfBytes) : "";
              mediaMap[id] = svgUrl || "__WMF__";
              if (svgUrl) autoMtSvgCnt++;
            }
            continue;
          }
          const mime = ext === "png" ? "image/png" : (ext === "gif" ? "image/gif" : (ext === "svg" ? "image/svg+xml" : "image/jpeg"));
          const b64 = await mf.async("base64");
          const rawImgUrl = `data:${mime};base64,${b64}`;
          mediaMap[id] = (mime === "image/svg+xml" || mime === "image/gif") ? rawImgUrl : await compressImageDataUrl(rawImgUrl, 1100, 0.82);
        }
      }
    }
  }

  if (relsFile) {
    const relsXml2 = await relsFile.async("string");
    const relsDoc2 = new DOMParser().parseFromString(relsXml2, "application/xml");
    const rels2 = relsDoc2.getElementsByTagName("Relationship");
    for (const r of rels2) {
      const id = r.getAttribute("Id");
      const target = r.getAttribute("Target") || "";
      if (id && target.includes("embeddings/") && target.toLowerCase().endsWith(".bin")) {
        const cleanPath = target.startsWith("word/") ? target : ("word/" + target.replace(/^\/+/, ""));
        const ef = zip.file(cleanPath);
        if (ef) {
          const binBytes = await ef.async("uint8array");
          const tex = convertOleToLatex(binBytes);
          if (tex) { mediaMap["ole:" + id] = tex; autoMtLatexCnt++; }
        }
      }
    }
  }

  const docXml = await docFile.async("string");
  const xmlDoc = new DOMParser().parseFromString(docXml, "application/xml");
  const body = xmlDoc.getElementsByTagNameNS("*", "body")[0] || xmlDoc.getElementsByTagName("w:body")[0];
  if (!body) throw new Error("Không đọc được nội dung word/document.xml.");

  const blocks = [];
  let current = null;
  const qStartRe = /^(?:<b>|\[\[U\]\]|\s)*(?:Câu|Bài|Question)\s*\d+\s*[:.)]/i;

  for (const node of body.childNodes) {
    if (node.nodeType !== 1) continue;
    const ln = node.localName;
    const flags = { hasOle: false };

    if (ln === "p") {
      const line = normalizeQuestionHeaderTagOrder(renderParagraph(node, mediaMap, flags));
      if (!line) continue;
      if (qStartRe.test(line)) {
        if (current) blocks.push(current);
        current = { lines: [line], hasOle: flags.hasOle };
      } else if (current) {
        current.lines.push(line);
        if (flags.hasOle) current.hasOle = true;
      }
    } else if (ln === "tbl") {
      const tbl = extractTableNode(node, mediaMap, flags);
      if (current) {
        if (tbl.kind === "options") {
          current.lines.push(...tbl.lines);
        } else if (tbl.kind === "table" && tbl.html) {
          current.lines.push(tbl.html);
        }
        if (flags.hasOle) current.hasOle = true;
      }
    }
  }
  if (current) blocks.push(current);

  const questions = [];
  for (let i = 0; i < blocks.length; i++) {
    questions.push(await finalizeQuestion(blocks[i], i, fallbackPolicy));
  }
  return { fileName: file.name, questions, summary: buildSummary(questions) };
}

export async function parseAnyQuestionFile(file, fallbackPolicy = "auto") {
  const name = (file && file.name) || "";
  const ext = name.split(".").pop().toLowerCase();
  if (ext === "docx") return parseDocxFile(file, fallbackPolicy);
  if (ext === "txt" || ext === "md" || ext === "tex") {
    const text = await file.text();
    return parseRawText(text, name, fallbackPolicy);
  }
  if (ext === "json") {
    const raw = JSON.parse(await file.text());
    const arr = Array.isArray(raw) ? raw : (Array.isArray(raw.questions) ? raw.questions : []);
    const questions = [];
    for (let i = 0; i < arr.length; i++) {
      const q = arr[i];
      const norm = {
        num: q.num || i + 1,
        type: q.type || "mc",
        stem_html: q.stem_html || q.stem || "",
        options: q.options || [],
        correct_index: typeof q.correct_index === "number" ? q.correct_index : -1,
        pinned_indices: q.pinned_indices || [],
        tf_statements: (q.tf_statements || []).map((st, si) => ({ key: st.key || String.fromCharCode(97 + si), html: st.html || st.text || "", text: st.text || st.html || "" })),
        tf_answers: q.tf_answers || [],
        short_answer: q.short_answer || "",
        hdg: q.hdg || "",
        raw_level: q.raw_level || q.level || "",
        errors: [],
        warnings: []
      };
      const lv = resolveLevel(norm, fallbackPolicy);
      norm.level = lv.level;
      norm.raw_level = lv.raw_level;
      norm.level_source = lv.level_source;
      norm.time_budget_sec = lv.time_budget_sec;
      norm.reverse_check = q.reverse_check || await buildReverseCheck(norm);
      questions.push(norm);
    }
    return { fileName: name, questions, summary: buildSummary(questions) };
  }
  throw new Error(`Định dạng ".${ext}" chưa được hỗ trợ. Hãy dùng .docx, .txt, .md hoặc .json.`);
}

export function splitZeroAnswerLeak(questions) {
  const cleanQuestions = [];
  const answerKeys = {};

  questions.forEach((q, idx) => {
    const qKey = q.qKey || `Q${idx + 1}`;
    const cleanRev = q.reverse_check ? {
      prompt: q.reverse_check.prompt,
      options: q.reverse_check.options,
      answer_hash: q.reverse_check.answer_hash
    } : null;

    cleanQuestions.push({
      qKey,
      num: idx + 1,
      type: q.type,
      sub_subject: q.sub_subject || "core",
      sub_subject_name: q.sub_subject_name || "",
      topic: q.topic || "",
      chapter: q.chapter || "",
      lesson: q.lesson || "",
      question_set: q.question_set || "",
      question_form: q.question_form || "",
      level: q.level || "TH",
      raw_level: q.raw_level || q.level || "TH",
      level_source: q.level_source || "explicit",
      time_budget_sec: q.time_budget_sec || 75,
      points: Number(q.points || 0),
      stem_html: q.stem_html,
      options: q.options || [],
      pinned_indices: q.pinned_indices || [],
      tf_statements: (q.tf_statements || []).map((st, si) => ({ key: st.key || String.fromCharCode(97 + si), sub_level: st.sub_level || "", html: st.html || st.text || "", text: st.text || st.html || "" })),
      reverse_check: cleanRev
    });

    answerKeys[qKey] = {
      type: q.type,
      sub_subject: q.sub_subject || "core",
      points: Number(q.points || 0),
      correct_index: q.type === "mc" ? q.correct_index : -1,
      tf_answers: q.type === "tf" ? (q.tf_answers || []) : [],
      short_answer: q.type === "short" ? (q.short_answer || "") : "",
      essay_rubric: q.type === "essay" ? (q.essay_rubric || q.hdg || "") : "",
      manual_grading: q.type === "essay",
      hdg: q.hdg || "",
      reverse_correct_index: q.reverse_check ? q.reverse_check.correct_index : -1
    };
  });

  return { cleanQuestions, answerKeys };
}