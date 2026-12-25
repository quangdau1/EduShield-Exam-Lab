import { escapeHtml } from "./rbac.js";
import { QUESTION_TYPES, UPCOMING_SPECIAL_TYPES, BLOOM_MODES, getQHierarchy } from "./question-registry.js";
import { countDistinctVariantSlots, pickDistinctVariantQuestions } from "./qbank-dedup.js";

const byId = id => document.getElementById(id);
let ctx = null, units = [], selKeys = new Set(), gran = "lesson", bMode = "gdpt2018";
let actTypes = new Set(["mc", "tf", "short", "essay"]);
let typePts = { mc: 0.25, tf: 1.0, short: 0.5, essay: 1.5 };
let mVals = {};
let allowDupCells = new Set();

const getLvs = () => (BLOOM_MODES[bMode] || BLOOM_MODES.gdpt2018).levels;
const getTypes = () => QUESTION_TYPES.filter(t => actTypes.has(t.id));
function isNoDupVariant() {
  const cb = byId("v46NoDupVariant");
  return cb ? cb.checked : true;
}
function getCellAvail(pool, tid, lv, lvs, mk = "") {
  const matched = pool.filter(q => matchQ(q, tid, lv, lvs));
  const raw = matched.length;
  const unlocked = Boolean(mk && allowDupCells.has(mk));
  const distinct = (isNoDupVariant() && !unlocked) ? countDistinctVariantSlots(matched) : raw;
  return { matched, raw, av: distinct, distinctRaw: countDistinctVariantSlots(matched), unlocked };
}

function matchQ(q, tid, lv, lvs) {
  if ((q.type || "mc") !== tid) return false;
  const ql = String(q.level || "TH");
  if (lvs.includes(ql)) return ql === lv;
  if (bMode === "gdpt2018") {
    if ((ql === "PT" || ql === "ToH") && lv === "VD") return true;
    if ((ql === "ĐG" || ql === "ST") && lv === "VDC") return true;
  }
  return false;
}

function buildUnits() {
  units = [];
  if (!ctx) return;
  const map = new Map();
  for (const [tk, tn] of Object.entries(ctx.tracks || {})) {
    const arr = ctx.matrixPoolCache[tk] || [];
    for (const q of arr) {
      const h = getQHierarchy(q);
      const k = gran === "detail"
        ? [tk, h.chapter, h.lesson, h.question_set, h.question_form].join("::")
        : [tk, h.chapter, h.lesson].join("::");
      if (!map.has(k)) {
        map.set(k, {
          key: k, track: tk, trackName: tn, chapter: h.chapter, lesson: h.lesson,
          qset: gran === "detail" ? h.question_set : "",
          qform: gran === "detail" ? h.question_form : "",
          pool: []
        });
      }
      map.get(k).pool.push(q);
    }
  }
  units = [...map.values()].sort((a, b) =>
    a.trackName.localeCompare(b.trackName, "vi") ||
    a.chapter.localeCompare(b.chapter, "vi") ||
    a.lesson.localeCompare(b.lesson, "vi")
  );
  const valid = new Set(units.map(u => u.key));
  selKeys = new Set([...selKeys].filter(k => valid.has(k)));
  if (!selKeys.size && units.length) units.forEach(u => selKeys.add(u.key));
}

