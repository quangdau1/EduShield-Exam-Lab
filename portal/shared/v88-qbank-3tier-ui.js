// EduShield v8.8 — Giao dien Ngan hang 3 Tang (Ca nhan -> Nhom mon 100% -> Toan truong)
import { CloudCoreClient } from "./cloud-core-client.js";
import { escapeHtml } from "./rbac.js";
import { hydrateSafeMath } from "./safe-math-renderer.js";

const $ = id => document.getElementById(id);

function normCode(v) {
  return String(v || "").trim().toUpperCase().replace(/[^A-Z0-9_]/g, "");
}

function makeSgKey(subj, track) {
  const s = normCode(subj);
  const t = normCode(track);
  if (!s) return "";
  if (t && t !== "CORE" && t !== "ALL") return `${s}:${t}`;
  return s;
}

function tierBadge(tier, schoolPub) {
  if (tier === "PERSONAL") return '<span class="badge badge-muted">👤 Tầng 1: Cá nhân</span>';
  if (tier === "GROUP_PENDING") return '<span class="badge badge-warn">⏳ Tầng 2: Chờ 100% Nhóm duyệt</span>';
  if (tier === "NEEDS_REVISION") return '<span class="badge" style="background:#fee2e2;color:#b91c1c">🚩 Tạm dừng — Có báo lỗi cần tác giả sửa</span>';
  if (tier === "GROUP_APPROVED") {
    return schoolPub
      ? '<span class="badge badge-ok">✅ Đã duyệt Nhóm (100%) → Tự đồng bộ Tầng 3</span>'
      : '<span class="badge badge-ok">✅ Đã duyệt Nhóm</span>';
  }
  return `<span class="badge badge-muted">${escapeHtml(tier)}</span>`;
}

