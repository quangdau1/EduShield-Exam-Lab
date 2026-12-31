// EduShield v9.0 — Danh mục Chức năng (công tắc gạt 2 cột theo đối tượng) & Bộ từ điển Việt hóa 100%

export const FEATURE_GROUPS = [
  {
    group_id: "COMMON_BANK",
    scope: "COMMON",
    badge: "Cá nhân & Tổ chức",
    title: "Ngân hàng câu hỏi & Biên soạn đề",
    items: [
      {
        key: "QUESTION_BANK_3TIER",
        scope: "COMMON",
        name: "Ngân hàng câu hỏi & Nhập đề Word",
        desc: "Quản lý kho câu hỏi theo môn, mức độ và nhập tệp Word/công thức."
      },
      {
        key: "MATRIX_SPEC_BUILDER",
        scope: "COMMON",
        name: "Ma trận, Đặc tả & Trộn đề tự động",
        desc: "Dựng ma trận kiểm tra, rà soát đủ câu hỏi và sinh nhiều mã đề."
      }
    ]
  },
  {
    group_id: "COMMON_TEST",
    scope: "COMMON",
    badge: "Cá nhân & Tổ chức",
    title: "Tổ chức kiểm tra, Chấm bài & AI",
    items: [
      {
        key: "FAST_TEST_MODE",
        scope: "COMMON",
        name: "Tổ chức kiểm tra mọi thời lượng",
        desc: "Tùy chỉnh thời gian (15', 45', 60', 90'...), mở phòng QR và tự chấm."
      },
      {
        key: "A4_QR_ESSAY_GRADING",
        scope: "COMMON",
        name: "Phiếu tự luận A4 mã QR & Chấm bài",
        desc: "In phiếu tự luận gắn mã QR định danh, nhập điểm tách phách."
      },
      {
        key: "AI_GRADING_ASSIST",
        scope: "COMMON",
        name: "Trợ lý AI kiểm định đề & gợi ý chấm",
        desc: "Phát hiện lỗi đề thi, gợi ý nhận xét và phân tích lỗ hổng kiến thức."
      }
    ]
  },
  {
    group_id: "ORG_COUNCIL",
    scope: "ORGANIZATION",
    badge: "Chỉ dành cho Tổ chức",
    title: "Quản trị Trường học & Hội đồng thi",
    items: [
      {
        key: "STUDENT_BANK_ROLLOVER",
        scope: "ORGANIZATION",
        name: "Kho Học sinh toàn trường & Lên lớp",
        desc: "Quản lý nhiều khối/lớp, sao lưu dự phòng và kết chuyển năm học."
      },
      {
        key: "ADAPTIVE_DUTY_GUARD",
        scope: "ORGANIZATION",
        name: "Phân công Giám thị tự động (1–3 GT)",
        desc: "Xếp lịch coi thi chéo môn, tự tránh trùng ca và trùng môn dạy."
      },
      {
        key: "BLIND_EXAM_VAULT",
        scope: "ORGANIZATION",
        name: "Két sắt đề bảo mật & Cứu hộ phòng thi",
        desc: "Niêm phong đề đến giờ thi, bù giờ và chuyển máy khi gặp sự cố."
      },
      {
        key: "REGRADE_WORKFLOW",
        scope: "ORGANIZATION",
        name: "Quy trình Phúc khảo cấp Hội đồng",
        desc: "Tiếp nhận đơn phúc khảo, lưu vết điểm trước/sau và phê duyệt."
      }
    ]
  },
  {
    group_id: "ORG_SCALE",
    scope: "ORGANIZATION",
    badge: "Chỉ dành cho Tổ chức",
    title: "Mở rộng Đa điểm trường",
    items: [
      {
        key: "MULTI_CAMPUS_INTERLEVEL",
        scope: "ORGANIZATION",
        name: "Đa điểm trường & Trường liên cấp",
        desc: "Quản trị nhiều cơ sở (CS1, CS2...) và liên cấp Tiểu học – THCS – THPT."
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

export const STATUS_VI = {
  ACTIVE: { label: "Đang hoạt động", cls: "st-active" },
  TRIAL: { label: "Đang dùng thử", cls: "st-trial" },
  GRACE: { label: "Ân hạn quá hạn", cls: "st-grace" },
  EXPIRED: { label: "Đã hết hạn", cls: "st-expired" },
  SUSPENDED: { label: "Đang tạm khóa", cls: "st-suspended" },
  NEW: { label: "Chờ duyệt", cls: "st-trial" },
  CONTACTED: { label: "Đã liên hệ", cls: "st-grace" },
  APPROVED: { label: "Đã duyệt", cls: "st-active" },
  AUTO_APPROVED: { label: "Tự động kích hoạt", cls: "st-active" },
  REJECTED: { label: "Đã từ chối", cls: "st-expired" },
  PENDING_PAYMENT: { label: "Chờ xác nhận tiền", cls: "st-grace" },
  PAID: { label: "Đã thu tiền", cls: "st-active" },
  CANCELLED: { label: "Đã hủy", cls: "st-expired" }
};

export const AUDIT_VI = {
  SAAS_SETTINGS_UPDATE: "Cập nhật thông tin liên hệ & ngân hàng",
  SAAS_PLAN_UPSERT: "Cập nhật gói dịch vụ",
  SAAS_TENANT_CREATE: "Cấp mới đơn vị sử dụng",
  SAAS_TENANT_EXTEND: "Gia hạn thời gian sử dụng",
  SAAS_TENANT_STATUS: "Thay đổi trạng thái khóa/mở đơn vị",
  SAAS_LEAD_REJECT: "Từ chối yêu cầu đăng ký",
  SAAS_ORDER_REJECT: "Từ chối đơn gia hạn"
};

export function translateStatus(code) {
  return STATUS_VI[String(code || "").toUpperCase()] || { label: String(code || "Không xác định"), cls: "st-trial" };
}

export function translateAuditAction(action) {
  return AUDIT_VI[action] || String(action || "Hoạt động quản trị");
}

export function tenantTypeLabel(t) {
  if (t === "INDIVIDUAL") return "Giáo viên cá nhân";
  if (t === "ANY") return "Tổ chức & Cá nhân";
  return "Tổ chức (Trường/Trung tâm)";
}

export function formatPlanPriceText(plan) {
  if (!plan) return "Thỏa thuận";
  if (plan.is_trial) return "Miễn phí dùng thử";
  const p = Number(plan.price_monthly_vnd || 0);
  if (p <= 0) return "Giá linh hoạt / Thỏa thuận";
  return p.toLocaleString("vi-VN") + " đ / tháng";
}

export function translateError(raw) {
  const msg = String(raw || "");
  if (/INVALID_CREDENTIALS|INVALID_LOGIN_CREDENTIALS|wrong-password|user-not-found/i.test(msg)) return "Sai email/tên đăng nhập hoặc mật khẩu.";
  if (/SUPER_ADMIN_REQUIRED/i.test(msg)) return "Tài khoản này chưa được cấp quyền Quản trị Hệ thống.";
  if (/UNAUTHORIZED/i.test(msg)) return "Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.";
  if (/SCHOOL_NAME_REQUIRED/i.test(msg)) return "Vui lòng nhập tên đơn vị hoặc họ tên giáo viên.";
  if (/SCHOOL_CODE_EXISTS/i.test(msg)) return "Mã đơn vị này đã tồn tại trên hệ thống, vui lòng chọn mã khác hoặc để trống để tự tạo.";
  if (/PLAN_CODE_REQUIRED/i.test(msg)) return "Vui lòng nhập tên gói dịch vụ.";
  if (/REASON_REQUIRED/i.test(msg)) return "Vui lòng nhập lý do thực hiện để lưu vào nhật ký.";
  if (/MISSING_REQUIRED_FIELDS/i.test(msg)) return "Vui lòng điền đầy đủ Tên đơn vị, Số điện thoại và Email.";
  if (/LEAD_ALREADY_APPROVED/i.test(msg)) return "Yêu cầu đăng ký này đã được duyệt trước đó.";
  if (/ORDER_ALREADY_PAID/i.test(msg)) return "Đơn gia hạn này đã được xác nhận thanh toán trước đó.";
  if (/unauthorized-domain/i.test(msg)) return "Tên miền hiện tại chưa được cấp phép đăng nhập bằng Google trong cài đặt Firebase.";
  if (/Failed to fetch|NetworkError/i.test(msg)) return "Không kết nối được tới máy chủ. Vui lòng kiểm tra mạng và thử lại.";
  return msg;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}

export function getFeatureLabel(key) {
  return FEATURE_MAP[key] ? FEATURE_MAP[key].name : String(key);
}

export function renderFeatureBadgesHtml(keys) {
  const arr = Array.isArray(keys) ? keys : [];
  if (!arr.length) return "<span style='color:#64748b;font-size:12px'>Chưa chọn chức năng</span>";
  return arr.map(k => `<span class="ft-chip">${esc(getFeatureLabel(k))}</span>`).join("");
}

export function renderFeatureCheckboxesHtml(prefix, selectedKeys = [], tenantType = "ORGANIZATION") {
  const set = new Set(Array.isArray(selectedKeys) ? selectedKeys : []);
  const groups = getGroupsForTenantType(tenantType);
  return groups.map(g => {
    const isOrg = g.scope === "ORGANIZATION";
    return `
      <div class="fg-section">
        <div class="fg-section-hd">
          <span>${esc(g.title)} <span class="fg-badge ${isOrg ? "org" : "cm"}">${esc(g.badge)}</span></span>
          <button type="button" class="btn btn-xs btn-ghost" data-toggle-group="${esc(prefix)}:${esc(g.group_id)}">Bật / Tắt nhóm</button>
        </div>
        <div class="fg-grid">
          ${g.items.map(it => {
            const on = set.has(it.key);
            return `
              <label class="sw-card ${on ? "is-on" : ""}">
                <div class="sw-text">
                  <b>${esc(it.name)}</b>
                  <small>${esc(it.desc)}</small>
                </div>
                <span class="sw-wrap">
                  <input type="checkbox" data-fg-prefix="${esc(prefix)}" data-fg-group="${esc(g.group_id)}" value="${esc(it.key)}" ${on ? "checked" : ""} />
                  <span class="sw-track"></span>
                </span>
              </label>
            `;
          }).join("")}
        </div>
      </div>
    `;
  }).join("");
}

export function getCheckedFeatureKeys(container, prefix) {
  if (!container) return [];
  return [...container.querySelectorAll(`input[type="checkbox"][data-fg-prefix="${prefix}"]:checked`)].map(b => b.value);
}

export function setCheckedFeatureKeys(container, prefix, keys) {
  if (!container) return;
  const set = new Set(Array.isArray(keys) ? keys : []);
  container.querySelectorAll(`input[type="checkbox"][data-fg-prefix="${prefix}"]`).forEach(b => {
    b.checked = set.has(b.value);
    b.closest(".sw-card")?.classList.toggle("is-on", b.checked);
  });
}

export function bindGroupToggleButtons(container, onChangeCb = null) {
  if (!container) return;
  if (onChangeCb) container._onFgChange = onChangeCb;
  if (container.dataset.fgBound === "1") return;
  container.dataset.fgBound = "1";
  container.addEventListener("change", (ev) => {
    const inp = ev.target.closest('input[type="checkbox"][data-fg-prefix]');
    if (!inp) return;
    inp.closest(".sw-card")?.classList.toggle("is-on", inp.checked);
    if (typeof container._onFgChange === "function") container._onFgChange();
  });
  container.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-toggle-group]");
    if (!btn) return;
    const [prefix, gid] = btn.dataset.toggleGroup.split(":");
    const boxes = [...container.querySelectorAll(`input[type="checkbox"][data-fg-prefix="${prefix}"][data-fg-group="${gid}"]`)];
    const allChecked = boxes.length > 0 && boxes.every(b => b.checked);
    boxes.forEach(b => {
      b.checked = !allChecked;
      b.closest(".sw-card")?.classList.toggle("is-on", b.checked);
    });
    if (typeof container._onFgChange === "function") container._onFgChange();
  });
}