function renderScope() {
  const box = byId("v46ScopeTree");
  if (!box) return;
  if (!units.length) {
    box.innerHTML = '<div class="alert alert-warn" style="margin:0">Chưa có câu <b>Đã duyệt</b> nào cho Khối/Môn này.</div>';
    return;
  }
  const byT = new Map();
  for (const u of units) {
    if (!byT.has(u.track)) byT.set(u.track, { name: u.trackName, ch: new Map() });
    const cm = byT.get(u.track).ch;
    if (!cm.has(u.chapter)) cm.set(u.chapter, []);
    cm.get(u.chapter).push(u);
  }
  let html = "";
  for (const [tk, tObj] of byT.entries()) {
    const eTk = escapeHtml(tk);
    html += `<div style="border:1px solid #cbd5e1;border-radius:9px;padding:8px 10px;background:#fff;margin-bottom:8px"><div style="font-weight:700;font-size:13px;color:#1e3a8a;margin-bottom:5px">${escapeHtml(tObj.name)}</div>`;
    for (const [ch, arr] of tObj.ch.entries()) {
      const all = arr.every(u => selKeys.has(u.key));
      const tot = arr.reduce((s, u) => s + u.pool.length, 0);
      const eCh = escapeHtml(ch);
      const chkAll = all ? "checked" : "";
      html += `<div style="margin-bottom:5px;padding-left:6px"><label style="display:flex;align-items:center;gap:6px;font-weight:700;font-size:12.5px;cursor:pointer"><input type="checkbox" data-sch="${eTk}::${eCh}" ${chkAll} /> ${eCh} <small style="color:#64748b">(${tot} câu)</small></label><div style="padding-left:22px;display:flex;flex-direction:column;gap:3px;margin-top:3px">`;
      for (const u of arr) {
        const cnts = QUESTION_TYPES.map(t => {
          const n = u.pool.filter(q => (q.type || "mc") === t.id).length;
          return n ? (t.short + ":" + n) : "";
        }).filter(Boolean).join(" - ");
        const sub = gran === "detail"
          ? (" - <span style=\"color:#0369a1\">" + escapeHtml(u.qset) + "</span> / <span style=\"color:#6d28d9\">" + escapeHtml(u.qform) + "</span>")
          : "";
        const chkU = selKeys.has(u.key) ? "checked" : "";
        html += `<label style="display:flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer"><input type="checkbox" data-su="${escapeHtml(u.key)}" ${chkU} /> <b>${escapeHtml(u.lesson)}</b>${sub} <small style="color:#475569">(${u.pool.length}: ${cnts})</small></label>`;
      }
      html += "</div></div>";
    }
    html += "</div>";
  }
  box.innerHTML = html;
  box.querySelectorAll("[data-sch]").forEach(cb => {
    cb.onchange = () => {
      const [tk, ch] = cb.dataset.sch.split("::");
      units.filter(u => u.track === tk && u.chapter === ch).forEach(u => {
        if (cb.checked) selKeys.add(u.key); else selKeys.delete(u.key);
      });
      renderScope(); renderTable();
    };
  });
  box.querySelectorAll("[data-su]").forEach(cb => {
    cb.onchange = () => {
      if (cb.checked) selKeys.add(cb.dataset.su); else selKeys.delete(cb.dataset.su);
      renderScope(); renderTable();
    };
  });
}
function renderTable() {
  const wrap = byId("v46MatrixTableWrap");
  if (!wrap) return;
  const chosen = units.filter(u => selKeys.has(u.key));
  const types = getTypes(), lvs = getLvs();
  if (!chosen.length || !types.length) {
    wrap.innerHTML = '<div style="padding:10px;color:#64748b;font-size:13px">Hãy tích chọn ít nhất 1 Đơn vị bài học và 1 Loại câu hỏi.</div>';
    updateTot(); return;
  }
  let th1 = '<th rowspan="2" style="min-width:200px">Đơn vị kiến thức</th>', th2 = "";
  for (const t of types) {
    th1 += `<th colspan="${lvs.length}" class="v47-grp-start" style="text-align:center;background:#eff6ff;color:#1e3a8a">${escapeHtml(t.label)} (${typePts[t.id]}đ)</th>`;
    lvs.forEach((lv, li) => { th2 += `<th class="${li === 0 ? "v47-grp-start" : ""}" style="text-align:center;font-size:11.5px;min-width:48px">${lv}</th>`; });
  }
  th1 += '<th rowspan="2" style="text-align:center;min-width:68px">Tổng</th>';
  let body = "";
  for (const u of chosen) {
    const det = gran === "detail"
      ? `<div style="font-size:11px;color:#6d28d9">Bộ: ${escapeHtml(u.qset)} - Dạng: ${escapeHtml(u.qform)}</div>` : "";
    let cells = "";
    for (const t of types) {
      lvs.forEach((lv, li) => {
        const mk = [u.key, t.id, lv].join("~");
        const cellStat = getCellAvail(u.pool, t.id, lv, lvs, mk);
        const av = cellStat.av;
        const rawAv = cellStat.raw;
        const gCls = li === 0 ? "v47-grp-start" : "";
        const cur = Number(mVals[mk] || 0);
        const bd = cur > av ? "#dc2626" : (cur > 0 ? "#2563eb" : "#cbd5e1");
        const bg = av === 0 ? "#f8fafc" : "#fff";
        const dis = (av === 0 && cur === 0) ? "disabled" : "";
        const txtCol = av === 0 ? "#94a3b8" : "#475569";
        const avLbl = cellStat.unlocked
          ? `<span title="Đã mở khóa cục bộ riêng ô này (bù biến thể)" style="color:#0369a1;font-weight:700">🔓 /${rawAv}</span><div style="font-size:9.5px;color:#0369a1">(${cellStat.distinctRaw} khuôn)</div>`
          : ((isNoDupVariant() && rawAv > av)
            ? `<span title="${av} khuôn độc lập (từ ${rawAv} câu gồm các biến thể đổi số)" style="color:#b45309;font-weight:700">/${av} khuôn</span><div style="font-size:9.5px;color:#64748b">(${rawAv} câu)</div>`
            : `/${av}`);
        cells += `<td class="${gCls}" style="text-align:center;padding:4px"><input type="number" min="0" max="${av}" value="${cur}" data-mk="${escapeHtml(mk)}" data-av="${av}" style="width:44px;padding:3px;text-align:center;border-radius:6px;border:1.5px solid ${bd};background:${bg}" ${dis} /><div style="font-size:10.5px;color:${txtCol}">${avLbl}</div></td>`;
      });
    }
    body += `<tr><td style="font-size:12.5px"><div style="font-size:11px;color:#64748b">${escapeHtml(u.trackName)} &rsaquo; ${escapeHtml(u.chapter)}</div><b>${escapeHtml(u.lesson)}</b>${det}</td>${cells}<td style="text-align:center;font-weight:700;color:#1e3a8a" data-rt="${escapeHtml(u.key)}">0</td></tr>`;
  }
  wrap.innerHTML = `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:12.5px"><thead><tr>${th1}</tr><tr>${th2}</tr></thead><tbody>${body}</tbody></table></div>`;
  wrap.querySelectorAll("input[data-mk]").forEach(inp => {
    inp.oninput = () => {
      const v = Math.max(0, parseInt(inp.value || "0", 10));
      const av = parseInt(inp.dataset.av || "0", 10);
      mVals[inp.dataset.mk] = v;
      inp.style.borderColor = v > av ? "#dc2626" : (v > 0 ? "#2563eb" : "#cbd5e1");
      updateTot();
    };
  });
  updateTot();
}

