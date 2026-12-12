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
alter table public.questions add column if not exists source_excerpt text;
alter table public.questions add column if not exists review_status text default 'identified';

-- 6. Báo cáo câu hỏi sai từ học sinh
create table if not exists public.question_reports (
  id text primary key,
  question_id text not null references public.questions(id) on delete cascade,
  subject_id text not null references public.subjects(id) on delete cascade,
  question_prompt text not null,
  reporter_name text not null default 'Học sinh 10B4',
  reason_category text not null check (reason_category in ('wrong_answer', 'typo_content', 'missing_image_formula', 'other')),
  description text not null,
  status text not null default 'open' check (status in ('open', 'resolved')),
  admin_note text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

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
  updated_at timestamptz not null default now()
);

-- Indexes tối ưu truy vấn
create index if not exists idx_topics_subject on public.topics(subject_id, order_index);
create index if not exists idx_docs_subject on public.documents(subject_id, uploaded_at desc);
create index if not exists idx_questions_subject_pub on public.questions(subject_id, published);
create index if not exists idx_questions_topic on public.questions(topic_id);
create index if not exists idx_reports_status on public.question_reports(status, created_at desc);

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
create policy "Public read subjects" on public.subjects for select using (true);
create policy "Public read topics" on public.topics for select using (true);
create policy "Public read published documents" on public.documents
  for select using (status = 'published' or public.is_10b4_admin());
create policy "Public read published questions" on public.questions
  for select using (published = true or public.is_10b4_admin());
create policy "Public read music tracks" on public.music_tracks for select using (true);

-- Học sinh được gửi báo cáo câu sai (không được sửa/xóa báo cáo của người khác)
create policy "Anyone can submit question reports" on public.question_reports
  for insert with check (true);
create policy "Admins read and manage reports" on public.question_reports
  for all using (public.is_10b4_admin());

-- Chỉ Admin mới được thêm/sửa/xóa môn học, chủ đề, tài liệu, câu hỏi, nhạc
create policy "Admin write subjects" on public.subjects
  for all using (public.is_10b4_admin()) with check (public.is_10b4_admin());
create policy "Admin write topics" on public.topics
  for all using (public.is_10b4_admin()) with check (public.is_10b4_admin());
create policy "Admin write documents" on public.documents
  for all using (public.is_10b4_admin()) with check (public.is_10b4_admin());
create policy "Admin write questions" on public.questions
  for all using (public.is_10b4_admin()) with check (public.is_10b4_admin());
create policy "Admin write music" on public.music_tracks
  for all using (public.is_10b4_admin()) with check (public.is_10b4_admin());

-- Lưu ý: Khi backend Express/Vercel dùng SUPABASE_SERVICE_ROLE_KEY trên server,
-- server tự xác thực Admin qua JWT/Passcode trước khi ghi vào bảng.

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
