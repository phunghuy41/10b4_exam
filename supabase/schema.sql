-- ============================================================================
-- LỚP 10B4 - TRƯỜNG THPT HÒN GAI | SUPABASE POSTGRESQL SCHEMA & RLS POLICIES
-- Chạy toàn bộ script này trong Supabase SQL Editor
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1. Bảng quản lý Admin Profiles (phân quyền qua Supabase Auth hoặc Admin Passcode)
create table if not exists public.admin_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  display_name text not null default 'Quản trị viên 10B4',
  created_at timestamptz not null default now()
);

-- 2. Môn học
create table if not exists public.subjects (
  id text primary key,
  name text not null,
  code text not null,
  teacher text,
  description text not null default '',
  accent_color text not null default 'blue',
  order_index integer not null default 0,
  created_at timestamptz not null default now()
);

-- 3. Chủ đề / Chương học theo từng môn
create table if not exists public.topics (
  id text primary key,
  subject_id text not null references public.subjects(id) on delete cascade,
  title text not null,
  description text default '',
  order_index integer not null default 0,
  created_at timestamptz not null default now()
);

-- 4. Tài liệu đề cương gốc
create table if not exists public.documents (
  id text primary key,
  subject_id text not null references public.subjects(id) on delete cascade,
  topic_id text references public.topics(id) on delete set null,
  title text not null,
  edition_label text not null default 'Đề cương ôn tập',
  file_name text not null,
  mime_type text not null,
  file_size bigint not null default 0,
  file_url text not null,
  status text not null default 'draft' check (status in ('draft', 'published')),
  extraction_summary text,
  draft_payload jsonb,
  uploaded_at timestamptz not null default now()
);