function updateTot() {
  const chosen = units.filter(u => selKeys.has(u.key));
  const types = getTypes(), lvs = getLvs();
  let totQ = 0, totPts = 0, over = 0;
  const bt = {}, bl = {};
  types.forEach(t => bt[t.id] = 0);
  lvs.forEach(l => bl[l] = 0);
  for (const u of chosen) {
    let rq = 0;
    for (const t of types) {
      for (const lv of lvs) {
        const mk = [u.key, t.id, lv].join("~");
        const v = Number(mVals[mk] || 0);
        if (v > 0) {
          if (v > getCellAvail(u.pool, t.id, lv, lvs, mk).av) over++;
          rq += v; totQ += v; bt[t.id] += v; bl[lv] += v;
          totPts += v * Number(typePts[t.id] || 0);
        }
      }
    }
    const c = document.querySelector(`[data-rt="${CSS.escape(u.key)}"]`);
    if (c) c.textContent = rq + " câu";
  }
  const box = byId("v46MatrixLiveSummary");
  if (!box) return;
  const okPts = Math.abs(totPts - 10) <= 0.01;
  const bd = over ? "#dc2626" : (okPts ? "#16a34a" : "#2563eb");
  const bg = over ? "#fef2f2" : (okPts ? "#f0fdf4" : "#eff6ff");
  const ptCol = okPts ? "#15803d" : "#b45309";
  const typeTxt = types.map(t => t.short + ":<b>" + bt[t.id] + "</b>").join(" | ");
  const bloomTxt = lvs.map(l => {
    const pct = totQ ? ("(" + Math.round(bl[l] * 100 / totQ) + "%)") : "";
    return l + ":<b>" + bl[l] + "</b>" + pct;
  }).join(" | ");
  const overHtml = over ? `<div style="color:#b91c1c;font-weight:700;margin-top:3px">[Cảnh báo] Có ${over} ô vượt quá kho câu Đã duyệt!</div>` : "";
  box.innerHTML = `<div style="display:flex;flex-wrap:wrap;gap:10px;justify-content:space-between;align-items:center;padding:10px 12px;border-radius:10px;border:1.5px solid ${bd};background:${bg};font-size:13px">
    <div><div><b>Tổng chọn: ${totQ} câu</b> (${typeTxt}) - <b>Dự kiến: <span style="color:${ptCol}">${totPts.toFixed(2)}đ</span></b></div>
    <div style="font-size:12px;color:#334155;margin-top:3px">Thang Bloom: ${bloomTxt}</div>${overHtml}</div>
    <button type="button" id="btnV46DrawMatrix" class="btn btn-primary">Rút câu theo Ma trận 3 chiều &amp; Lắp ghép Đề</button></div>`;
  if (byId("btnV46DrawMatrix")) byId("btnV46DrawMatrix").onclick = drawV46;
}

