import { db, ref, get, set, update } from "./firebase-core.js";
import { escapeHtml, hasRole, hasAnyRole, writeAuditLog } from "./rbac.js";

export const BANK_PERM_LIST = [
  { key: "approve_group",  label: "Duyệt câu Kho Nhóm / Khối" },
  { key: "approve_school", label: "Thẩm định & Duyệt Kho Toàn trường" },
  { key: "manage_tree",    label: "Quản trị & Khóa Cây phân cấp" },
  { key: "resolve_dup",    label: "Quét trùng & Phân xử lệch đáp án" },
  { key: "archive_q",      label: "Lưu trữ (Xóa mềm) & Khôi phục" }
];

export const PERM_PRESETS = {
  group_lead:   { label: "Nhóm trưởng Khối",          perms: ["approve_group", "manage_tree", "resolve_dup"] },
  school_rev:   { label: "Ủy viên Thẩm định Trường",  perms: ["approve_school", "resolve_dup", "archive_q"] },
  full_rev:     { label: "Toàn quyền Thẩm định Môn",  perms: ["approve_group", "approve_school", "manage_tree", "resolve_dup", "archive_q"] }
};

export const DEFAULT_QBANK_CONFIG = {
  tree_policy: "guarded",       // open | guarded | strict
  block_self_approve: true,     // chan tu duyet cau cua chinh minh
  required_approvals: 1         // 1 hoac 2 chu ky tham dinh
};

export function isSysAdmin(profile) { return hasRole(profile, "sys_admin"); }
export function isAdminOrBoard(profile) { return hasAnyRole(profile, ["sys_admin", "exam_board"]); }

export function hasBankPerm(profile, permKey, grade, subject) {
  if (!profile) return false;
  if (isAdminOrBoard(profile)) return true;
  if (hasRole(profile, "dept_head") && profile.scopes && profile.scopes.subjects && profile.scopes.subjects[subject] === true) {
    return true;
  }
  const bp = profile.bank_perms && profile.bank_perms[permKey];
  if (!bp || typeof bp !== "object") return false;
  const now = Date.now();
  const keys = ["ALL", subject, subject + "_" + grade];
  return keys.some(k => typeof bp[k] === "number" && bp[k] >= now);
}

export function canApproveQuestion(profile, userUid, q, tier, grade, subject, cfg = DEFAULT_QBANK_CONFIG) {
  if (!profile || !q) return { ok: false, reason: "Chưa đăng nhập" };
  if (tier === "personal") return { ok: true, reason: "" };
  const permKey = tier === "school" ? "approve_school" : "approve_group";
  if (!hasBankPerm(profile, permKey, grade, subject)) {
    return { ok: false, reason: "Không có quyền thẩm định nhánh này" };
  }
  if (!isSysAdmin(profile) && cfg && cfg.block_self_approve) {
    if (q.author_uid && q.author_uid === userUid) {
      return { ok: false, reason: "Đang bật Chống tự duyệt (cần đồng nghiệp duyệt chéo)" };
    }
  }
  const reqN = Number((cfg && cfg.required_approvals) || 1);
  if (reqN >= 2 && q.approvals && q.approvals[userUid]) {
    return { ok: false, reason: "Bạn đã ký thẩm định câu này (đang chờ người thứ 2)" };
  }
  return { ok: true, reason: "" };
}

export function canModifyTreeNode(profile, userUid, node, cfg, grade, subject, hasOthersQs = false) {
  if (!profile) return false;
  if (hasBankPerm(profile, "manage_tree", grade, subject)) return true;
  const policy = (cfg && cfg.tree_policy) || "guarded";
  if (policy === "strict") return false;
  if (node && node.locked) return false;
  if (policy === "open") return !hasOthersQs;
  // guarded: chi sua/xoa nhanh do minh tao khi chua co cau cua nguoi khac
  return Boolean(node && node.created_by === userUid && !hasOthersQs);
}

export function canCreateTreeNode(profile, cfg, grade, subject) {
  if (!profile) return false;
  if (hasBankPerm(profile, "manage_tree", grade, subject)) return true;
  const policy = (cfg && cfg.tree_policy) || "guarded";
  return policy !== "strict";
}

export async function loadQbankConfig(grade, subject) {
  try {
    const snap = await get(ref(db, "mobile_qbank_config/" + grade + "/" + subject));
    const val = snap.val();
    return val ? { ...DEFAULT_QBANK_CONFIG, ...val } : { ...DEFAULT_QBANK_CONFIG };
  } catch {
    return { ...DEFAULT_QBANK_CONFIG };
  }
}

