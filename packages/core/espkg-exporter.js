// EduShield Phase 3 — Universal .espkg.json Exporter (Word .doc & Printable A4 PDF)
// 0 external dependencies — runs identically in Browser (Precheck Studio) & Node.js CLI.

function escHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function hydrateCasAssets(html, assetsMap = {}) {
  return String(html || "").replace(
    /<img\b([^>]*?)\bdata-es-asset="([^"]+)"([^>]*?)>/gi,
    (full, pre, id, post) => {
      const a = assetsMap && assetsMap[id];
      const srcUrl = typeof a === "string" ? a : (a && (a.data_url || a.dataUrl || a.src || ""));
      if (!srcUrl) return full;
      const cleanPre = pre.replace(/\bsrc="[^"]*"/gi, "");
      const cleanPost = post.replace(/\bsrc="[^"]*"/gi, "");
      return `<img${cleanPre} src="${srcUrl}" data-es-asset="${id}"${cleanPost}>`;
    }
  );
}

function formatRawForWord(rawHtml, assetsMap = {}) {
  let s = hydrateCasAssets(String(rawHtml || ""), assetsMap);
  s = s.replace(/\r\n?/g, "\n").replace(/<br\s*\/?>\s*\n/gi, "<br/>").replace(/\n/g, "<br/>");
  return s;
}

function renderItemBlock(it, idx, assetsMap, opts, mode) {
  const isWord = mode === "word";
  const src = it.source || {};
  const cmp = it.compiled || {};
  const meta = it.meta || {};
  const type = meta.type || src.type || "mc";
  const lv = meta.level || src.level || "";
  const pts = meta.points ? ` (${Number(meta.points).toFixed(2).replace(/\.00$/, "")}đ)` : "";
  const showAns = Boolean(opts.includeAnswers);
  const showHdg = Boolean(opts.includeHdg);

  const pickHtml = (field) => {
    if (!isWord && cmp[field]) return hydrateCasAssets(cmp[field], assetsMap);
    return formatRawForWord(src[field] || "", assetsMap);
  };

  let html = `<div class="q-item">`;
  html += `<div class="q-head"><b>Câu ${idx + 1}.</b> ${lv ? `<span class="q-lv">[${escHtml(lv)}]</span>` : ""}${pts ? `<span class="q-pts">${escHtml(pts)}</span>` : ""} ${pickHtml("stem_html")}</div>`;

  if (type === "mc") {
    const letters = ["A", "B", "C", "D", "E", "F"];
    const optsArr = !isWord && Array.isArray(cmp.options) && cmp.options.length ? cmp.options : (Array.isArray(src.options) ? src.options : []);
    const ci = Number(src.correct_index);
    html += `<div class="q-opts">`;
    optsArr.forEach((o, oi) => {
      const isCorrect = showAns && oi === ci;
      const body = isWord ? formatRawForWord(o, assetsMap) : hydrateCasAssets(o, assetsMap);
      if (isWord) {
        html += `<div class="opt">${isCorrect ? `<u><b>${letters[oi] || oi + 1}.</b></u> ` : `<b>${letters[oi] || oi + 1}.</b> `}${body}</div>`;
      } else {
        html += `<div class="opt${isCorrect ? " opt-ans" : ""}"><b>${letters[oi] || oi + 1}.</b> ${body}${isCorrect ? ` <span class="ans-tag">✔</span>` : ""}</div>`;
      }
    });
    html += `</div>`;
  } else if (type === "tf") {
    const sts = !isWord && Array.isArray(cmp.tf_statements) && cmp.tf_statements.length ? cmp.tf_statements : (Array.isArray(src.tf_statements) ? src.tf_statements : []);
    const ans = Array.isArray(src.tf_answers) ? src.tf_answers : [];
    html += `<div class="q-opts">`;
    sts.forEach((st, ti) => {
      const body = isWord ? formatRawForWord(st && st.html, assetsMap) : hydrateCasAssets((st && st.html) || "", assetsMap);
      const tag = showAns ? (ans[ti] ? ` <span class="ans-tag">[ĐÚNG]</span>` : ` <span class="ans-tag-no">[SAI]</span>`) : "";
      html += `<div class="opt"><b>${escHtml((st && st.key) || "abcd"[ti] || "")})</b> ${body}${tag}</div>`;
    });
    html += `</div>`;
  } else if (type === "short") {
    if (showAns) {
      html += `<div class="ans-line"><b>Đáp án:</b> ${escHtml(src.short_answer || "(trống)")}</div>`;
    } else {
      html += `<div class="ans-blank">Trả lời: ......................................................</div>`;
    }
  } else if (type === "essay") {
    if (!showAns && !showHdg) {
      html += `<div class="essay-lines"></div>`;
    }
  }

  if (showHdg) {
    const sol = type === "essay" ? (pickHtml("essay_rubric") || pickHtml("hdg")) : pickHtml("hdg");
    if (sol) {
      html += `<div class="hdg-box"><b>${type === "essay" ? "Hướng dẫn chấm / Biểu điểm:" : "Hướng dẫn giải [HDG]:"}</b><br/>${sol}</div>`;
    }
  }

  html += `</div>`;
  return html;
}