function openPerCellOverrideModal(softShortg) {
  let m = byId("v62PerCellModal");
  if (!m) {
    m = document.createElement("div");
    m.id = "v62PerCellModal";
    m.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:12px";
    document.body.appendChild(m);
  }
  const rows = softShortg.map(x =>
    '<li style="margin:4px 0"><b>' + escapeHtml(x.label) + '</b>: yêu cầu <b>' + x.need + ' câu</b>, hiện chỉ có <b style="color:#b45309">' + x.availSlots + ' khuôn độc lập</b> (tổng ' + x.rawCount + ' câu gồm các biến thể đổi số).</li>'
  ).join("");
  m.innerHTML = '<div style="background:#fff;max-width:600px;width:100%;border-radius:14px;padding:18px;box-shadow:0 20px 50px rgba(0,0,0,.35);font-size:13.5px;line-height:1.55">' +
    '<h3 style="margin:0 0 8px;color:#b45309">⚠️ Phát hiện ô Ma trận thiếu khuôn độc lập</h3>' +
    '<p style="margin:0 0 8px;color:#334155">Các ô sau yêu cầu nhiều câu hơn số khuôn độc lập đang có trong kho:</p>' +
    '<ul style="margin:0 0 12px;padding-left:18px;color:#0f172a">' + rows + '</ul>' +
    '<div style="padding:9px 11px;border-radius:8px;background:#f8fafc;border:1px solid #cbd5e1;font-size:12.5px;color:#475569;margin-bottom:14px">' +
    'Bạn có thể chọn <b>hạ về đúng số khuôn độc lập</b> (chuẩn thi kiểm tra) hoặc <b>mở khóa cục bộ chỉ riêng các ô này</b> (giữ nguyên khóa chống trùng khuôn ở tất cả các ô còn lại trong đề).</div>' +
    '<div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end">' +
    '<button type="button" id="v62BtnLower" class="btn btn-primary btn-sm">📉 Hạ về đúng số khuôn</button>' +
    '<button type="button" id="v62BtnUnlock" class="btn btn-outline btn-sm" style="border-color:#d97706;color:#b45309">🔓 Mở khóa cục bộ riêng ô thiếu &amp; Rút đề</button>' +
    '<button type="button" id="v62BtnClose" class="btn btn-outline btn-sm">Đóng để tự chỉnh</button></div></div>';
  m.style.display = "flex";
  byId("v62BtnClose").onclick = () => { m.style.display = "none"; };
  byId("v62BtnLower").onclick = () => {
    softShortg.forEach(x => { mVals[x.mk] = x.availSlots; allowDupCells.delete(x.mk); });
    m.style.display = "none";
    renderTable();
  };
  byId("v62BtnUnlock").onclick = () => {
    softShortg.forEach(x => allowDupCells.add(x.mk));
    m.style.display = "none";
    renderTable();
    drawV46();
  };
}

