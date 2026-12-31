// EduShield v9.0 — Danh mục Nhóm chức năng tiếng Việt dễ hiểu cho người vận hành

export const FEATURE_GROUPS = [
  {
    group_id: "BANK_EXAM",
    title: "Nhóm 1: Ngân hàng câu hỏi & Ra đề",
    items: [
      { key: "QUESTION_BANK_3TIER", name: "Ngân hàng câu hỏi 3 tầng", desc: "Kho cá nhân GV, kho tổ chuyên môn và kho đề cấp trường." },
      { key: "MATRIX_SPEC_BUILDER", name: "Ma trận & Bản đặc tả đề", desc: "Xây dựng ma trận NB/TH/VD/VDC và tự kiểm tra đủ câu hỏi trong kho." },
      { key: "FAST_TEST_MODE", name: "Kiểm tra nhanh 15 phút / Trên lớp", desc: "Tạo nhanh bài kiểm tra, trộn đề và cho HS vào làm bằng mã QR." }
    ]
  },
  {
    group_id: "EXAM_GRADING",
    title: "Nhóm 2: Tổ chức thi, Chống gian lận & Chấm bài",
    items: [
      { key: "BLIND_EXAM_VAULT", name: "Két sắt đề mù & Cứu hộ phòng thi", desc: "Khóa đề tới giờ thi, bù giờ / chuyển máy an toàn khi HS gặp sự cố." },
      { key: "A4_QR_ESSAY_GRADING", name: "Phiếu tự luận A4 mã QR & Chấm bài", desc: "In phiếu tự luận gắn mã QR định danh, nhập điểm tách phách chính xác." },
      { key: "AI_GRADING_ASSIST", name: "Trợ lý AI hỗ trợ chấm & kiểm định", desc: "Gợi ý nhận xét tự luận và rà soát lỗi đề thi." }
    ]
  },
  {
    group_id: "SCHOOL_OPS",
    title: "Nhóm 3: Vận hành Hội đồng thi & Phúc khảo (Trường học)",
    items: [
      { key: "STUDENT_BANK_ROLLOVER", name: "Kho Học sinh, Snapshot & Lên lớp", desc: "Quản lý danh sách HS toàn trường, khôi phục snapshot và kết chuyển năm học." },
      { key: "ADAPTIVE_DUTY_GUARD", name: "Xếp lịch Giám thị tự động (1–3 GT)", desc: "Phân công giám thị chéo môn, tự tránh trùng ca và trùng môn dạy." },
      { key: "REGRADE_WORKFLOW", name: "Quy trình Phúc khảo bài thi", desc: "Tiếp nhận đơn phúc khảo, lưu vết điểm trước/sau và hội đồng phê duyệt." }
    ]
  },
  {
    group_id: "SCALE_EXPANSION",
    title: "Nhóm 4: Quy mô mở rộng Đa điểm trường",
    items: [
      { key: "MULTI_CAMPUS_INTERLEVEL", name: "Đa điểm trường & Trường liên cấp", desc: "Quản trị nhiều cơ sở (CS1, CS2...) và liên cấp Tiểu học – THCS – THPT." }
    ]
  }
];

export const ALL_FEATURES = FEATURE_GROUPS.flatMap(g => g.items);
export const FEATURE_MAP = Object.fromEntries(ALL_FEATURES.map(it => [it.key, it]));

export const FEATURE_PRESETS = {
  INDIVIDUAL: ["QUESTION_BANK_3TIER", "FAST_TEST_MODE", "MATRIX_SPEC_BUILDER", "A4_QR_ESSAY_GRADING"],
  SCHOOL_STD: ["QUESTION_BANK_3TIER", "STUDENT_BANK_ROLLOVER", "ADAPTIVE_DUTY_GUARD", "MATRIX_SPEC_BUILDER", "BLIND_EXAM_VAULT", "A4_QR_ESSAY_GRADING", "REGRADE_WORKFLOW"],
  ALL: ALL_FEATURES.map(f => f.key)
};

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}

export function getFeatureLabel(key) {
  return FEATURE_MAP[key] ? FEATURE_MAP[key].name : String(key);
}

export function renderFeatureBadgesHtml(keys) {
  const arr = Array.isArray(keys) ? keys : [];
  if (!arr.length) return "<span style='color:#64748b;font-size:12px'>Chưa chọn chức năng</span>";
  return arr.map(k => `<span style="display:inline-block;background:#e0f2fe;color:#0369a1;padding:2px 8px;border-radius:99px;font-size:11px;font-weight:600;margin:2px 4px 2px 0">${esc(getFeatureLabel(k))}</span>`).join("");
}

export function renderFeatureCheckboxesHtml(prefix, selectedKeys = []) {
  const set = new Set(Array.isArray(selectedKeys) ? selectedKeys : []);
  return FEATURE_GROUPS.map(g => `
    <div style="border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;margin-bottom:10px;background:#fff">
      <div style="font-weight:700;font-size:13px;color:#0f172a;margin-bottom:6px;display:flex;justify-content:space-between;align-items:center">
        <span>${esc(g.title)}</span>
        <button type="button" class="sm sec" data-toggle-group="${esc(prefix)}:${esc(g.group_id)}" style="padding:2px 8px;font-size:11px">Tích/Bỏ nhóm</button>
      </div>
      ${g.items.map(it => `
        <label style="display:flex;align-items:flex-start;gap:8px;margin:6px 0;font-weight:400;color:#0f172a;cursor:pointer">
          <input type="checkbox" data-fg-prefix="${esc(prefix)}" data-fg-group="${esc(g.group_id)}" value="${esc(it.key)}" ${set.has(it.key) ? "checked" : ""} style="width:16px;height:16px;margin-top:2px;flex:0 0 auto" />
          <span>
            <b style="font-size:13px">${esc(it.name)}</b>
            <span style="display:block;font-size:12px;color:#64748b">${esc(it.desc)}</span>
          </span>
        </label>
      `).join("")}
    </div>
  `).join("");
}

export function getCheckedFeatureKeys(container, prefix) {
  if (!container) return [];
  const boxes = container.querySelectorAll(`input[type="checkbox"][data-fg-prefix="${prefix}"]:checked`);
  return [...boxes].map(b => b.value);
}

export function setCheckedFeatureKeys(container, prefix, keys) {
  if (!container) return;
  const set = new Set(Array.isArray(keys) ? keys : []);
  container.querySelectorAll(`input[type="checkbox"][data-fg-prefix="${prefix}"]`).forEach(b => {
    b.checked = set.has(b.value);
  });
}

export function bindGroupToggleButtons(container) {
  if (!container || container.dataset.fgBound === "1") return;
  container.dataset.fgBound = "1";
  container.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-toggle-group]");
    if (!btn) return;
    const [prefix, gid] = btn.dataset.toggleGroup.split(":");
    const boxes = [...container.querySelectorAll(`input[type="checkbox"][data-fg-prefix="${prefix}"][data-fg-group="${gid}"]`)];
    const allChecked = boxes.length > 0 && boxes.every(b => b.checked);
    boxes.forEach(b => { b.checked = !allChecked; });
  });
}