function renderTierCard(q, idx, actionsHtml = "", showBody = true) {
  const bloom = (q.taxonomy_tags && q.taxonomy_tags.bloom) || "NB";
  const opts = Array.isArray(q.options_json) ? q.options_json : [];
  const ap = q.answer_payload || {};
  let bodyHtml = "";
  if (showBody) {
    let optHtml = "";
    if (q.q_type === "mc" && opts.length) {
      optHtml = '<div style="margin-top:6px;display:grid;gap:4px">' + opts.map((o, i) => {
        const isAns = Number(ap.correct_index) === i;
        const lbl = String.fromCharCode(65 + i);
        return `<div style="padding:4px 8px;border-radius:6px;border:1px solid ${isAns ? "#16a34a" : "#e2e8f0"};background:${isAns ? "#f0fdf4" : "#fff"}"><b>${lbl}.</b> ${typeof o === "string" ? o : (o.text || o.html || "")} ${isAns ? "<b>✓</b>" : ""}</div>`;
      }).join("") + "</div>";
    } else if (q.q_type === "tf" && opts.length) {
      const tfAns = Array.isArray(ap.tf_answers) ? ap.tf_answers : [];
      optHtml = '<div style="margin-top:6px;display:grid;gap:4px">' + opts.map((o, i) => {
        const lbl = (o && o.key) || String.fromCharCode(97 + i);
        const txt = typeof o === "string" ? o : (o.text || o.html || "");
        const ans = tfAns[i] === true ? "Đúng" : (tfAns[i] === false ? "Sai" : "?");
        return `<div style="padding:4px 8px;border-radius:6px;border:1px solid #e2e8f0;background:#fff"><b>${lbl})</b> ${txt} <span class="badge badge-muted">${ans}</span></div>`;
      }).join("") + "</div>";
    } else if (q.q_type === "short") {
      optHtml = `<div style="margin-top:6px;font-size:13px;color:#15803d"><b>Đáp án ngắn:</b> ${escapeHtml(ap.short_answer ?? (Array.isArray(ap.accepted) ? ap.accepted.join(" | ") : ""))}</div>`;
    }
    const hdgHtml = q.hdg_html ? `<details style="margin-top:6px"><summary style="cursor:pointer;font-size:12.5px;color:#1d4ed8;font-weight:600">📖 Hướng dẫn giải [HDG]</summary><div style="margin-top:4px;padding:8px;background:#f8fafc;border-radius:6px;font-size:13px">${q.hdg_html}</div></details>` : "";
    bodyHtml = `<div style="margin-top:8px;font-size:14px;line-height:1.55">${q.stem_html || ""}</div>${optHtml}${hdgHtml}`;
  } else {
    bodyHtml = `<div style="margin-top:6px;font-size:12.5px;color:#64748b">🔒 Chế độ Ma trận mù Hội đồng (0 byte nội dung / đáp án) • Thời gian dự kiến: ${q.estimated_sec || 90}s</div>`;
  }

  let consHtml = "";
  if (q.consensus) {
    consHtml = `<span class="badge" style="background:#eff6ff;color:#1d4ed8">Đồng thuận: ${q.consensus.approved_count}/${q.consensus.required_count} GV active</span>`;
  }
  const openErrs = (q.error_reports || []).filter(r => !r.resolved);
  const errHtml = openErrs.length
    ? `<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:#fef2f2;border:1px solid #fecaca;font-size:12.5px;color:#991b1b"><b>🚩 Báo lỗi cần xử lý:</b><ul style="margin:4px 0 0 18px;padding:0">${openErrs.map(r => `<li><b>${escapeHtml(r.name || r.uid)}:</b> ${escapeHtml(r.reason)}</li>`).join("")}</ul></div>`
    : "";

  return `
    <div style="border:1px solid #cbd5e1;border-radius:10px;padding:12px 14px;background:#fff;margin-bottom:10px">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <b>Câu #${idx + 1}</b>
        <span class="badge badge-muted">${escapeHtml(q.subject_group)} • Khối ${q.grade}</span>
        <span class="badge badge-muted">${escapeHtml(String(q.q_type || "mc").toUpperCase())} • [${escapeHtml(bloom)}] • v${q.current_rev || 1}</span>
        ${tierBadge(q.tier, q.school_published)}
        ${consHtml}
        <span style="margin-left:auto;display:flex;gap:6px;flex-wrap:wrap">${actionsHtml}</span>
      </div>
      ${errHtml}
      ${bodyHtml}
    </div>`;
}