export function buildPrintableExamHtml(pkg, opts = {}) {
  const items = Array.isArray(pkg && pkg.items) ? pkg.items : [];
  const assets = (pkg && pkg.assets) || {};
  const title = opts.title || (pkg && (pkg.file_name || pkg.source_file) ? String(pkg.file_name || pkg.source_file).replace(/\.(docx|txt|md|json|espkg\.json)$/i, "") : "ĐỀ KIỂM TRA EDUSHIELD");
  const modeLabel = opts.includeAnswers ? "BẢN GIÁO VIÊN (KÈM ĐÁP ÁN" + (opts.includeHdg ? " & HDG)" : ")") : "BẢN HỌC SINH (KHÔNG ĐÁP ÁN)";
  const bodyItems = items.map((it, i) => renderItemBlock(it, i, assets, opts, "print")).join("\n");

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <title>${escHtml(title)} — ${escHtml(modeLabel)}</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" />
  <style>
    @page { size: A4; margin: 16mm 16mm 16mm 18mm; }
    * { box-sizing: border-box; }
    body { font-family: "Times New Roman", Georgia, serif; font-size: 13pt; line-height: 1.5; color: #111827; margin: 0; padding: 18px; background: #f1f5f9; }
    .sheet { max-width: 210mm; margin: 0 auto; background: #fff; padding: 16mm 16mm 18mm 18mm; box-shadow: 0 8px 28px rgba(15,23,42,.12); }
    .no-print { max-width: 210mm; margin: 0 auto 12px; display: flex; justify-content: space-between; align-items: center; gap: 10px; font-family: "Segoe UI", Arial, sans-serif; background: #1e3a8a; color: #fff; padding: 10px 14px; border-radius: 10px; }
    .no-print button { background: #16a34a; color: #fff; border: none; padding: 7px 14px; border-radius: 7px; font-weight: 700; cursor: pointer; font-size: 13px; }
    .exam-hdr { text-align: center; border-bottom: 1.5px solid #111827; padding-bottom: 10px; margin-bottom: 14px; }
    .exam-hdr h1 { margin: 0 0 4px; font-size: 16pt; text-transform: uppercase; }
    .exam-hdr .sub { font-size: 11.5pt; color: #374151; }
    .q-item { margin-bottom: 12px; page-break-inside: avoid; }
    .q-head { margin-bottom: 4px; }
    .q-lv { font-size: 10.5pt; color: #1d4ed8; font-weight: 700; }
    .q-pts { font-size: 10.5pt; color: #475569; }
    .q-opts { padding-left: 16px; margin-top: 3px; }
    .opt { margin-bottom: 3px; }
    .opt-ans { font-weight: 700; color: #15803d; text-decoration: underline; }
    .ans-tag { color: #15803d; font-weight: 700; font-size: 11pt; }
    .ans-tag-no { color: #b91c1c; font-weight: 700; font-size: 11pt; }
    .ans-line { margin-top: 4px; padding: 4px 8px; background: #f0fdf4; border-left: 3px solid #16a34a; font-size: 12pt; }
    .ans-blank { margin-top: 4px; font-style: italic; color: #374151; }
    .hdg-box { margin-top: 6px; padding: 6px 10px; background: #f8fafc; border-left: 3px solid #2563eb; font-size: 11.5pt; }
    img { max-width: 100%; height: auto; }
    .es-word-table { border-collapse: collapse; margin: 6px 0; } .es-word-table th, .es-word-table td { border: 1px solid #334155; padding: 4px 8px; } .es-word-table th { background: #f1f5f9; }
    .katex { font-size: 1.02em !important; }
    @media print {
      body { background: #fff; padding: 0; }
      .sheet { box-shadow: none; padding: 0; max-width: none; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="no-print">
    <div><b>🖨️ Bản in A4 EduShield</b> — ${escHtml(title)} (${items.length} câu • ${escHtml(modeLabel)})</div>
    <button type="button" onclick="window.print()">🖨️ In ngay / Lưu PDF</button>
  </div>
  <div class="sheet">
    <div class="exam-hdr">
      <h1>${escHtml(title)}</h1>
      <div class="sub">${escHtml(modeLabel)} • Tổng số: ${items.length} câu hỏi • Rule Pack v${escHtml((pkg && pkg.rule_pack_version) || "3.0.0")}</div>
    </div>
    ${bodyItems}
  </div>
</body>
</html>`;
}

export function buildWordDocHtml(pkg, opts = {}) {
  const items = Array.isArray(pkg && pkg.items) ? pkg.items : [];
  const assets = (pkg && pkg.assets) || {};
  const title = opts.title || (pkg && (pkg.file_name || pkg.source_file) ? String(pkg.file_name || pkg.source_file).replace(/\.(docx|txt|md|json|espkg\.json)$/i, "") : "DE_KIEM_TRA_EDUSHIELD");
  const modeLabel = opts.includeAnswers ? "BẢN GIÁO VIÊN (ĐÁP ÁN" + (opts.includeHdg ? " + HDG)" : ")") : "BẢN HỌC SINH";
  const bodyItems = items.map((it, i) => renderItemBlock(it, i, assets, opts, "word")).join("\n");

  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta charset="UTF-8" />
  <title>${escHtml(title)}</title>
  <style>
    @page { size: A4; margin: 2cm; }
    body { font-family: "Times New Roman", serif; font-size: 13pt; line-height: 1.45; color: #000; }
    h1 { text-align: center; font-size: 15pt; text-transform: uppercase; margin: 0 0 6pt; }
    .sub { text-align: center; font-size: 11pt; color: #333; margin-bottom: 14pt; }
    .q-item { margin-bottom: 10pt; }
    .q-opts { margin-left: 18pt; margin-top: 3pt; }
    .opt { margin-bottom: 2pt; }
    .hdg-box { margin-top: 5pt; padding: 5pt 8pt; background: #f3f4f6; border-left: 3pt solid #1d4ed8; font-size: 11.5pt; }
    .es-word-table { border-collapse: collapse; margin: 6pt 0; } .es-word-table th, .es-word-table td { border: 1pt solid #000; padding: 3pt 6pt; }
    .ans-line { margin-top: 4pt; font-weight: bold; }
  </style>
</head>
<body>
  <h1>${escHtml(title)}</h1>
  <div class="sub">${escHtml(modeLabel)} • Tổng số: ${items.length} câu hỏi • Xuất từ EduShield .espkg.json</div>
  ${bodyItems}
</body>
</html>`;
}