function drawV46() {
  const h = window.__esBankV46;
  if (!h || !ctx) return;
  const avoid = byId("chkAvoidCooldown") ? byId("chkAvoidCooldown").checked : true;
  const chosen = units.filter(u => selKeys.has(u.key));
  const types = getTypes(), lvs = getLvs();
  const noDupVar = isNoDupVariant();
  const picked = [], pickedProfiles = [], shortg = [], softShortg = [], tPts = {};
  for (const u of chosen) {
    for (const t of types) {
      for (const lv of lvs) {
        const mk = [u.key, t.id, lv].join("~");
        const need = Number(mVals[mk] || 0);
        if (need <= 0) continue;
        const allCell = u.pool.filter(q => matchQ(q, t.id, lv, lvs));
        const freshCell = avoid ? allCell.filter(q => q.status !== "used_cooldown") : allCell;
        const coolCell = avoid ? allCell.filter(q => q.status === "used_cooldown") : [];
        let chosenQs = [];
        if (noDupVar && !allowDupCells.has(mk)) {
          const r1 = pickDistinctVariantQuestions(freshCell, need, pickedProfiles);
          chosenQs.push(...r1.picked);
          pickedProfiles.push(...r1.profiles);
          if (chosenQs.length < need && coolCell.length) {
            const r2 = pickDistinctVariantQuestions(coolCell, need - chosenQs.length, pickedProfiles);
            chosenQs.push(...r2.picked);
            pickedProfiles.push(...r2.profiles);
          }
          if (chosenQs.length < need) {
            const availSlots = countDistinctVariantSlots(allCell);
            if (allCell.length >= need) {
              softShortg.push({ mk, label: u.lesson + " [" + t.short + "-" + lv + "]", need, availSlots: chosenQs.length, rawCount: allCell.length });
            } else {
              shortg.push(u.lesson + " [" + t.short + "-" + lv + "]: cần " + need + ", kho chỉ có tổng " + allCell.length + " câu");
            }
            continue;
          }
        } else {
          let cands = freshCell.slice();
          if (cands.length < need && avoid) cands = allCell.slice();
          if (cands.length < need) { shortg.push(u.lesson + " [" + t.short + "-" + lv + "]: cần " + need + ", có " + cands.length); continue; }
          for (let i = cands.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [cands[i], cands[j]] = [cands[j], cands[i]];
          }
          chosenQs = cands.slice(0, need);
        }
        const pt = Number(typePts[t.id] || 0.25);
        chosenQs.forEach(q => {
          picked.push({ ...q, points: pt, errors: [], warnings: [] });
          tPts[u.trackName] = Number(((tPts[u.trackName] || 0) + pt).toFixed(2));
        });
      }
    }
  }
  if (shortg.length) return h.showMsg("Chưa đủ câu đã duyệt: " + shortg.join("; "), "warn");
  if (softShortg.length) return openPerCellOverrideModal(softShortg);
  if (!picked.length) return h.showMsg("Hãy nhập số câu (>0) ở ít nhất 1 ô Ma trận.", "warn");
  const ord = { mc: 1, tf: 2, short: 3, essay: 4 };
  picked.sort((a, b) =>
    String(a.sub_subject_name || "").localeCompare(String(b.sub_subject_name || ""), "vi") ||
    (ord[a.type] || 9) - (ord[b.type] || 9)
  );
  const rawTitle = byId("eTitle") ? byId("eTitle").value.trim() : "";
  const title = rawTitle || ("Đề " + ctx.subj.name + " " + ctx.grade + " (Ma trận bài học)");
  const dur = parseInt((byId("eDuration") ? byId("eDuration").value : "45") || "45", 10);
  const smode = byId("eShuffleMode") ? byId("eShuffleMode").value : "keep_tracks";
  h.showAssembled({ title, grade: ctx.grade, subject: ctx.subjCode, subject_name: ctx.subj.name, duration_min: dur, shuffle_mode: smode, track_points: tPts, questions: picked });
}

