# HƯỚNG DẪN TRIỂN KHAI MANAGED CLOUD — EDUSHIELD v7.5 (PHƯƠNG ÁN 1)

Quy trình triển khai 100% trên đám mây (tự build Container từ GitHub, không cần cài Docker / PostgreSQL / gcloud trên máy tính cá nhân).

## Bước 1: Tạo Cơ sở dữ liệu PostgreSQL 16 (Miễn phí cho Pilot — 3 phút)
Chọn Neon.tech (khuyến nghị, vùng AWS Asia Pacific Singapore) hoặc Supabase:
1. Tạo project mới chọn vùng AWS Asia Pacific (Singapore).
2. Copy chuỗi kết nối PostgreSQL Connection String (có sslmode=require) làm biến DATABASE_URL.
3. Mở SQL Editor, dán toàn bộ nội dung tệp deploy/managed-cloud/sql_bundle_all.sql và bấm Run (hoặc để AUTO_MIGRATE=true cho máy chủ tự chạy).

## Bước 2: Triển khai services/cloud-core (Chọn 1 trong 2 nền tảng)

### Lựa chọn 2A — Render.com (Nhanh nhất, 0đ cho Pilot, 5 phút)
1. Đăng nhập dashboard.render.com bằng tài khoản GitHub.
2. Chọn New + -> Blueprint -> chọn kho mã nguồn GitHub EduShield (Render tự đọc tệp render.yaml ở gốc kho).
3. Điền biến DATABASE_URL (từ Bước 1), GEMINI_API_KEY (tùy chọn), S3_* Cloudflare R2 (tùy chọn).
4. Bấm Apply -> chờ ~2 phút Build xong, kiểm tra:
   - https://<ten-dich-vu>.onrender.com/v1/health -> trả "store_mode": "postgres_rls"
   - https://<ten-dich-vu>.onrender.com/v1/ready -> trả "ready": true

### Lựa chọn 2B — Google Cloud Run asia-southeast1 (Tự động qua GitHub Actions)
1. Tạo 4 secret trong Google Secret Manager: EDUSHIELD_DATABASE_URL, EDUSHIELD_JWT_SECRET, EDUSHIELD_KMS_MASTER_KEY, EDUSHIELD_GEMINI_API_KEY.
2. Thêm GCP_SA_KEY vào GitHub Repo -> Settings -> Secrets -> Actions.
3. Vào tab Actions -> Deploy EduShield Cloud Core -> Run workflow -> lấy URL Cloud Run.

## Bước 3: Nối URL Cloud Core vào Frontend edushield-exam-edu (1 phút)
1. Mở portal/shared/v7-config.js và điền URL vào DEFAULT_V7_CLOUD_URL.
2. Chạy lệnh kiểm định & phát hành chuẩn:
   - node tools/build-release.mjs --verify
   - firebase deploy --only hosting:exam --project edushield-lab
3. Mở https://edushield-exam-edu.web.app/portal/ -> Trung tâm Điều hành v7 -> bấm Kết nối & Đồng bộ.