// EduShield v9.0 — Offline Browser .docx Parser & Similarity Guard for Isolated Direct-Word Vaults
(function (global) {
  const ABOVE_VD_SET = new Set(["VD", "VDC", "PT", "TOH", "DG", "ĐG", "ST"]);

  function normalizeBloom(raw, collapseAboveVd = false) {
    let b = String(raw || "NB").trim().toUpperCase();
    if (b === "ĐG") b = "DG";
    if (collapseAboveVd && ABOVE_VD_SET.has(b)) return "VD";
    return b || "NB";
  }

  function stripQuestionPrefix(text) {
    return String(text || "").replace(/^(?:Câu|Bài)\s*\d+\s*[:.)-]\s*/i, "").trim();
  }

  function normalizeForSimilarity(html) {
    return stripQuestionPrefix(String(html || "").replace(/<[^>]+>/g, " "))
      .toLowerCase()
      .normalize("NFC")
      .replace(/\d+(?:[.,]\d+)?/g, " # ")
      .replace(/\b[xyzabcmnpqk]\b/g, " v ")
      .replace(/[^\p{L}#\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function calcTextSimilarity(htmlA, htmlB) {
    const a = normalizeForSimilarity(htmlA);
    const b = normalizeForSimilarity(htmlB);
    if (!a || !b) return 0;
    if (a === b) return 1;
    const tokA = a.split(" ").filter(Boolean);
    const tokB = b.split(" ").filter(Boolean);
    const mk = (t) => {
      const s = new Set();
      if (t.length <= 2) { t.forEach(x => s.add(x)); return s; }
      for (let i = 0; i < t.length - 1; i++) s.add(t[i] + " " + t[i + 1]);
      return s;
    };
    const sA = mk(tokA);
    const sB = mk(tokB);
    let inter = 0;
    for (const x of sA) if (sB.has(x)) inter++;
    const union = sA.size + sB.size - inter;
    return union > 0 ? inter / union : 0;
  }

  function detectSimilarPairsAcrossFiles(parsedFiles, opts = {}) {
    const threshold = Number(opts.threshold || 0.75);
    const linkSameOrder = Boolean(opts.linkSameOrder);
    const pairs = [];
    for (let i = 0; i < parsedFiles.length; i++) {
      const f1 = parsedFiles[i];
      for (let j = i + 1; j < parsedFiles.length; j++) {
        const f2 = parsedFiles[j];
        for (const q1 of (f1.items || [])) {
          for (const q2 of (f2.items || [])) {
            const sameOrd = linkSameOrder && q1.orig_q_no > 0 && q1.orig_q_no === q2.orig_q_no;
            const sim = sameOrd ? 1 : calcTextSimilarity(q1.stem_html, q2.stem_html);
            if (sameOrd || sim >= threshold) {
              pairs.push({ f1: f1.fileName, q1: q1.orig_q_no, f2: f2.fileName, q2: q2.orig_q_no, sim: Math.round(sim * 100), byOrder: sameOrd });
            }
          }
        }
      }
    }
    return pairs;
  }

  async function inflateRawBytes(u8) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("Trình duyệt không hỗ trợ giải nén .docx (cần Chrome/Edge mới).");
    }
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    writer.write(u8);
    writer.close();
    const out = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(out);
  }

  async function extractDocxXml(file) {
    const buf = new Uint8Array(await file.arrayBuffer());
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    let eocd = -1;
    for (let i = Math.max(0, buf.length - 65557); i <= buf.length - 22; i++) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("Tệp không đúng định dạng .docx hợp lệ.");
    const cdSize = dv.getUint32(eocd + 12, true);
    const cdOffset = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder("utf-8");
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
      const name = dec.decode(buf.subarray(ptr + 46, ptr + 46 + nameLen));
      if (name === "word/document.xml") {
        const lNameLen = dv.getUint16(localOff + 26, true);
        const lExtraLen = dv.getUint16(localOff + 28, true);
        const dataStart = localOff + 30 + lNameLen + lExtraLen;
        const slice = buf.subarray(dataStart, dataStart + compSize);
        const rawBytes = compMethod === 0 ? slice : (compMethod === 8 ? await inflateRawBytes(slice) : null);
        if (!rawBytes) throw new Error("Phương thức nén .docx không được hỗ trợ.");
        return dec.decode(rawBytes);
      }
      ptr += 46 + nameLen + extraLen + commentLen;
    }
    throw new Error("Không tìm thấy nội dung word/document.xml trong tệp .docx.");
  }

  function parseXmlToParagraphs(xmlText) {
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    const pNodes = Array.from(doc.getElementsByTagNameNS("*", "p"));
    const paras = [];
    for (const p of pNodes) {
      const runs = Array.from(p.getElementsByTagNameNS("*", "r"));
      let fullText = "";
      let hasUnderline = false;
      const underlinedParts = [];
      for (const r of runs) {
        const tNodes = Array.from(r.getElementsByTagNameNS("*", "t"));
        const rTxt = tNodes.map(t => t.textContent || "").join("");
        if (!rTxt) continue;
        const uNode = r.getElementsByTagNameNS("*", "u")[0];
        const isU = Boolean(uNode && uNode.getAttribute("w:val") !== "none" && uNode.getAttribute("val") !== "none");
        if (isU && rTxt.trim()) {
          hasUnderline = true;
          underlinedParts.push(rTxt.trim());
        }
        fullText += rTxt;
      }
      const trimmed = fullText.replace(/\s+/g, " ").trim();
      if (trimmed) paras.push({ text: trimmed, hasUnderline, underlinedParts });
    }
    return paras;
  }

  function detectLevel(text) {
    const m = String(text || "").match(/\[(NB|TH|VD|VDC|PT|ToH|TOH|ĐG|DG|ST)\]/i);
    return m ? normalizeBloom(m[1], false) : "NB";
  }

  function stripLevelTag(text) {
    return String(text || "").replace(/\[(NB|TH|VD|VDC|PT|ToH|TOH|ĐG|DG|ST)\]/gi, "").replace(/\s+/g, " ").trim();
  }

  function parseParagraphsToQuestions(paras) {
    const items = [];
    const warnings = [];
    let cur = null;

    const flush = () => {
      if (!cur) return;
      const opts = cur.options;
      const tfStmts = cur.tf_statements;
      if (tfStmts.length >= 2) {
        cur.type = "tf";
        if (!tfStmts.some(s => s.is_true)) warnings.push(`Câu ${items.length + 1}: chưa gạch chân mệnh đề Đúng`);
      } else if (opts.length >= 2) {
        cur.type = "mc";
        if (cur.correct_index == null) {
          cur.correct_index = 0;
          warnings.push(`Câu ${items.length + 1}: chưa gạch chân đáp án đúng (tạm lấy A)`);
        }
      } else if (cur.short_answer != null) {
        cur.type = "short";
      } else {
        cur.type = "essay";
      }
      items.push({
        type: cur.type,
        level: cur.level,
        orig_q_no: cur.orig_q_no || (items.length + 1),
        stem_html: cur.stemLines.join("<br>"),
        options: cur.type === "mc" ? opts : [],
        correct_index: cur.type === "mc" ? cur.correct_index : undefined,
        tf_statements: cur.type === "tf" ? tfStmts : [],
        tf_answers: cur.type === "tf" ? tfStmts.map(s => Boolean(s.is_true)) : [],
        short_answer: cur.type === "short" ? cur.short_answer : undefined,
        hdg_html: cur.hdgLines.join("<br>")
      });
      cur = null;
    };

    for (const p of paras) {
      const txt = p.text;
      const qHead = txt.match(/^(?:Câu|Bài)\s*(\d+)\s*[:.)-]\s*(.*)$/i);
      if (qHead) {
        flush();
        const origNo = Number(qHead[1] || 0);
        const level = detectLevel(txt);
        const body = stripLevelTag(qHead[2] || "");
        cur = { type: "essay", level, orig_q_no: origNo, stemLines: body ? [body] : [], options: [], correct_index: null, tf_statements: [], short_answer: null, hdgLines: [], inHdg: false };
        continue;
      }
      if (!cur) continue;
      if (/^(\[HDG\]|Hướng dẫn giải\s*:|Lời giải\s*:)/i.test(txt)) {
        cur.inHdg = true;
        const rest = txt.replace(/^(\[HDG\]|Hướng dẫn giải\s*:|Lời giải\s*:)/i, "").trim();
        if (rest) cur.hdgLines.push(rest);
        continue;
      }
      if (cur.inHdg) {
        cur.hdgLines.push(txt);
        continue;
      }
      const shortM = txt.match(/^(Đáp số|Đáp án ngắn|Trả lời ngắn|Điền đáp án)\s*[:.]\s*(.+)$/i);
      if (shortM) {
        cur.short_answer = shortM[2].trim();
        continue;
      }
      const mcM = txt.match(/^([A-D])\s*[.)]\s*(.+)$/);
      if (mcM) {
        const idx = cur.options.length;
        const optText = mcM[2].trim();
        const isCorrect = p.hasUnderline && p.underlinedParts.some(u => u.includes(mcM[1]) || optText.includes(u));
        if (isCorrect && cur.correct_index == null) cur.correct_index = idx;
        cur.options.push(optText);
        continue;
      }
      const tfM = txt.match(/^([a-d])\s*[.)]+\s*(.+)$/);
      if (tfM) {
        cur.tf_statements.push({ text: tfM[2].trim(), is_true: Boolean(p.hasUnderline) });
        continue;
      }
      cur.stemLines.push(stripLevelTag(txt));
    }
    flush();
    return { items, warnings };
  }

  async function parseDocxFileForVault(file) {
    const xml = await extractDocxXml(file);
    const paras = parseXmlToParagraphs(xml);
    const parsed = parseParagraphsToQuestions(paras);
    return { fileName: file.name, ...parsed };
  }

  global.EduShieldDocxVaultParser = {
    parseDocxFileForVault,
    parseParagraphsToQuestions,
    normalizeBloom,
    stripQuestionPrefix,
    normalizeForSimilarity,
    calcTextSimilarity,
    detectSimilarPairsAcrossFiles
  };
})(typeof window !== "undefined" ? window : globalThis);