function ensureMatrixCss() {
  if (document.getElementById("v47MatrixCss")) return;
  const st = document.createElement("style");
  st.id = "v47MatrixCss";
  st.textContent = [
    "#v46MatrixBuilderRoot input[type=checkbox]{width:16px !important;height:16px !important;min-width:16px;flex:0 0 auto;margin:0;cursor:pointer;accent-color:#2563eb}",
    "#v46MatrixBuilderRoot input[type=number]{width:46px !important;padding:3px 2px !important;text-align:center}",
    "#v46ScopeTree label{display:flex !important;align-items:center !important;justify-content:flex-start !important;gap:8px !important;text-align:left !important;width:auto !important;margin:0 !important;padding:4px 6px;border-radius:6px}",
    "#v46ScopeTree label:hover{background:#eff6ff}",
    "#v46MatrixBuilderRoot .v47-type-pill{display:inline-flex !important;align-items:center !important;gap:6px !important;padding:6px 10px !important;border:1px solid #cbd5e1;border-radius:9px;background:#f8fafc;font-size:13px;white-space:nowrap;width:auto !important;margin:0 !important;cursor:pointer}",
    "#v46MatrixBuilderRoot .v47-type-pill:hover{border-color:#2563eb;background:#eff6ff}",
    "#v46MatrixTableWrap table th,#v46MatrixTableWrap table td{border:1px solid #e2e8f0;padding:5px 4px}",
    "#v46MatrixTableWrap table th.v47-grp-start,#v46MatrixTableWrap table td.v47-grp-start{border-left:2px solid #94a3b8}",
    "#v46MatrixTableWrap table td:first-child,#v46MatrixTableWrap table th:first-child{position:sticky;left:0;background:#fff;z-index:1;border-right:2px solid #cbd5e1}"
  ].join("\n");
  document.head.appendChild(st);
}

