# Bản đồ Kiến trúc Module Độc lập — EduShield v9.0 (Khớp Monorepo Thực tế)

Nguyên tắc: **Lát cắt dọc theo Nghiệp vụ (Vertical Slice Modular Architecture)** bám sát cấu trúc hiện có (`services/cloud-core/`, `packages/core/`, `portal/`, `tests/`). Sửa chức năng nào chỉ mở đúng thư mục module đó, giữ nguyên 100% tương thích 66/66 ca v8.8.

## 1. Cây thư mục chuẩn v9.0
```text
EduShield-Mobile_v1/
├── .gitattributes                                      # Khóa chuẩn LF (code/SQL/MD) & CRLF (.bat/.ps1)
├── index-v2.html & exam-v7.html                        # Gói trang thi gốc (nâng cấp thành Offline AES Bundle & Pause)
├── packages/core/                                      # Thư viện dùng chung (curriculum, rubric, schema-v2, scoring-policy)
├── services/campus-relay/                              # Trạm trung chuyển LAN tại điểm trường
├── services/cloud-core/
│   ├── sql/
│   │   ├── 001..009_*.sql                            # Chuỗi migration v7.0..v8.8 (GIỮ NGUYÊN, không sửa file cũ)
│   │   ├── 010_v90_platform_campus_features.sql      # schools, school_levels[], school_campuses, feature_flags 4 tầng
│   │   ├── 011_v90_auth_reset_enrollments.sql        # password_reset_tokens, token_version, academic_years, enrollments, snapshots
│   │   ├── 012_v90_matrix_scoring_regrade.sql        # exam_matrices, scoring_policies, regrade_requests
│   │   ├── 013_v90_exam_pause_bundle_makeup.sql      # remaining_ms ledger, incident_pauses, makeup_sessions, duty_overrides
│   │   └── 014_v90_essay_qr_ai_byok.sql              # student_qr_cards, scan_batches, essay_submissions/pages/items, ai_provider_configs
│   └── src/
│       ├── server.js                                 # Bootstrap node:http mỏng dần về < 400 dòng, đăng ký router module
│       ├── migrate.js                                # Trình chạy migration tự động (kèm kiểm tra schema_migrations)
│       ├── middleware/
│       │   ├── guards.js                             # Đã có v8.8: CORS, JSON, Zero-Answer-Leak, rate-limit
│       │   └── feature-gate.js                       # [Mới v9.0] Kiểm soát 12 Feature Flags 4 tầng (Sở->Phòng/Xã->Trường->GV)
│       ├── workers/
│       │   ├── grading-pool.js                       # Đã có v8.8: pool chấm tự luận
│       │   └── job-queue.js                          # [Mới v9.0] Hàng đợi nền PG16 SKIP LOCKED (PDF/Scan/AI/Word)
│       └── modules/                                  # 16 MODULE NGHIỆP VỤ ĐỘC LẬP (routes.js + service.js)
│           ├── platform/                             # #01 SuperAdmin: Trường A/B, Liên cấp 1-3 bậc, Feature Flags 4 tầng
│           ├── auth/                                 # #02 Đăng nhập 1 cửa, vai trò/cổng động, Quên mật khẩu 2 lớp
│           ├── catalog/                              # #03 Định danh 5 cấp, Điểm trường, Năm học Read-Only, Lớp/Môn theo cấp
│           ├── student-bank/                         # #04 Kho HS, Merge/Replace có Diff+Snapshot 24h, Kết chuyển năm học
│           ├── staff/                                # #05 Nhân sự, Ma trận LớpxMôn, proctor_pool, Đồng bộ Tổ CM
│           ├── qbank/                                # #06 Bọc & tách từ qbank-3tier.js (Zero-Copy, cây 4 cấp, đồng thuận)
│           ├── qbank-import/                         # #07 4 bộ mẫu Word theo môn, parser thẻ [NB..ST]/[HDG], Dry-run Validator
│           ├── matrix/                               # #08 Exam Matrix Builder, scoring-policy.js, xuất Word chuẩn
│           ├── vault/                                # #09 Két sắt STRICT_BLIND, 2/2 chìa, Diễn tập 60s, Pre-Flight Health Check
│           ├── council/                              # #10 Chia phòng, Adaptive Duty Guard (1-3 GT/phòng, 5 bậc), Khóa coi thi, Thi bù
│           ├── exam-session/                         # #11 CLASS_QUIZ & SCHOOL_EXAM, Offline AES Bundle, Blind-Curtain Pause, Cứu hộ
│           ├── proctor/                              # #12 Trạm Giám thị mù đề (GT1 chính / GT2-3 phối hợp), QR Offline, biên bản
│           ├── essay-paper/                          # #13 Phiếu A4 QR cố định HMAC + OMR số tờ, Scan che phách 0-38mm, retention
│           ├── essay-grading/                        # #14 Biểu điểm, chống Prompt Injection, Auto-Calibrate 3 bài neo, AI 3 màu, Vòng 2
│           ├── ai-config/                            # #15 BYOK 4 tầng (Ollama / School Pool / Teacher Key / Fallback), Test Ping
│           └── reports/                              # #16 Hậu kiểm 5 chỉ số, Chốt 2 phút, p/D, TT27/TT22, CSV BOM, Phúc khảo
├── portal/
│   ├── index.html                                    # Cổng đăng nhập 1 cửa & Điều phối theo vai trò (ẩn cổng không có quyền)
│   ├── superadmin.html                               # [Mới v9.0] Quản trị Đa trường, Liên cấp & Ma trận Feature Flags 4 tầng
│   ├── quantri.html                                  # Quản trị Trường, Điểm trường, Kho HS, Nhân sự, AI Trường, Audit
│   ├── nganhang.html                                 # Ngân hàng 3 tầng & Nạp file mẫu theo môn
│   ├── kiemtranhanh.html                             # Kiểm tra nhanh GVBM & Dựng Ma trận – Đặc tả (nâng cấp từ v46-matrix-builder)
│   ├── trungtam-v7.html                              # Trung tâm Điều hành Hội đồng thi (6 tab, tách 6 file JS)
│   ├── giamthi.html                                  # Trạm Giám thị mù đề (GT1/GT2/GT3 & xác nhận tạm dừng sự cố)
│   ├── baocao.html                                   # Báo cáo 3 chiều (TT27/TT22), In phiếu A4 & Phúc khảo
│   └── shared/                                       # Tách controller riêng theo từng cổng/tab, dùng chung role-shell.js
├── templates/                                        # 4 bộ mẫu Word theo môn, Excel HS/GV, phieu_tuluan_a4_layout.json
├── tools/check-static.mjs                            # Kiểm định tĩnh Tầng 0 (thêm luật khóa ranh giới module v9.0)
└── tests/                                            # 16 vòng kiểm thử (V1..V11 giữ & siết JWT thật + V12..V16 mới)
```

## 2. Quy tắc khóa ranh giới (kiểm tra tự động trong `tools/check-static.mjs`)
- Không sửa các file migration `001..009_*.sql` đã phát hành; chỉ thêm mới từ `010_v90_*.sql`.
- Mỗi module mới trong `services/cloud-core/src/modules/<ten>/` tự quản lý `routes.js` & `service.js` (mục tiêu <= 500 dòng/file).
- Cấm import nội bộ chéo giữa các module (chỉ gọi qua `middleware/`, `workers/`, hoặc `service.js` công khai).
- Mọi tuyến API nhạy cảm đi qua 2 lớp bảo vệ: `rbac` (vai trò) + `feature-gate` (4 tầng Sở/Phòng/Trường/GV) + `FORCE RLS` trên PostgreSQL 16.
- Sửa module nào chạy kiểm thử đúng vòng đó trước (`--round=N`), tổng duyệt đủ toàn bộ suite trước khi chốt Sprint.
