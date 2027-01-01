import { auth, db, ref, get, update, onAuthStateChanged } from "./firebase-core.js";
import { escapeHtml } from "./rbac.js";
import { readSpreadsheetFile, parseStudentRows, downloadStudentTemplate } from "./excel-io.js";
import { loadStudentBank, groupStudentBankByClass, saveStudentBankList } from "./student-bank.js";

const $ = id => document.getElementById(id);
let tmUsersMap = {};

async function refreshOrgAndBank() {
  try {
    const infoS = await get(ref(db, "mobile_school/info"));
    const info = infoS.exists() ? infoS.val() : {};
    if ($("inpProvId")) $("inpProvId").value = info.province_id || "";
    if ($("inpWardId")) $("inpWardId").value = info.ward_id || "";
    if ($("inpManagingAuthority") && !$("inpManagingAuthority").value && info.managing_authority) $("inpManagingAuthority").value = info.managing_authority;
    if ($("inpSchoolId")) $("inpSchoolId").value = info.school_id || "";
    if ($("selSchoolLevel") && info.school_level) $("selSchoolLevel").value = info.school_level;
  } catch {}

  try {
    const bank = await loadStudentBank();
    const byCls = groupStudentBankByClass(bank);
    const total = Object.keys(bank).length;
    const clsList = Object.keys(byCls).sort();
    if ($("qtBankStatus")) {
      $("qtBankStatus").textContent = total
        ? `Hiện có ${total} học sinh thuộc ${clsList.length} lớp trong Kho dùng chung cả năm.`
        : "Kho Học sinh cả năm đang trống. Hãy chọn tệp Excel danh sách toàn trường để nạp 1 lần.";
    }
    if ($("qtBankChips")) {
      $("qtBankChips").innerHTML = clsList.map(c =>
        `<span class="badge" style="background:#e0f2fe;color:#0369a1">Lớp ${escapeHtml(c)}: ${byCls[c].length} HS</span>`
      ).join("");
    }
  } catch (e) {
    if ($("qtBankStatus")) $("qtBankStatus").textContent = "Không tải được Kho HS: " + e.message;
  }

  try {
    const uS = await get(ref(db, "mobile_users"));
    tmUsersMap = uS.exists() ? uS.val() : {};
    const sel = $("selTmUser");
    if (sel) {
      const list = Object.entries(tmUsersMap).sort((a, b) => String(a[1].name || "").localeCompare(String(b[1].name || "")));
      sel.innerHTML = list.map(([uid, u]) =>
        `<option value="${escapeHtml(uid)}">${escapeHtml(u.name || u.email)} (${escapeHtml(u.email || "")})</option>`
      ).join("");
      fillTmInput();
    }
  } catch {}
}

function formatTmExpr(taObj) {
  if (!taObj || typeof taObj !== "object") return "";
  const parts = [];
  for (const [cls, subMap] of Object.entries(taObj)) {
    if (!subMap || typeof subMap !== "object") continue;
    for (const [sub, tracks] of Object.entries(subMap)) {
      const tArr = Array.isArray(tracks) ? tracks.filter(x => x && x !== "core") : [];
      parts.push(tArr.length ? `${cls}:${sub}(${tArr.join(",")})` : `${cls}:${sub}`);
    }
  }
  return parts.join("; ");
}

function parseTmExpr(raw) {
  const out = {};
  String(raw || "").split(/[;\n]+/).map(s => s.trim()).filter(Boolean).forEach(tok => {
    const m = tok.match(/^([A-Za-z0-9_-]+)\s*[:=]\s*([A-Za-z0-9_&]+)(?:\(([^)]+)\))?$/);
    if (!m) return;
    const cls = m[1].toUpperCase();
    const sub = m[2].toUpperCase();
    const trks = m[3] ? m[3].split(",").map(x => x.trim()).filter(Boolean) : ["core"];
    if (!out[cls]) out[cls] = {};
    out[cls][sub] = trks;
  });
  return out;
}

function fillTmInput() {
  const uid = $("selTmUser") && $("selTmUser").value;
  const u = tmUsersMap[uid];
  const ta = u && u.scopes && u.scopes.teaching_assignments;
  if ($("inpTmExpr")) $("inpTmExpr").value = formatTmExpr(ta);
}

if ($("btnSaveOrgIdentity")) {
  $("btnSaveOrgIdentity").addEventListener("click", async () => {
    const payload = {
      province_id: ($("inpProvId").value || "").trim().toUpperCase(),
      ward_id: ($("inpWardId").value || "").trim().toUpperCase(),
      managing_authority: ($("inpManagingAuthority") && $("inpManagingAuthority").value || "").trim(),
      school_id: ($("inpSchoolId").value || "").trim().toUpperCase(),
      school_level: $("selSchoolLevel").value || "TH_THCS",
      updated_at: Date.now()
    };
    await update(ref(db, "mobile_school/info"), payload);
    $("orgIdentityStatus").textContent = "✅ Đã lưu định danh 5 cấp thành công!";
  });
}

if ($("btnQtDlStuTpl")) $("btnQtDlStuTpl").addEventListener("click", () => downloadStudentTemplate());
if ($("btnQtBankReload")) $("btnQtBankReload").addEventListener("click", refreshOrgAndBank);

async function importBank(mode) {
  const f = $("qtBankFile") && $("qtBankFile").files[0];
  if (!f) { $("qtBankStatus").textContent = "⚠️ Hãy chọn tệp Excel (.xlsx / .csv) danh sách học sinh trước."; return; }
  if (mode === "replace" && !confirm("Thay thế toàn bộ Kho Học sinh cả năm bằng tệp này?")) return;
  try {
    const rawSheet = await readSpreadsheetFile(f);
    const rows = Array.isArray(rawSheet) ? rawSheet : ((rawSheet && (rawSheet.rows || rawSheet.data || rawSheet.matrix)) || []);
    const parsed = parseStudentRows(rows);
    const list = Array.isArray(parsed) ? parsed : (parsed.students || parsed.list || []);
    if (!list.length) { $("qtBankStatus").textContent = "❌ Không đọc được học sinh nào từ tệp."; return; }
    const cnt = await saveStudentBankList(list, mode);
    $("qtBankStatus").textContent = `✅ Đã lưu ${cnt} học sinh vào Kho dùng chung cả năm!`;
    await refreshOrgAndBank();
  } catch (e) {
    $("qtBankStatus").textContent = "❌ Lỗi nạp Excel: " + e.message;
  }
}
if ($("btnQtBankMerge")) $("btnQtBankMerge").addEventListener("click", () => importBank("merge"));
if ($("btnQtBankReplace")) $("btnQtBankReplace").addEventListener("click", () => importBank("replace"));

if ($("selTmUser")) $("selTmUser").addEventListener("change", fillTmInput);
if ($("btnSaveTm")) {
  $("btnSaveTm").addEventListener("click", async () => {
    const uid = $("selTmUser").value;
    if (!uid) return;
    const parsed = parseTmExpr($("inpTmExpr").value);
    await update(ref(db, `mobile_users/${uid}/scopes`), { teaching_assignments: parsed });
    if (!tmUsersMap[uid].scopes) tmUsersMap[uid].scopes = {};
    tmUsersMap[uid].scopes.teaching_assignments = parsed;
    $("tmStatus").textContent = `✅ Đã lưu ma trận Lớp×Môn cho ${tmUsersMap[uid].name || uid} (${Object.keys(parsed).length} lớp).`;
  });
}

onAuthStateChanged(auth, u => { if (u) setTimeout(refreshOrgAndBank, 400); });