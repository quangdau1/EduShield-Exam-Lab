// EduShield v9.0 — Danh mục Nhóm chức năng tách bạch theo Đối tượng (Cá nhân vs Tổ chức)

export const FEATURE_GROUPS = [
  {
    group_id: "COMMON_BANK",
    scope: "COMMON",
    badge: "Cá nhân & Tổ chức",
    title: "Nhóm 1: Ngân hàng câu hỏi & Biên soạn đề thi",
    items: [
      {
        key: "QUESTION_BANK_3TIER",
        scope: "COMMON",
        name: "Ngân hàng câu hỏi & Nhập đề Word/LaTeX",
        desc: "Quản lý kho câu hỏi theo môn, chủ đề, mức độ (NB, TH, VD, VDC), nhập file Word/ảnh/công thức và chia sẻ kho."
      },
      {
        key: "MATRIX_SPEC_BUILDER",
        scope: "COMMON",
        name: "Ma trận đề, Bản đặc tả & Trộn đề tự động",
        desc: "Xây dựng ma trận kiểm tra, tự kiểm tra đủ câu hỏi trong kho và sinh nhiều mã đề ngẫu nhiên."
      }
    ]
  },
  {
    group_id: "COMMON_TEST",
    scope: "COMMON",
    badge: "Cá nhân & Tổ chức",
    title: "Nhóm 2: Tổ chức kiểm tra, Chấm bài & Thống kê",
    items: [
      {
        key: "FAST_TEST_MODE",
        scope: "COMMON",
        name: "Tổ chức kiểm tra trực tuyến / Phòng máy (Tùy chỉnh mọi thời lượng)",
        desc: "Tự do đặt thời gian làm bài (15', 45', 60', 90'...), mở phòng bằng mã QR/mã phòng, chấm trắc nghiệm và thống kê điểm ngay."
      },
      {
        key: "A4_QR_ESSAY_GRADING",
        scope: "COMMON",
        name: "Phiếu tự luận A4 mã QR & Chấm bài",
        desc: "In phiếu trả lời tự luận gắn mã QR định danh, hỗ trợ nhập điểm tách phách và tổng hợp kết quả."
      },
      {
        key: "AI_GRADING_ASSIST",
        scope: "COMMON",
        name: "Trợ lý AI kiểm định đề & gợi ý chấm",
        desc: "Hỗ trợ rà soát lỗi câu hỏi, gợi ý nhận xét bài tự luận và phân tích lỗ hổng kiến thức."
      }
    ]
  },
  {
    group_id: "ORG_COUNCIL",
    scope: "ORGANIZATION",
    badge: "Chỉ dành cho Tổ chức",
    title: "Nhóm 3: Quản trị Trường học & Hội đồng thi tập trung",
    items: [
      {
        key: "STUDENT_BANK_ROLLOVER",
        scope: "ORGANIZATION",
        name: "Kho Học sinh toàn trường, Snapshot & Lên lớp",
        desc: "Quản lý danh sách học sinh nhiều khối/lớp, sao lưu trạng thái (Snapshot) và kết chuyển năm học mới."
      },
      {
        key: "ADAPTIVE_DUTY_GUARD",
        scope: "ORGANIZATION",
        name: "Phân công Giám thị tự động (1–3 GT/phòng)",
        desc: "Tự động xếp lịch coi thi chéo môn, chống trùng ca thi và trùng môn giảng dạy."
      },
      {
        key: "BLIND_EXAM_VAULT",
        scope: "ORGANIZATION",
        name: "Két sắt đề thi bảo mật & Cứu hộ phòng thi",
        desc: "Niêm phong đề đến đúng giờ thi, bù giờ và chuyển máy an toàn khi thí sinh gặp sự cố."
      },
      {
        key: "REGRADE_WORKFLOW",
        scope: "ORGANIZATION",
        name: "Quy trình Phúc khảo cấp Hội đồng",
        desc: "Tiếp nhận đơn phúc khảo, lưu vết điểm trước/sau và phê duyệt theo cấp Hội đồng thi."
      }
    ]
  },
  {
    group_id: "ORG_SCALE",
    scope: "ORGANIZATION",
    badge: "Chỉ dành cho Tổ chức",
    title: "Nhóm 4: Quy mô mở rộng Đa điểm trường",
    items: [
      {
        key: "MULTI_CAMPUS_INTERLEVEL",
        scope: "ORGANIZATION",
        name: "Đa điểm trường & Trường liên cấp",
        desc: "Quản trị đồng bộ nhiều cơ sở (CS1, CS2...) và liên cấp Tiểu học – THCS – THPT."
      }
    ]
  }
];

export const ALL_FEATURES = FEATURE_GROUPS.flatMap(g => g.items);
export const FEATURE_MAP = Object.fromEntries(ALL_FEATURES.map(it => [it.key, it]));

export function getGroupsForTenantType(tenantType) {
  if (tenantType === "INDIVIDUAL") {
    return FEATURE_GROUPS.filter(g => g.scope === "COMMON" || g.scope === "INDIVIDUAL");
  }
  return FEATURE_GROUPS;
}

export function getAllowedKeysForTenantType(tenantType) {
  return getGroupsForTenantType(tenantType).flatMap(g => g.items.map(i => i.key));
}

export const FEATURE_PRESETS = {
  INDIVIDUAL: ["QUESTION_BANK_3TIER", "MATRIX_SPEC_BUILDER", "FAST_TEST_MODE", "A4_QR_ESSAY_GRADING"],
  INDIVIDUAL_ALL: getAllowedKeysForTenantType("INDIVIDUAL"),
  SCHOOL_STD: ["QUESTION_BANK_3TIER", "MATRIX_SPEC_BUILDER", "FAST_TEST_MODE", "A4_QR_ESSAY_GRADING", "STUDENT_BANK_ROLLOVER", "ADAPTIVE_DUTY_GUARD", "BLIND_EXAM_VAULT", "REGRADE_WORKFLOW"],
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

export function renderFeatureCheckboxesHtml(prefix, selectedKeys = [], tenantType = "ORGANIZATION") {
  const set = new Set(Array.isArray(selectedKeys) ? selectedKeys : []);
  const groups = getGroupsForTenantType(tenantType);
  const scopeBanner = tenantType === "INDIVIDUAL"
    ? `<div style="background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;padding:8px 10px;border-radius:8px;font-size:12px;margin-bottom:10px">Đang hiển thị <b>chức năng dành cho Giáo viên Cá nhân</b> (các nghiệp vụ Hội đồng thi / Giám thị / Đa điểm trường của Tổ chức đã được ẩn để tránh tích nhầm).</div>`
    : `<div style="background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;padding:8px 10px;border-radius:8px;font-size:12px;margin-bottom:10px">Đang hiển thị <b>đầy đủ chức năng cho Tổ chức (Trường học / Trung tâm)</b> gồm nhóm dùng chung và nhóm Hội đồng thi.</div>`;

  return scopeBanner + groups.map(g => {
    const isOrg = g.scope === "ORGANIZATION";
    const badgeBg = isOrg ? "#fef3c7" : "#e0f2fe";
    const badgeCol = isOrg ? "#92400e" : "#0369a1";
    return `
      <div style="border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;margin-bottom:10px;background:#fff">
        <div style="font-weight:700;font-size:13px;color:#0f172a;margin-bottom:6px;display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
          <span>${esc(g.title)} <span style="background:${badgeBg};color:${badgeCol};font-size:10px;padding:2px 7px;border-radius:99px;font-weight:700;margin-left:4px">${esc(g.badge)}</span></span>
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
    `;
  }).join("");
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