function mountShell() {
  ensureMatrixCss();
  const pane = byId("paneMatrix");
  if (!pane || byId("v46MatrixBuilderRoot")) return;
  const d = document.createElement("div");
  d.id = "v46MatrixBuilderRoot";
  const typeChecks = QUESTION_TYPES.map(t => `<label class="v47-type-pill"><input type="checkbox" data-vt="${t.id}" checked /><b>${escapeHtml(t.label)}</b><input type="number" step="0.05" min="0" value="${t.defaultPts}" data-vp="${t.id}" style="width:52px;padding:2px 4px;border:1px solid #cbd5e1;border-radius:5px;text-align:center" />đ</label>`).join("");
  const upTxt = UPCOMING_SPECIAL_TYPES.map(u => "<b>" + u.subject + "</b> (" + u.label + ")").join(" - ");
  d.innerHTML = `<div style="border:1.5px solid #93c5fd;border-radius:12px;padding:12px;background:#f8fafc;margin-bottom:12px">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
      <b style="color:#1e3a8a">[Bước 1] Chọn Phạm vi kiến thức (Chương - Bài học - Bộ/Dạng)</b>
      <div style="display:flex;gap:6px;flex-wrap:wrap"><select id="v46Granularity" style="width:auto;padding:4px 8px;font-size:12.5px"><option value="lesson">Gom theo Đơn vị Bài học</option><option value="detail">Chi tiết tới Bộ / Dạng bài</option></select>
      <button type="button" id="v46PickAllScope" class="btn btn-outline btn-sm">Chọn tất cả</button><button type="button" id="v46ClearScope" class="btn btn-outline btn-sm">Bỏ chọn</button></div>
    </div><div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:8px;padding:7px 10px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;font-size:12.5px"><b style="color:#1e3a8a">Nguồn câu hỏi:</b><label style="display:inline-flex;align-items:center;gap:5px;width:auto;margin:0;cursor:pointer"><input type="checkbox" id="v48SrcPersonal" /> Kho Cá nhân của tôi</label><label style="display:inline-flex;align-items:center;gap:5px;width:auto;margin:0;cursor:pointer"><input type="checkbox" id="v48SrcGroup" checked /> Kho Nhóm / Khối</label><label style="display:inline-flex;align-items:center;gap:5px;width:auto;margin:0;cursor:pointer"><input type="checkbox" id="v48SrcSchool" checked /> Kho Toàn trường</label></div>
      <div id="v46ScopeTree" style="max-height:220px;overflow-y:auto"></div></div>
    <div style="border:1.5px solid #cbd5e1;border-radius:12px;padding:12px;background:#fff;margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
        <b style="color:#1e3a8a">[Bước 2] Ma trận 3 chiều (Thang Bloom x Loại câu hỏi x Điểm mỗi câu)</b>
        <select id="v46BloomMode" style="width:auto;padding:4px 8px;font-size:12.5px"><option value="gdpt2018">${BLOOM_MODES.gdpt2018.label}</option><option value="bloom_full">${BLOOM_MODES.bloom_full.label}</option></select>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:6px">${typeChecks}</div>
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:6px 0 8px;padding:7px 10px;background:#fefce8;border:1px solid #fde047;border-radius:8px;font-size:12.5px;color:#713f12">
        <label style="display:inline-flex;align-items:center;gap:6px;width:auto;margin:0;cursor:pointer;font-weight:700"><input type="checkbox" id="v46NoDupVariant" checked /> 🔒 Không rút 2 biến thể cùng khuôn (đổi số liệu) vào chung 1 mã đề</label>
        <span style="font-size:11.5px;color:#854d0e">(Tự động khóa cả theo nhóm biến thể lẫn nhận diện khung sườn với câu đã lưu trước đó)</span>
      </div>
      <div style="font-size:11.5px;color:#64748b;margin-bottom:8px">Khung mở rộng sẵn cho đợt sau: ${upTxt}</div>
      <div id="v46MatrixTableWrap"></div><div id="v46MatrixLiveSummary" style="margin-top:10px"></div>
    </div>`;
  const oldWrap = pane.querySelector("table") && pane.querySelector("table").parentElement;
  if (oldWrap) oldWrap.style.display = "none";
  if (byId("btnDrawMatrix")) byId("btnDrawMatrix").style.display = "none";
  pane.appendChild(d);
  byId("v46Granularity").onchange = () => { gran = byId("v46Granularity").value; mVals = {}; allowDupCells.clear(); selKeys.clear(); buildUnits(); renderScope(); renderTable(); };
  byId("v46BloomMode").onchange = () => { bMode = byId("v46BloomMode").value; renderTable(); };
  if (byId("v46NoDupVariant")) byId("v46NoDupVariant").onchange = () => renderTable();
  byId("v46PickAllScope").onclick = () => { units.forEach(u => selKeys.add(u.key)); renderScope(); renderTable(); };
  byId("v46ClearScope").onclick = () => { selKeys.clear(); renderScope(); renderTable(); };
  d.querySelectorAll("[data-vt]").forEach(cb => { cb.onchange = () => { if (cb.checked) actTypes.add(cb.dataset.vt); else actTypes.delete(cb.dataset.vt); renderTable(); }; });
  d.querySelectorAll("[data-vp]").forEach(i => { i.oninput = () => { typePts[i.dataset.vp] = Math.max(0, Number(i.value || 0)); renderTable(); }; });
}

window.addEventListener("es:matrix-pool-ready", e => {
  mountShell(); ctx = e.detail; mVals = {}; allowDupCells.clear(); selKeys.clear();
  buildUnits(); renderScope(); renderTable();
});