-- 5. Ngân hàng câu hỏi (3 dạng: multiple_choice, true_false, short_answer)
create table if not exists public.questions (
  id text primary key,
  subject_id text not null references public.subjects(id) on delete cascade,
  topic_id text references public.topics(id) on delete set null,
  document_id text references public.documents(id) on delete set null,
  order_number integer,
  type text not null check (type in ('multiple_choice', 'true_false', 'short_answer')),
  prompt text not null,
  options jsonb,
  correct_option text,
  statements jsonb,
  accepted_answers jsonb,
  numeric_tolerance double precision,
  source_doc_name text,
  source_page text,
  source_excerpt text,
  marking_evidence text,
  review_status text default 'identified',
  needs_review boolean not null default false,
  review_reason text,
  published boolean not null default true,
  explanation jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Bổ sung cột an toàn nếu bảng đã được tạo từ phiên bản trước
alter table public.documents add column if not exists draft_payload jsonb;
alter table public.questions add column if not exists order_number integer;
alter table public.questions add column if not exists sort_index integer;
alter table public.questions add column if not exists section_index integer;
alter table public.questions add column if not exists section_title text;
alter table public.questions add column if not exists shared_context text;
alter table public.questions add column if not exists source_excerpt text;
alter table public.questions add column if not exists teacher_original_answer text;
alter table public.questions add column if not exists ai_proposed_answer text;
alter table public.questions add column if not exists answer_source text;
alter table public.questions add column if not exists suspected_conflict_reason text;
alter table public.questions add column if not exists issue_category text;
alter table public.questions add column if not exists confirmed_by text;
alter table public.questions add column if not exists revision_history jsonb;
alter table public.questions add column if not exists review_status text default 'identified';

-- 6. Báo cáo câu hỏi sai từ học sinh
create table if not exists public.question_reports (
  id text primary key,
  question_id text not null references public.questions(id) on delete cascade,
  subject_id text not null references public.subjects(id) on delete cascade,
  document_id text references public.documents(id) on delete set null,
  document_title text,
  question_prompt text not null,
  reporter_name text not null default 'Học sinh 10B4',
  profile_key text,
  device_id text,
  reason_category text not null check (reason_category in ('wrong_answer', 'typo_content', 'missing_options', 'missing_image_formula', 'other')),
  description text not null,
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved')),
  admin_note text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

-- Migration an toàn cho bảng question_reports nếu đã tồn tại từ bản trước
alter table public.question_reports add column if not exists document_id text references public.documents(id) on delete set null;
alter table public.question_reports add column if not exists document_title text;
alter table public.question_reports add column if not exists profile_key text;
alter table public.question_reports add column if not exists device_id text;
alter table public.question_reports drop constraint if exists question_reports_reason_category_check;
alter table public.question_reports add constraint question_reports_reason_category_check
  check (reason_category in ('wrong_answer', 'typo_content', 'missing_options', 'missing_image_formula', 'other'));
alter table public.question_reports drop constraint if exists question_reports_status_check;
alter table public.question_reports add constraint question_reports_status_check
  check (status in ('open', 'in_progress', 'resolved'));

-- 7. Danh sách nhạc chill học tập
create table if not exists public.music_tracks (
  id text primary key,
  title text not null,
  artist text not null default '10B4 Chill Studio',
  cover_url text not null default '',
  audio_url text not null,
  duration_sec integer not null default 180,
  is_built_in boolean not null default false,
  created_at timestamptz not null default now()
);

-- 8. Tiến độ học tập của học sinh (đồng bộ theo mã học sinh / trình duyệt)
create table if not exists public.student_progress (
  profile_key text primary key,
  student_name text not null default 'Học sinh 10B4',
  stats_by_question jsonb not null default '{}'::jsonb,
  recent_sessions jsonb not null default '[]'::jsonb,
  notes_by_question jsonb not null default '{}'::jsonb,
  bookmarked_ids jsonb not null default '[]'::jsonb,
  wrong_records jsonb not null default '{}'::jsonb,
  attempt_log jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

-- Migration an toàn cho bảng student_progress nếu đã tồn tại từ bản trước
alter table public.student_progress add column if not exists bookmarked_ids jsonb not null default '[]'::jsonb;
alter table public.student_progress add column if not exists wrong_records jsonb not null default '{}'::jsonb;
alter table public.student_progress add column if not exists attempt_log jsonb not null default '[]'::jsonb;

-- 9. Thống kê thiết bị truy cập cơ bản của lớp 10B4 (Chỉ Admin đọc qua RLS + API server)
create table if not exists public.device_visits (
  device_id text primary key,
  student_name text not null default 'Bạn lớp 10B4',
  device_type text not null default 'desktop' check (device_type in ('mobile', 'tablet', 'desktop')),
  browser text not null default 'Khác',
  os text not null default 'Khác',
  visit_count integer not null default 1 check (visit_count >= 1),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

-- Indexes tối ưu truy vấn
create index if not exists idx_topics_subject on public.topics(subject_id, order_index);
create index if not exists idx_docs_subject on public.documents(subject_id, uploaded_at desc);
create index if not exists idx_questions_subject_pub on public.questions(subject_id, published);
create index if not exists idx_questions_topic on public.questions(topic_id);
create index if not exists idx_questions_doc_order on public.questions(document_id, section_index, order_number, sort_index);
create index if not exists idx_reports_status on public.question_reports(status, created_at desc);
create index if not exists idx_device_visits_last_seen on public.device_visits(last_seen_at desc);
create index if not exists idx_device_visits_name on public.device_visits(student_name);

-- ============================================================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================================================
alter table public.admin_profiles enable row level security;
alter table public.subjects enable row level security;
alter table public.topics enable row level security;
alter table public.documents enable row level security;
alter table public.questions enable row level security;
alter table public.question_reports enable row level security;
alter table public.music_tracks enable row level security;
alter table public.student_progress enable row level security;
alter table public.device_visits enable row level security;

-- Helper function kiểm tra quyền Admin
create or replace function public.is_10b4_admin()
returns boolean
language sql
stable
security definer
as $$
  select exists (
    select 1 from public.admin_profiles
    where user_id = auth.uid()
  );
$$;

-- Học sinh (public/anon) chỉ được ĐỌC nội dung đã xuất bản
drop policy if exists "Public read subjects" on public.subjects;
create policy "Public read subjects" on public.subjects for select using (true);
drop policy if exists "Public read topics" on public.topics;
create policy "Public read topics" on public.topics for select using (true);
drop policy if exists "Public read published documents" on public.documents;
create policy "Public read published documents" on public.documents
  for select using (status = 'published' or public.is_10b4_admin());
drop policy if exists "Public read published questions" on public.questions;
create policy "Public read published questions" on public.questions
  for select using (published = true or public.is_10b4_admin());
drop policy if exists "Public read music tracks" on public.music_tracks;
create policy "Public read music tracks" on public.music_tracks for select using (true);

-- Học sinh được gửi báo cáo câu sai (không được sửa/xóa báo cáo của người khác)
drop policy if exists "Anyone can submit question reports" on public.question_reports;
create policy "Anyone can submit question reports" on public.question_reports
  for insert with check (true);
drop policy if exists "Admins read and manage reports" on public.question_reports;
create policy "Admins read and manage reports" on public.question_reports
  for all using (public.is_10b4_admin());

-- Chỉ Admin mới được thêm/sửa/xóa môn học, chủ đề, tài liệu, câu hỏi, nhạc
drop policy if exists "Admin write subjects" on public.subjects;
create policy "Admin write subjects" on public.subjects
  for all using (public.is_10b4_admin()) with check (public.is_10b4_admin());
drop policy if exists "Admin write topics" on public.topics;
create policy "Admin write topics" on public.topics
  for all using (public.is_10b4_admin()) with check (public.is_10b4_admin());
drop policy if exists "Admin write documents" on public.documents;
create policy "Admin write documents" on public.documents
  for all using (public.is_10b4_admin()) with check (public.is_10b4_admin());
drop policy if exists "Admin write questions" on public.questions;
create policy "Admin write questions" on public.questions
  for all using (public.is_10b4_admin()) with check (public.is_10b4_admin());
drop policy if exists "Admin write music" on public.music_tracks;
create policy "Admin write music" on public.music_tracks
  for all using (public.is_10b4_admin()) with check (public.is_10b4_admin());

-- Thiết bị truy cập: KHÓA CHẶT với người dùng thường (anon không có quyền SELECT/INSERT/UPDATE/DELETE trực tiếp);
-- Mọi ghi nhận từ trình duyệt đi qua API Server dùng SUPABASE_SERVICE_ROLE_KEY, và chỉ Admin mới đọc được.
drop policy if exists "Admin read device visits" on public.device_visits;
create policy "Admin read device visits" on public.device_visits
  for select using (public.is_10b4_admin());
drop policy if exists "Admin manage device visits" on public.device_visits;
create policy "Admin manage device visits" on public.device_visits
  for all using (public.is_10b4_admin()) with check (public.is_10b4_admin());

-- Lưu ý: Khi backend Express/Vercel dùng SUPABASE_SERVICE_ROLE_KEY trên server,
-- server tự xác thực Admin qua JWT/Passcode trước khi ghi hoặc đọc dữ liệu nhạy cảm.

-- ============================================================================
-- STORAGE BUCKETS (Chạy hoặc tạo trong mục Storage của Supabase)
-- ============================================================================
insert into storage.buckets (id, name, public)
values ('study-documents', 'study-documents', true)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('chill-music', 'chill-music', true)
on conflict (id) do nothing;

-- Cho phép mọi người đọc file đề cương và nhạc; chỉ Admin mới được upload/xóa
create policy "Public read study-documents" on storage.objects
  for select using (bucket_id = 'study-documents');
create policy "Admin upload study-documents" on storage.objects
  for insert with check (bucket_id = 'study-documents' and public.is_10b4_admin());
create policy "Admin delete study-documents" on storage.objects
  for delete using (bucket_id = 'study-documents' and public.is_10b4_admin());

create policy "Public read chill-music" on storage.objects
  for select using (bucket_id = 'chill-music');
create policy "Admin upload chill-music" on storage.objects
  for insert with check (bucket_id = 'chill-music' and public.is_10b4_admin());
create policy "Admin delete chill-music" on storage.objects
  for delete using (bucket_id = 'chill-music' and public.is_10b4_admin());

-- ============================================================================
-- INDEX BỔ SUNG CHO PHÂN TRANG NGÂN HÀNG LỚN (50.000+ CÂU, AN TOÀN KHI CHẠY LẠI)
-- ============================================================================
create index if not exists idx_questions_created_id
  on public.questions(created_at asc, id asc);
