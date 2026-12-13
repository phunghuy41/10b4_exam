# Hướng dẫn cấu hình Supabase (Email + Mật khẩu QTV), GitHub và Triển khai lên Vercel

## 1. Cấu hình Supabase (Cơ sở dữ liệu, Lưu trữ tệp & Tài khoản Quản trị duy nhất)

1. Truy cập [supabase.com](https://supabase.com) → **New Project** → Đặt tên `10b4-hongai-study` (chọn Region gần Việt Nam như `Singapore`).
2. Vào mục **SQL Editor** → **New query** → Dán toàn bộ nội dung tệp `supabase/schema.sql` và nhấn **Run** *(nếu dự án đã tạo trước đó, chạy lại toàn bộ `supabase/schema.sql` là an toàn vì dùng `if not exists`, tự động bổ sung bảng `device_visits`, các cột nguồn câu hỏi và chính sách RLS chặt chẽ mà không xóa dữ liệu cũ)*.
3. **Cấu hình tài khoản Quản trị viên (Email + Mật khẩu)**:
   - Vào **Authentication → Providers → Email** → Bật Email provider (có thể tắt *Confirm email* hoặc xác nhận email sau khi tạo).
   - Vào **Authentication → Users → Add user → Create new user**: nhập **Email** và **Mật khẩu** của Quản trị viên lớp 10B4 (tắt *Enable Sign-ups* trong Authentication Settings nếu bạn muốn chỉ duy nhất QTV được tạo từ dashboard).
   - Sao chép **User UID** vừa tạo, mở lại **SQL Editor** và chạy lệnh sau để cấp quyền Quản trị duy nhất cho tài khoản đó:
     ```sql
     insert into public.admin_profiles (user_id, email, display_name)
     values ('<USER_UID_VUA_TAO>', '<EMAIL_QUAN_TRI>', 'Quản trị viên 10B4');
     ```
   - Từ lúc này, hệ thống chỉ cho phép đúng Email + Mật khẩu nằm trong `public.admin_profiles` đăng nhập vào khu vực **Quản trị**. Mọi tài khoản khác đều bị từ chối ở máy chủ (`403 Forbidden`).
4. Kiểm tra mục **Storage**: Hai bucket `study-documents` và `chill-music` đã được tạo tự động (hoặc tạo thủ công với tùy chọn **Public bucket = ON**).
5. Vào **Project Settings → API**, sao chép các giá trị sau:
   - `Project URL` → dùng cho `SUPABASE_URL` và `VITE_SUPABASE_URL`
   - `anon public` key → dùng cho `SUPABASE_ANON_KEY` và `VITE_SUPABASE_ANON_KEY`
   - `service_role` secret key → chỉ dùng cho `SUPABASE_SERVICE_ROLE_KEY` ở phía **Server** (tuyệt đối không gắn tiền tố `VITE_`).

---

## 2. Cấu hình Gemini AI API (Trích xuất đề cương & Giải thích GDPT 2018)

1. Truy cập [Google AI Studio](https://aistudio.google.com/apikey) → **Create API Key**.
2. Gắn khóa vào biến môi trường `GEMINI_API_KEY` (chỉ ở phía Server).
3. Nếu triển khai trên AI Studio, đặt trong **Settings → Secrets**. Nếu triển khai trên Vercel, đặt trong **Project Settings → Environment Variables**.

---

## 3. Đưa mã nguồn lên GitHub

```bash
git init
git add .
git commit -m "Initial commit: 10B4 Hon Gai Study Platform"
git branch -M main
git remote add origin https://github.com/<ten-tai-khoan>/10b4-hongai-study.git
git push -u origin main
```

---

## 4. Triển khai lên Vercel

1. Truy cập [vercel.com](https://vercel.com) → **Add New Project** → Chọn repository GitHub vừa đẩy lên.
2. Trong mục **Environment Variables**, khai báo đầy đủ:
   - `GEMINI_API_KEY` = Khóa Gemini API
   - `SUPABASE_URL` = URL dự án Supabase
   - `SUPABASE_ANON_KEY` = Supabase Anon Key
   - `SUPABASE_SERVICE_ROLE_KEY` = Supabase Service Role Key (bảo mật phía server)
   - `VITE_SUPABASE_URL` = URL dự án Supabase
   - `VITE_SUPABASE_ANON_KEY` = Supabase Anon Key
   - `APP_URL` = URL tên miền Vercel của bạn (ví dụ `https://10b4-hongai.vercel.app`)
   - *(Tùy chọn dự phòng)* `ADMIN_EMAIL` và `ADMIN_PASSCODE` nếu muốn dùng thêm cặp email/mật khẩu qua biến môi trường.
3. Nhấn **Deploy**. Vercel sẽ tự động build frontend (`vite build`) và triển khai backend API thông qua `vercel.json` và `api/index.ts`.
4. Sau khi website hoạt động, đăng nhập vào mục **Quản trị** bằng đúng **Email + Mật khẩu** đã tạo trên Supabase để tạo môn học, tải đề cương (PDF, DOCX, PPTX, Ảnh) và nhạc chill cho lớp.