export async function openDelegationModal({ grade, subject, currentUser, currentProfile, onSaved }) {
  if (!isAdminOrBoard(currentProfile)) return alert("Chỉ Admin hoặc Hội đồng thi / BGH mới mở được bảng phân công thẩm định.");
  let modal = document.getElementById("v48DelegModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "v48DelegModal";
    modal.style.cssText = "display:none;position:fixed;inset:0;background:rgba(15,23,42,.65);z-index:9999;align-items:center;justify-content:center;padding:14px";
    document.body.appendChild(modal);
  }
  modal.style.display = "flex";
  modal.innerHTML = '<div style="background:#fff;width:min(880px,100%);max-height:92vh;overflow:auto;border-radius:14px;padding:18px;box-shadow:0 24px 60px rgba(0,0,0,.35)">Đang tải danh sách giáo viên &amp; chính sách kho...</div>';

  const [uSnap, cfg] = await Promise.all([
    get(ref(db, "mobile_users")),
    loadQbankConfig(grade, subject)
  ]);
  const usersMap = uSnap.val() || {};
  const usersList = Object.entries(usersMap)
    .filter(([, u]) => u && u.disabled !== true)
    .map(([uid, u]) => ({ uid, ...u }))
    .sort((a, b) => String(a.full_name || a.email || "").localeCompare(String(b.full_name || b.email || ""), "vi"));

  const scopeKeySubj = subject;
  const scopeKeyGrade = subject + "_" + grade;
  const fmtExp = ts => {
    if (!ts) return "";
    if (ts >= 9000000000000) return "Vô thời hạn";
    const d = new Date(ts);
    return (ts < Date.now() ? "[Hết hạn] " : "Đến ") + d.toLocaleDateString("vi-VN");
  };

  function renderModal() {
    const scopeOpts =
      '<option value="' + escapeHtml(scopeKeyGrade) + '">Chỉ Môn ' + escapeHtml(subject) + ' - Khối ' + escapeHtml(grade) + '</option>' +
      '<option value="' + escapeHtml(scopeKeySubj) + '">Toàn Môn ' + escapeHtml(subject) + ' (mọi khối)</option>' +
      '<option value="ALL">Toàn trường (mọi môn &amp; khối)</option>';

    const userOpts = usersList.map(u => {
      const lbl = (u.full_name || u.email || u.uid) + (u.email ? " (" + u.email + ")" : "");
      return '<option value="' + escapeHtml(u.uid) + '">' + escapeHtml(lbl) + '</option>';
    }).join("");

    const activeRows = usersList.map(u => {
      const bp = u.bank_perms || {};
      const tags = [];
      for (const p of BANK_PERM_LIST) {
        const obj = bp[p.key];
        if (!obj) continue;
        for (const [sc, exp] of Object.entries(obj)) {
          if (typeof exp !== "number") continue;
          const isRel = sc === "ALL" || sc === scopeKeySubj || sc === scopeKeyGrade;
          if (!isRel) continue;
          const expired = exp < Date.now();
          tags.push('<span class="badge" style="background:' + (expired ? '#fee2e2;color:#991b1b' : '#dbeafe;color:#1e40af') + ';margin:2px">' +
            escapeHtml(p.label) + ' [' + escapeHtml(sc) + ' - ' + fmtExp(exp) + ']</span>');
        }
      }
      if (!tags.length) return "";
      return '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:6px;background:#fff">' +
        '<div><b>' + escapeHtml(u.full_name || u.email || u.uid) + '</b><div style="margin-top:3px">' + tags.join(" ") + '</div></div>' +
        '<button type="button" class="btn btn-danger btn-sm" data-revoke-uid="' + escapeHtml(u.uid) + '">Thu hồi</button></div>';
    }).filter(Boolean).join("") || '<div style="font-size:12.5px;color:#64748b">Chưa có giáo viên nào được phân công thẩm định riêng cho nhánh này (Admin / BGH / Tổ trưởng vẫn có quyền mặc định).</div>';

    modal.innerHTML =
      '<div style="background:#fff;width:min(900px,100%);max-height:92vh;overflow:auto;border-radius:14px;padding:18px;box-shadow:0 24px 60px rgba(0,0,0,.35)">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #e2e8f0;padding-bottom:10px;margin-bottom:12px">' +
          '<div><h3 style="margin:0;color:#1e3a8a">Phân công Thẩm định &amp; Chính sách Kho (' + escapeHtml(subject) + ' - Khối ' + escapeHtml(grade) + ')</h3>' +
          '<div style="font-size:12.5px;color:#475569">Linh hoạt ủy quyền duyệt, khóa cây, phân xử câu trùng theo phạm vi và thời hạn — bảo vệ đồng bộ trên Firebase Rules.</div></div>' +
          '<button type="button" id="v48DelegClose" class="btn btn-outline btn-sm">Đóng</button>' +
        '</div>' +

        '<div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:12px;margin-bottom:14px">' +
          '<div style="font-weight:700;font-size:13.5px;color:#0f172a;margin-bottom:8px">1. Cấp / Cập nhật quyền Thẩm định cho Giáo viên</div>' +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px;margin-bottom:8px">' +
            '<div><label style="font-size:12px">Chọn Giáo viên</label><select id="v48DelUid">' + userOpts + '</select></div>' +
            '<div><label style="font-size:12px">Phạm vi áp dụng</label><select id="v48DelScope">' + scopeOpts + '</select></div>' +
            '<div><label style="font-size:12px">Thời hạn ủy quyền</label>' +
              '<select id="v48DelExp">' +
                '<option value="perm">Vô thời hạn (cả năm học)</option>' +
                '<option value="7">7 ngày (đợt rà soát ngắn)</option>' +
                '<option value="30">30 ngày (đợt thi giữa/cuối kỳ)</option>' +
                '<option value="90">90 ngày (1 học kỳ)</option>' +
              '</select></div>' +
          '</div>' +
          '<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:8px">' +
            '<span style="font-size:12px;color:#475569">Chọn nhanh mẫu:</span>' +
            Object.entries(PERM_PRESETS).map(([k, p]) => '<button type="button" class="btn btn-outline btn-sm" data-preset="' + k + '">' + escapeHtml(p.label) + '</button>').join("") +
          '</div>' +
          '<div style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:10px">' +
            BANK_PERM_LIST.map(p => '<label style="display:inline-flex;align-items:center;gap:6px;width:auto;margin:0;font-size:12.5px;cursor:pointer"><input type="checkbox" style="width:16px;height:16px" data-pchk="' + p.key + '" /> ' + escapeHtml(p.label) + '</label>').join("") +
          '</div>' +
          '<button type="button" id="v48DelGrantBtn" class="btn btn-primary btn-sm">Lưu phân công cho GV này</button>' +
        '</div>' +

        '<div style="margin-bottom:14px">' +
          '<div style="font-weight:700;font-size:13px;color:#1e3a8a;margin-bottom:6px">Danh sách đang được phân công tại ' + escapeHtml(subject) + ' - Khối ' + escapeHtml(grade) + '</div>' +
          activeRows +
        '</div>' +

        '<div style="background:#eff6ff;border:1px solid #93c5fd;border-radius:10px;padding:12px">' +
          '<div style="font-weight:700;font-size:13.5px;color:#1e3a8a;margin-bottom:8px">2. Chính sách vận hành Kho (' + escapeHtml(subject) + ' - Khối ' + escapeHtml(grade) + ')</div>' +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin-bottom:10px">' +
            '<div><label style="font-size:12px">Chế độ bảo vệ Cây phân cấp (Kho Nhóm)</label>' +
              '<select id="v48CfgTree">' +
                '<option value="guarded"' + (cfg.tree_policy === "guarded" ? " selected" : "") + '>Có bảo vệ (Khuyên dùng - GV thêm nhánh &amp; sửa nhánh mình tạo)</option>' +
                '<option value="open"' + (cfg.tree_policy === "open" ? " selected" : "") + '>Mở hoàn toàn (Mọi GV trong nhóm cùng sửa cây)</option>' +
                '<option value="strict"' + (cfg.tree_policy === "strict" ? " selected" : "") + '>Chặt (Chỉ người có quyền Quản trị cây được tạo/sửa cây)</option>' +
              '</select></div>' +
            '<div><label style="font-size:12px">Số chữ ký thẩm định vào Kho Toàn trường</label>' +
              '<select id="v48CfgReq">' +
                '<option value="1"' + (Number(cfg.required_approvals) !== 2 ? " selected" : "") + '>1 người duyệt (Gọn nhanh)</option>' +
                '<option value="2"' + (Number(cfg.required_approvals) === 2 ? " selected" : "") + '>2 người thẩm định chéo (Thi chung toàn trường)</option>' +
              '</select></div>' +
            '<div style="display:flex;align-items:flex-end;padding-bottom:6px">' +
              '<label style="display:inline-flex;align-items:center;gap:8px;width:auto;margin:0;font-size:13px;cursor:pointer">' +
                '<input type="checkbox" id="v48CfgSelf" style="width:16px;height:16px"' + (cfg.block_self_approve ? " checked" : "") + ' /> Chống tự duyệt (bắt buộc người khác duyệt chéo)' +
              '</label></div>' +
          '</div>' +
          '<button type="button" id="v48CfgSaveBtn" class="btn btn-ok btn-sm">Lưu Chính sách Kho</button>' +
        '</div>' +
      '</div>';

    document.getElementById("v48DelegClose").onclick = () => { modal.style.display = "none"; };
    modal.querySelectorAll("[data-preset]").forEach(btn => {
      btn.onclick = () => {
        const ps = PERM_PRESETS[btn.dataset.preset].perms;
        modal.querySelectorAll("[data-pchk]").forEach(c => { c.checked = ps.includes(c.dataset.pchk); });
      };
    });
    document.getElementById("v48DelGrantBtn").onclick = async () => {
      const uid = document.getElementById("v48DelUid").value;
      const sc = document.getElementById("v48DelScope").value;
      const expSel = document.getElementById("v48DelExp").value;
      const expMs = expSel === "perm" ? 9999999999999 : (Date.now() + Number(expSel) * 86400000);
      const upd = {};
      modal.querySelectorAll("[data-pchk]").forEach(c => {
        upd["mobile_users/" + uid + "/bank_perms/" + c.dataset.pchk + "/" + sc] = c.checked ? expMs : null;
      });
      await update(ref(db), upd);
      await writeAuditLog(currentUser, "DELEGATE_QBANK_PERM", uid + " -> " + sc);
      const refU = usersList.find(x => x.uid === uid);
      if (refU) {
        refU.bank_perms = refU.bank_perms || {};
        modal.querySelectorAll("[data-pchk]").forEach(c => {
          refU.bank_perms[c.dataset.pchk] = refU.bank_perms[c.dataset.pchk] || {};
          if (c.checked) refU.bank_perms[c.dataset.pchk][sc] = expMs;
          else delete refU.bank_perms[c.dataset.pchk][sc];
        });
      }
      renderModal();
      if (typeof onSaved === "function") onSaved();
    };
    modal.querySelectorAll("[data-revoke-uid]").forEach(btn => {
      btn.onclick = async () => {
        const uid = btn.dataset.revokeUid;
        if (!confirm("Thu hồi quyền thẩm định của giáo viên này tại phạm vi đang xem?")) return;
        const upd = {};
        for (const p of BANK_PERM_LIST) {
          upd["mobile_users/" + uid + "/bank_perms/" + p.key + "/" + scopeKeyGrade] = null;
          upd["mobile_users/" + uid + "/bank_perms/" + p.key + "/" + scopeKeySubj] = null;
        }
        await update(ref(db), upd);
        const refU = usersList.find(x => x.uid === uid);
        if (refU && refU.bank_perms) {
          for (const p of BANK_PERM_LIST) {
            if (refU.bank_perms[p.key]) {
              delete refU.bank_perms[p.key][scopeKeyGrade];
              delete refU.bank_perms[p.key][scopeKeySubj];
            }
          }
        }
        renderModal();
        if (typeof onSaved === "function") onSaved();
      };
    });
    document.getElementById("v48CfgSaveBtn").onclick = async () => {
      cfg.tree_policy = document.getElementById("v48CfgTree").value;
      cfg.required_approvals = Number(document.getElementById("v48CfgReq").value) || 1;
      cfg.block_self_approve = document.getElementById("v48CfgSelf").checked;
      await set(ref(db, "mobile_qbank_config/" + grade + "/" + subject), { ...cfg, updated_by: currentUser.uid, updated_at: Date.now() });
      await writeAuditLog(currentUser, "UPDATE_QBANK_CONFIG", grade + "/" + subject + ": " + JSON.stringify(cfg));
      alert("Đã lưu Chính sách Kho thành công!");
      if (typeof onSaved === "function") onSaved(cfg);
    };
  }
  renderModal();
}