function mount3TierWorkspace() {
  const tabsBar = document.querySelector("#mainContent .tabs");
  const tabBank = $("tabBank");
  if (!tabsBar || !tabBank || $("tab3Tier")) return;

  // 1. Chen nut Tab moi "Ngan hang 3 Tang (Cloud Core)"
  const btnTab = document.createElement("button");
  btnTab.className = "tab-btn";
  btnTab.dataset.tab = "tab3Tier";
  btnTab.textContent = "🏛️ 4. Ngân hàng 3 Tầng (Cá nhân → Nhóm 100% → Trường)";
  tabsBar.appendChild(btnTab);

  // 2. Chen nut nap 1 cham tu bo chuan hoa Tab 1 vao Tang 1 Cloud Core
  const btnSaveLegacy = $("btnSaveBankImport");
  if (btnSaveLegacy && !$("btnPushTier1Cloud")) {
    const btnPush = document.createElement("button");
    btnPush.id = "btnPushTier1Cloud";
    btnPush.type = "button";
    btnPush.className = "btn btn-primary btn-sm";
    btnPush.style.marginLeft = "6px";
    btnPush.textContent = "☁️ Lưu vào Kho Tầng 1 (Cá nhân Cloud)";
    btnSaveLegacy.insertAdjacentElement("afterend", btnPush);
  }

  // 3. Tao section giao dien 3 Tang
  const sec = document.createElement("section");
  sec.id = "tab3Tier";
  sec.className = "card hidden";
  sec.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">
      <div>
        <h3 style="margin:0">🏛️ Ngân hàng Câu hỏi 3 Tầng (PostgreSQL 16 FORCE RLS)</h3>
        <div id="t3AuthInfo" style="font-size:12.5px;color:#475569;margin-top:3px">Đang kiểm tra xác thực Cloud Core...</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button id="btnT3PushPending" type="button" class="btn btn-ok btn-sm">☁️ Nạp đề đã chuẩn hóa ở Tab 1 → Tầng 1</button>
        <button id="btnT3Reload" type="button" class="btn btn-outline btn-sm">↻ Tải lại dữ liệu</button>
      </div>
    </div>

    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
      <button type="button" class="btn btn-primary btn-sm" data-t3-pane="personal">👤 Tầng 1: Kho Cá nhân (Chỉ mình tôi)</button>
      <button type="button" class="btn btn-outline btn-sm" data-t3-pane="group">👥 Tầng 2: Kho Nhóm Môn (Đồng thuận 100%)</button>
      <button type="button" class="btn btn-outline btn-sm" data-t3-pane="school">🏫 Tầng 3: Kho Toàn trường (Đúng Môn × Khối dạy)</button>
      <button type="button" class="btn btn-outline btn-sm" data-t3-pane="matrix" id="btnT3MatrixTab" style="display:none">🛡️ Ma trận Mù Toàn trường (Hội đồng/BGH)</button>
    </div>

    <div class="form-grid" style="margin-bottom:12px;background:#f8fafc;padding:10px 12px;border-radius:10px;border:1px solid #cbd5e1">
      <div>
        <label for="t3SubjectGroup">Nhóm Môn / Phân môn</label>
        <select id="t3SubjectGroup"></select>
      </div>
      <div>
        <label for="t3Grade">Khối lớp</label>
        <select id="t3Grade">
          <option value="">Tất cả khối được phép</option>
          <option value="6">Khối 6</option>
          <option value="7">Khối 7</option>
          <option value="8" selected>Khối 8</option>
          <option value="9">Khối 9</option>
        </select>
      </div>
      <div style="display:flex;align-items:flex-end">
        <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer;margin:0">
          <input type="checkbox" id="t3ExCommon" />
          <span>Ẩn câu đã thi chung toàn trường (ở Tầng 3)</span>
        </label>
      </div>
    </div>

    <div id="t3Notice" class="alert hidden"></div>
    <div id="t3ListBox"><p style="color:#64748b">Chọn phân kho để xem câu hỏi...</p></div>

    <!-- Hop thoai sua cau hoi (chi tac gia o Tang 1 hoac NEEDS_REVISION) -->
    <div id="t3EditModal" class="hidden" style="position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px">
      <div style="background:#fff;border-radius:12px;max-width:740px;width:100%;max-height:88vh;overflow-y:auto;padding:18px;box-shadow:0 20px 50px rgba(0,0,0,.25)">
        <h4 style="margin:0 0 10px">✏️ Tác giả chỉnh sửa câu hỏi (Lưu phiên bản mới — Giữ nguyên bản chụp đề đã thi)</h4>
        <input type="hidden" id="t3EditQid" />
        <label style="font-size:13px;font-weight:700">Nội dung câu hỏi (HTML / LaTeX)</label>
        <textarea id="t3EditStem" rows="4" style="width:100%;margin:4px 0 10px;padding:8px;border:1px solid #cbd5e1;border-radius:8px"></textarea>
        <label style="font-size:13px;font-weight:700">Hướng dẫn giải [HDG]</label>
        <textarea id="t3EditHdg" rows="3" style="width:100%;margin:4px 0 12px;padding:8px;border:1px solid #cbd5e1;border-radius:8px"></textarea>
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button type="button" id="btnT3EditCancel" class="btn btn-outline btn-sm">Đóng</button>
          <button type="button" id="btnT3EditSave" class="btn btn-ok btn-sm">💾 Lưu & Đồng bộ (Gửi duyệt lại nếu đang báo lỗi)</button>
        </div>
      </div>
    </div>
  `;
  $("mainContent").appendChild(sec);

  // Dong bo chuyen tab sach voi cac tab cu cua nganhang.html
  tabsBar.querySelectorAll(".tab-btn[data-tab]").forEach(btn => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      tabsBar.querySelectorAll(".tab-btn[data-tab]").forEach(b => b.classList.toggle("active", b === btn));
      ["tabBank", "tabAssemble", "tabVault", "tab3Tier"].forEach(id => {
        const el = $(id);
        if (el) el.classList.toggle("hidden", id !== target);
      });
      if (target === "tab3Tier") initAndLoad3Tier();
    });
  });

  const client = new CloudCoreClient();
  let activePane = "personal";
  let currentClaims = null;
  let cachedItems = [];

  function setNotice(msg, kind = "info") {
    const box = $("t3Notice");
    if (!msg) { box.classList.add("hidden"); return; }
    box.className = "alert alert-" + kind;
    box.textContent = msg;
    box.classList.remove("hidden");
  }

  function populateGroupOptions() {
    const sel = $("t3SubjectGroup");
    const groups = new Set();
    if (currentClaims && Array.isArray(currentClaims.subject_groups)) {
      currentClaims.subject_groups.forEach(g => groups.add(g));
    }
    if (currentClaims && Array.isArray(currentClaims.teaching_scopes)) {
      currentClaims.teaching_scopes.forEach(ts => {
        const parts = ts.split(":");
        groups.add(parts.length >= 3 ? (parts[0] + ":" + parts[1]) : parts[0]);
      });
    }
    // Lay them mon/phan mon tu Tab 1 neu co
    const bSubj = $("bSubject")?.value || "";
    const bTrk = $("bTrack")?.value || "";
    const curTab1Sg = makeSgKey(bSubj, bTrk);
    if (curTab1Sg) groups.add(curTab1Sg);

    const prev = sel.value;
    const arr = [...groups].filter(Boolean).sort();
    sel.innerHTML = (activePane === "matrix" ? '<option value="">Tất cả nhóm môn trong trường</option>' : "") +
      (arr.map(g => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join("") || '<option value="TOAN">TOAN</option>');
    if (prev && [...sel.options].some(o => o.value === prev)) sel.value = prev;
  }

  async function ensureAuthReady() {
    const authRes = await client.ensureFirebaseAuth({ timeoutMs: 4500 });
    if (!authRes.ok) {
      $("t3AuthInfo").innerHTML = `<span style="color:#b91c1c">⚠️ ${escapeHtml(authRes.message || "Chưa kết nối Cloud Core")}</span>`;
      return false;
    }
    currentClaims = authRes.claims || client.getJwtClaims() || {};
    const scopes = Array.isArray(currentClaims.scopes) ? currentClaims.scopes : [];
    const isAdmin = scopes.includes("school_admin") || scopes.includes("exam_board");
    $("btnT3MatrixTab").style.display = isAdmin ? "" : "none";
    const sgs = (currentClaims.subject_groups || []).join(", ") || "Chưa khai báo";
    const tss = (currentClaims.teaching_scopes || []).join(", ") || "Chưa phân công khối";
    $("t3AuthInfo").innerHTML = `✅ Đã xác thực Cloud Core: <b>${escapeHtml(currentClaims.name || currentClaims.email || currentClaims.uid)}</b> • Nhóm môn Tầng 2: <code>${escapeHtml(sgs)}</code> • Phạm vi Tầng 3: <code>${escapeHtml(tss)}</code>`;
    populateGroupOptions();
    return true;
  }

  async function pushPendingToTier1() {
    const ok = await ensureAuthReady();
    if (!ok) return setNotice("Chưa xác thực được Cloud Core để lưu vào Tầng 1.", "err");
    const pending = window.__esNormalizerHost && window.__esNormalizerHost.getPending ? window.__esNormalizerHost.getPending() : null;
    const qs = (pending && Array.isArray(pending.questions)) ? pending.questions.filter(q => !(q.errors && q.errors.length)) : [];
    if (!qs.length) {
      return setNotice("Chưa có câu hỏi hợp lệ nào đang nạp ở Tab 1 (hãy nạp tệp Word / dán văn bản và bấm Chuẩn hóa đề trước).", "warn");
    }
    const grade = Number($("bGrade")?.value || $("t3Grade")?.value || 8);
    const sg = makeSgKey($("bSubject")?.value || $("t3SubjectGroup")?.value || "TOAN", $("bTrack")?.value || "");
    const folderPath = [$("bChapter")?.value?.trim(), $("bLesson")?.value?.trim()].filter(Boolean);
    const mapped = qs.map(q => ({
      type: q.type || "mc",
      level: q.level || "NB",
      stem_html: q.stem_html || q.stem || "",
      options: q.options || [],
      tf_statements: q.tf_statements || [],
      correct_index: q.correct_index,
      tf_answers: q.tf_answers,
      short_answer: q.short_answer,
      hdg_html: q.hdg || "",
      folder_path: folderPath.length ? folderPath : ["Kho cá nhân"],
      variant_group_id: q.variant_group_id || null,
      estimated_sec: Number(q.estimated_sec || 90)
    }));
    try {
      setNotice(`Đang lưu ${mapped.length} câu hỏi chuẩn hóa vào Kho Tầng 1 [${sg} • Khối ${grade}]...`, "info");
      const res = await client.importPersonalQuestions({ subject_group: sg, grade, items: mapped });
      setNotice(`✅ Đã lưu thành công ${res.imported_count} câu vào Tầng 1 (Kho riêng của bạn — chỉ mình bạn thấy)!`, "ok");
      if (window.__esNormalizerHost && window.__esNormalizerHost.showMsg) {
        window.__esNormalizerHost.showMsg(`✅ Đã lưu ${res.imported_count} câu vào Kho Tầng 1 (Cloud Core RLS)!`, "ok");
      }
      if (!$("tab3Tier").classList.contains("hidden")) {
        activePane = "personal";
        await loadActivePane();
      }
    } catch (e) {
      setNotice("Lỗi lưu Tầng 1: " + (e.message || e), "err");
    }
  }

  async function loadActivePane() {
    const ok = await ensureAuthReady();
    if (!ok) return;
    setNotice("");
    const sg = $("t3SubjectGroup").value;
    const gr = $("t3Grade").value;
    $("t3ListBox").innerHTML = '<p style="color:#64748b">Đang tải dữ liệu từ Cloud Core...</p>';
    try {
      let res;
      if (activePane === "personal") {
        const q = new URLSearchParams();
        if (sg) q.set("subject_group", sg);
        if (gr) q.set("grade", gr);
        res = await client.listPersonalQuestions(q.toString());
      } else if (activePane === "group") {
        const q = new URLSearchParams({ subject_group: sg || "TOAN" });
        if (gr) q.set("grade", gr);
        res = await client.listGroupQuestions(q.toString());
      } else if (activePane === "school") {
        if (!sg || !gr) {
          $("t3ListBox").innerHTML = '<div class="alert alert-warn">Hãy chọn cả <b>Nhóm Môn</b> và <b>Khối lớp</b> bạn được phân công giảng dạy để xem Kho Tầng 3.</div>';
          return;
        }
        const q = new URLSearchParams({ subject_group: sg, grade: gr });
        if ($("t3ExCommon").checked) q.set("exclude_used_in", "SCHOOL_COMMON_EXAM");
        res = await client.listSchoolQuestions(q.toString());
      } else {
        const q = new URLSearchParams({ mode: "matrix" });
        if (sg) q.set("subject_group", sg);
        if (gr) q.set("grade", gr);
        res = await client.listSchoolQuestions(q.toString());
      }

      cachedItems = res.items || [];
      if (!cachedItems.length) {
        $("t3ListBox").innerHTML = '<div class="alert alert-info">Chưa có câu hỏi nào trong phân kho & bộ lọc này.</div>';
        return;
      }

      const myUid = currentClaims?.uid || "";
      $("t3ListBox").innerHTML = cachedItems.map((q, idx) => {
        let acts = "";
        if (activePane === "personal") {
          if (q.can_edit) acts += `<button class="btn btn-outline btn-sm" data-t3-act="edit" data-qid="${escapeHtml(q.question_id)}">✏️ Sửa</button>`;
          if (q.tier === "PERSONAL") {
            acts += `<button class="btn btn-primary btn-sm" data-t3-act="share" data-qid="${escapeHtml(q.question_id)}">📤 Chia sẻ Nhóm môn</button>`;
            acts += `<button class="btn btn-danger btn-sm" data-t3-act="del" data-qid="${escapeHtml(q.question_id)}">🗑️ Xóa</button>`;
          }
        } else if (activePane === "group") {
          const alreadyVoted = (q.approvals || []).some(a => a.uid === myUid && Number(a.rev) === Number(q.current_rev));
          if (q.tier === "GROUP_PENDING" && !alreadyVoted) {
            acts += `<button class="btn btn-ok btn-sm" data-t3-act="approve" data-qid="${escapeHtml(q.question_id)}">✅ Đồng ý duyệt</button>`;
          }
          if (q.tier === "GROUP_APPROVED" || q.tier === "GROUP_PENDING") {
            acts += `<button class="btn btn-outline btn-sm" data-t3-act="report" data-qid="${escapeHtml(q.question_id)}">🚩 Báo lỗi</button>`;
          }
          if (q.tier === "NEEDS_REVISION" && q.author_uid === myUid) {
            acts += `<button class="btn btn-primary btn-sm" data-t3-act="edit" data-qid="${escapeHtml(q.question_id)}">✏️ Tác giả sửa & Gửi duyệt lại</button>`;
          }
        } else if (activePane === "school") {
          acts += '<span style="font-size:12px;color:#475569">🔒 Chỉ xem / lấy đề (Không sửa tại Tầng 3)</span>';
        }
        return renderTierCard(q, idx, acts, activePane !== "matrix");
      }).join("");

      try { hydrateSafeMath($("t3ListBox")); } catch {}

      $("t3ListBox").querySelectorAll("[data-t3-act]").forEach(btn => {
        btn.addEventListener("click", () => handleCardAction(btn.dataset.t3Act, btn.dataset.qid));
      });
    } catch (e) {
      const msg = e?.message || String(e);
      if (msg.includes("FORBIDDEN_TEACHING_SCOPE")) {
        $("t3ListBox").innerHTML = `<div class="alert alert-warn">🔒 <b>Bị khóa theo phân công giảng dạy:</b> Bạn không được phân công dạy <b>${escapeHtml(sg)} Khối ${escapeHtml(gr)}</b>. Phạm vi được phép: <code>${escapeHtml((currentClaims?.teaching_scopes || []).join(", ") || "Chưa phân công")}</code>.</div>`;
      } else if (msg.includes("FORBIDDEN_SUBJECT_GROUP")) {
        $("t3ListBox").innerHTML = `<div class="alert alert-warn">🔒 <b>Khóa chéo Môn/Phân môn:</b> Bạn không thuộc Nhóm môn <b>${escapeHtml(sg)}</b> nên không thể xem Kho Tầng 2 của môn này.</div>`;
      } else {
        $("t3ListBox").innerHTML = `<div class="alert alert-err">Lỗi tải dữ liệu 3 Tầng: ${escapeHtml(msg)}</div>`;
      }
    }
  }

  async function handleCardAction(act, qid) {
    try {
      if (act === "share") {
        const r = await client.shareQuestionToGroup(qid);
        setNotice(r.state?.school_published ? "✅ Đã đạt đồng thuận 100% và tự động đẩy lên Tầng 3 Toàn trường!" : "📤 Đã chia sẻ lên Tầng 2 — đang chờ 100% thành viên nhóm môn đồng ý duyệt.", "ok");
        await loadActivePane();
      } else if (act === "approve") {
        const r = await client.approveGroupQuestion(qid);
        setNotice(r.state?.school_published ? "🎉 Đủ 100% thành viên active đồng ý! Câu hỏi đã tự động đồng bộ vào Tầng 2 & Tầng 3." : `✅ Đã ghi nhận đồng ý (${r.consensus?.approved_count}/${r.consensus?.required_count} GV active).`, "ok");
        await loadActivePane();
      } else if (act === "report") {
        const reason = prompt("Nhập nội dung báo lỗi (câu sẽ tạm ngưng bốc ở Tầng 2 & 3 cho đến khi tác giả sửa và 100% nhóm duyệt lại):");
        if (!reason || !reason.trim()) return;
        await client.reportGroupQuestionError(qid, reason.trim());
        setNotice("🚩 Đã ghi nhận báo lỗi và tạm dừng bốc câu này vào đề mới. Đã chuyển về cho tác giả chỉnh sửa.", "warn");
        await loadActivePane();
      } else if (act === "del") {
        if (!confirm("Xóa vĩnh viễn câu hỏi này khỏi Kho Tầng 1 cá nhân?")) return;
        await client.deletePersonalQuestion(qid);
        setNotice("Đã xóa câu hỏi khỏi Kho Tầng 1.", "ok");
        await loadActivePane();
      } else if (act === "edit") {
        const item = cachedItems.find(x => x.question_id === qid);
        if (!item) return;
        $("t3EditQid").value = qid;
        $("t3EditStem").value = item.stem_html || "";
        $("t3EditHdg").value = item.hdg_html || "";
        $("t3EditModal").classList.remove("hidden");
      }
    } catch (e) {
      setNotice("Thao tác thất bại: " + (e?.message || e), "err");
    }
  }

  $("btnT3EditCancel").addEventListener("click", () => $("t3EditModal").classList.add("hidden"));
  $("btnT3EditSave").addEventListener("click", async () => {
    const qid = $("t3EditQid").value;
    if (!qid) return;
    try {
      const r = await client.reviseQuestion(qid, {
        stem_html: $("t3EditStem").value,
        hdg_html: $("t3EditHdg").value,
        resubmit_group: true
      });
      $("t3EditModal").classList.add("hidden");
      setNotice(r.state?.school_published ? "✅ Đã cập nhật phiên bản mới và tự đồng bộ cả 3 Tầng!" : `✅ Đã lưu phiên bản v${r.state?.current_rev} — chuyển về nhóm môn duyệt lại 100%.`, "ok");
      await loadActivePane();
    } catch (e) {
      setNotice("Lỗi lưu chỉnh sửa: " + (e?.message || e), "err");
    }
  });

  sec.querySelectorAll("[data-t3-pane]").forEach(btn => {
    btn.addEventListener("click", () => {
      activePane = btn.dataset.t3Pane;
      sec.querySelectorAll("[data-t3-pane]").forEach(b => {
        b.className = b === btn ? "btn btn-primary btn-sm" : "btn btn-outline btn-sm";
      });
      populateGroupOptions();
      loadActivePane();
    });
  });

  $("t3SubjectGroup").addEventListener("change", loadActivePane);
  $("t3Grade").addEventListener("change", loadActivePane);
  $("t3ExCommon").addEventListener("change", loadActivePane);
  $("btnT3Reload").addEventListener("click", loadActivePane);
  $("btnT3PushPending").addEventListener("click", pushPendingToTier1);
  if ($("btnPushTier1Cloud")) $("btnPushTier1Cloud").addEventListener("click", pushPendingToTier1);

  async function initAndLoad3Tier() {
    await loadActivePane();
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mount3TierWorkspace);
} else {
  mount3TierWorkspace();
}
