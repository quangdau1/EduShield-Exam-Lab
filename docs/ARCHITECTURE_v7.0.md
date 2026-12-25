# ĐẶC TẢ KIẾN TRÚC TỔNG THỂ EDUSHIELD v7.0 (`ES-ARCH-v7.0`)

## 1. Năm Nguyên tắc Bất biến
1. **Động cơ bất biến – Chính sách động:** Không khóa cứng tỉ lệ ma trận (4:3:3, 7:3), danh mục môn hay một công thức chấm duy nhất trong mã nguồn. Mọi quy chế là `Policy Pack` phiên bản hóa và được chụp đóng băng (`policy_snapshot`) vào Két sắt khi niêm phong.
2. **Ngân hàng Cổng vào Duy nhất:** 100% câu hỏi chính thức phải qua Trạm Tiền kiểm (0 lỗi, ký SHA-256) + Cổng duyệt thích ứng (Duyệt 2 mắt cho môn nhiều GV; Phản biện chéo/BGH ký duyệt cho môn 1 GV).
3. **Tách cứng 3 tầng dữ liệu câu hỏi:** Tách vật lý `qbank_meta` (siêu dữ liệu ma trận, 0 byte nội dung/đáp án), `qbank_content` (nội dung đã biên dịch, 0 byte đáp án) và `qbank_keys` (đáp án & biểu điểm chấm phía máy chủ).
4. **7 Không gian Phạm vi Độc lập & Mù đề Tùy chọn:** Hỗ trợ song song `personal`, `teaching_class`, `homeroom` (2 luồng: rút mù Kho Mở + mời GVBM gắn đề), `cohort` (Nhóm Khối–Môn), `department` (Tổ chuyên môn), `school` (Khảo thí/BGH) và `custom_group` (HSG/STEM). Chế độ hiển thị tùy chọn 3 mức (`OPEN_PREVIEW`, `AUDITED_PREVIEW`, `STRICT_BLIND`) chốt cứng lúc rút (`Seal-on-Draw`).
5. **Độc lập hạ tầng (Cloud-Portable):** Lõi máy chủ `services/cloud-core` đóng gói Container chuẩn + PostgreSQL Row-Level Security (RLS) + Mã hóa Phong bì KEK/DEK theo trường + sẵn sàng cắm Trạm Đệm LAN (`Campus Relay`) cho điểm trường mạng yếu.

## 2. Cấu trúc Thư mục Vòng 2 (`v7.0-Core`)
- `services/cloud-core/sql/001_v70_core_rls.sql`: Lược đồ PostgreSQL đa trường bật `ENABLE + FORCE ROW LEVEL SECURITY` theo `app.current_school_id`.
- `services/cloud-core/src/crypto.js`: JWT HS256 Zero-Trust, Envelope Encryption AES-256-GCM (KEK/DEK theo từng trường), Hash-Chained Audit & Forensic Watermark.
- `services/cloud-core/src/store-rls.js`: Lớp lưu trữ tách 3 nhánh `qbank_*` + cưỡng chế RLS (`MemoryRlsStore` cho kiểm thử cục bộ & `PostgresRlsStore` cho triển khai thật).
- `services/cloud-core/src/assembler.js`: Lắp đề tối ưu đa mục tiêu, Đa ca Đẳng cấu + Két sắt Dự phòng, Generic Stem Guard, Per-Cell Override & `exclusion_group_id`.
- `services/cloud-core/src/grader.js`: Chấm điểm phía máy chủ theo `policy_snapshot` (MC, TF chia đều / lũy tiến `0.1-0.25-0.5-1.0`, Short, tách phách ẩn danh cho Essay).
- `services/cloud-core/src/interop.js`: Nhập danh sách lớp & xuất bảng điểm chuẩn mẫu Excel VnEdu/SMAS.
- `services/cloud-core/src/server.js`: Máy chủ HTTP REST API v1 đầy đủ endpoint + Đập kính 2 chìa (`Break-Glass`) + Khóa phiên đơn & PIN 6 số chuyển máy.

## 3. Lộ trình 4 Vòng
- **Vòng 1 (`v6.2.1` — ĐÃ HOÀN THÀNH):** 17 môn GDPT 2018 + 5 Họ luật + Smart Guard + Hợp nhất hiển thị `index-v2.html` + Generic Stem Guard + Per-Cell Override + 6/6 Cổng.
- **Vòng 2 (`v7.0-Core` — HOÀN THÀNH CỤC BỘ):** `services/cloud-core` + PostgreSQL RLS + 7 Phạm vi + Két sắt 3 chế độ + Đa ca Đẳng cấu + Dự phòng + PIN chuyển máy + VnEdu/SMAS + Cổng 7.
- **Vòng 3 (`v7.1-Essay` — HOÀN THÀNH CỤC BỘ):** Bóc tách `structured_rubric`, `Composite Answer` (Gõ/Chụp/Scan PDF QR Phách), Chấm Tự luận 3 tầng + Hiệu chuẩn Bài mẫu neo + Cổng 8.
- **Vòng 4 (`v7.2-Scale` — HOÀN THÀNH CỤC BỘ):** Cụm ngữ liệu chùm, Mẫu Tham số hóa, Web Worker kho >5.000 câu, Item Analytics ($p, D$), Trạm Đệm LAN (`Campus Relay`) + Cổng 9.