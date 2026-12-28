# EduShield v8.8 — Bản kiểm Độ phủ Kiểm thử Tự động (Vòng 1 → Vòng 11)

Cập nhật: 2026-12-28

## Tiến độ các vòng kiểm thử tự động
- [x] **Vòng 1:** Đầu vào Word/Text 4 dạng câu, Chuẩn hóa, Zero-Answer-Leak, Rubric [HDG], Dedup & Variant Lock (5/5 PASS)
- [x] **Vòng 2:** Cây thư mục 4 cấp RLS & Khóa quyền Tổ trưởng / Admin (5/5 PASS)
- [x] **Vòng 3:** Máy trạng thái Zero-Copy (T1 ^ T2 ^ T3 = Rỗng) & Đồng thuận 100% (9/9 PASS)
- [x] **Vòng 4:** Bảo mật RBAC, Khóa chéo Môn/Phân môn/Khối, Độ phủ 0 byte & Đa trường RLS (4/4 PASS)
- [x] **Vòng 5:** Tích hợp Đầu ra — Chống trùng 2 chiều, Variant Lock & Bất biến lịch sử (5/5 PASS)
- [x] **Vòng 6:** Stress 120 câu, Hợp đồng UI MECE & Live Production Smoke (3/3 PASS)
- [x] **Vòng 7:** PostgreSQL thật (FORCE RLS, NOBYPASSRLS) + E2E Trình duyệt Chrome/Edge CDP cơ bản (7/7 PASS)
- [x] **Vòng 8 (8/8 PASS):** Khóa Giám thị động (/v1/duty/activate, /v1/duty/list, v88-index-duty-guard.js), Hội đồng (room-plans, assemble-direct-word), thao tác UI Ngân hàng (CRUD cây, Soạn mới, edit/clone/report, hàng loạt, Xuất Word .doc + CLASS_EXAM) & Kiểm tra nhanh (Gộp đa lớp, Phòng sống, Dùng lại đề cũ)
- [x] **Vòng 9 (8/8 PASS):** Trung tâm Điều hành v7 (Diễn tập 60s, Đập kính Break-glass, Chấm tự luận 3 tầng + Auto-calibrate + Scan QR Phách, Hậu kiểm 5 chỉ số, Xuất VnEdu/SMAS)
- [x] **Vòng 10 (6/6 PASS — index-v2.html & exam-v7.html MISSING in portal/):** Khép kín Phòng thi (Học sinh làm 4 dạng câu -> Trạm Giám thị mù đề & QR Offline -> Báo cáo Phân môn/Chủ nhiệm/Phiếu điểm A4)
- [x] **Vòng 11 (6/6 PASS — quantri.html & v88-quantri-group-sync.js):** Quản trị Hệ thống (GDPT 2018, Kho HS Excel, Nhập GV hàng loạt, Phân công Lớp×Môn & Đồng bộ Tổ chuyên môn PG16, Audit Log)

## Danh mục chức năng theo phân hệ
### 1. Ngân hàng 3 tầng (portal/nganhang.html)
- [x] Tải cây 4 cấp PG16, phân quyền Tổ trưởng / GV thường / BGH 0 byte
- [x] Dán văn bản -> Phân tích -> Lưu T1 -> Quét trùng -> Mở Modal Xuất Word -> Tab T3
- [x] CRUD cây 4 cấp trực tiếp trên UI (+ Chương — V8)
- [x] Modal Soạn 1 câu mới (#v88QEditorModal) + Kiểm định KaTeX (V8)
- [x] Nút trên thẻ câu hỏi: Sửa (edit), Tạo biến thể (clone), Báo lỗi T3 (report) (V8)
- [x] Thao tác hàng loạt T1 (Gán nhánh hàng loạt, Gửi thẩm định Nhóm hàng loạt) (V8)
- [x] Ẩn/Hiện đáp án, Mở/Gập [HDG], Tải tệp Word (.doc) kèm ghi CLASS_EXAM (V8)

### 2. Kiểm tra nhanh (portal/kiemtranhanh.html)
- [x] Hộp rút Ma trận nhanh T1 + T3 từ PG16 thật
- [x] Đa lớp Phương án A (mỗi lớp 1 phòng riêng) & ghi CLASS_EXAM
- [x] Gộp nhiều lớp vào 1 phòng (qMergeMultiClass) (V8)
- [x] Dùng lại đề cũ của tôi (btnReuseMyExam) (V8)
- [ ] Chuẩn hóa / Kiểm định / Xem trước như HS
- [x] Điều khiển phòng sống cơ bản (Phát đề, +5 phút, Kết thúc & Xóa đề — V8) | [ ] Chấm tạm bù, Công bố điểm, Xuất Excel (V10)

### 3. Cổng chính & Khóa Giám thị động (portal/index.html, /v1/duty/*)
- [x] API /v1/duty/assign -> /v1/duty/activate -> /v1/duty/list -> /v1/duty/my-status -> /v1/duty/release trên PG16 thật (V8)
- [x] Chặn truy cập Ngân hàng khi đang trực ACTIVE & mở lại sau release (V8)
- [x] E2E portal/index.html + v88-index-duty-guard.js (V8)

### 4. Hội đồng Thi chung & Điều hành (portal/trungtam-v7.html)
- [x] Phân phòng cố định (/v1/council/room-plans) & Ghép đề Word trực tiếp (/v1/vaults/assemble-direct-word) trên PG16 thật (V8)
- [x] E2E UI Diễn tập 60s, Dọn dữ liệu, Phát đề Ca, Đập kính Break-glass (V9)
- [x] E2E UI Chấm tự luận 3 tầng, Auto-calibrate, Lô Scan QR Phách & Bài mẫu neo (V9)
- [x] E2E UI Hậu kiểm 5 chỉ số, Xác thực 2p, QR Cứu hộ PIN 6 số, Beacon, CSDL Ngành/VnEdu & Phân tích p/D, Tab 6 Phân phòng & Khóa Giám thị (V9) | [ ] Relay LAN live

### 5. Trạm Giám thị (portal/giamthi.html)
- [ ] E2E Mù đề 100%, Phóng to QR che PIN
- [ ] Khóa/Mở/Đổi máy/Trợ năng/Chứng cứ, Nhập QR Offline, Xuất biên bản phòng

### 6. Báo cáo & Phân tích (portal/baocao.html)
- [ ] E2E Tab Phân môn, Tab Chủ nhiệm, Tab So sánh lớp
- [ ] Xuất Excel, In Sổ Chủ nhiệm A4, In Phiếu báo điểm từng HS A4

### 7. Quản trị Hệ thống (portal/quantri.html)
- [ ] E2E Nạp mẫu GDPT 2018, Định danh 5 cấp, Thêm Lớp/Môn
- [ ] E2E Kho HS Excel (Gộp/Thay thế), Nhập GV hàng loạt, Phân công Lớp×Môn
- [ ] E2E Đồng bộ Tổ chuyên môn lên PG16 (v88-quantri-group-sync.js) & Nhật ký kiểm toán
