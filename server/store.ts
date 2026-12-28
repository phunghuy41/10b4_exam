import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  DeviceVisitListResponse,
  DeviceVisitRecord,
  MusicTrack,
  Question,
  QuestionReport,
  StudentProgressState,
  StudyDocument,
  Subject,
  Topic,
} from '../src/types/index';
import { createInitialSeedData } from './seedData.ts';
import type { AdminAuthRecord } from './auth';
import {
  createDefaultAiBudgetState,
  normalizeBudgetForToday,
  type AiBudgetPersistedState,
} from './aiBudget.ts';

export interface LocalDbSchema {
  adminAuth: AdminAuthRecord;
  subjects: Subject[];
  topics: Topic[];
  documents: StudyDocument[];
  questions: Question[];
  reports: QuestionReport[];
  musicTracks: MusicTrack[];
  progressByProfile: Record<string, StudentProgressState>;
  deviceVisits?: DeviceVisitRecord[];
  aiBudget?: AiBudgetPersistedState;
}

let inMemoryAiBudget: AiBudgetPersistedState = createDefaultAiBudgetState();

const IS_SERVERLESS_READONLY =
  process.env.VERCEL === '1' ||
  Boolean(process.env.VERCEL_ENV) ||
  process.cwd() === '/var/task' ||
  process.cwd().startsWith('/var/task/');

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const MUSIC_DIR = path.join(DATA_DIR, 'music');

function createEmptyLocalDb(): LocalDbSchema {
  const seed = createInitialSeedData();
  return {
    adminAuth: {},
    ...seed,
    progressByProfile: {},
    deviceVisits: [],
  };
}

function ensureDataDir(): void {
  if (IS_SERVERLESS_READONLY) {
    throw new Error('Không thể ghi tệp cục bộ trên hệ thống tệp chỉ đọc (/var/task).');
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function ensureUploadFolderDir(folder: 'uploads' | 'music'): string {
  if (IS_SERVERLESS_READONLY) {
    throw new Error('Không thể tạo thư mục upload trên hệ thống tệp chỉ đọc (/var/task).');
  }
  const targetDir = folder === 'uploads' ? UPLOADS_DIR : MUSIC_DIR;
  fs.mkdirSync(targetDir, { recursive: true });
  return targetDir;
}

function readLocalDb(): LocalDbSchema {
  try {
    if (!fs.existsSync(DB_FILE)) {
      return createEmptyLocalDb();
    }
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    return JSON.parse(raw) as LocalDbSchema;
  } catch {
    return createEmptyLocalDb();
  }
}

function writeLocalDb(db: LocalDbSchema): void {
  ensureDataDir();
  const tmpPath = `${DB_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpPath, DB_FILE);
}

let cachedSupabase: SupabaseClient | null | undefined;
let cachedSchemaProbe: { ready: boolean; checkedAt: number } | null = null;
let loggedSchemaFallback = false;

export function getSupabaseAdminClient(): SupabaseClient | null {
  if (cachedSupabase !== undefined) return cachedSupabase;
  const url = process.env.SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    cachedSupabase = null;
    return null;
  }
  cachedSupabase = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cachedSupabase;
}

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  );
}

export async function getActiveSupabaseClient(): Promise<SupabaseClient | null> {
  const sb = getSupabaseAdminClient();
  if (!sb) return null;

  if (cachedSchemaProbe?.ready) {
    return sb;
  }
  if (cachedSchemaProbe && !cachedSchemaProbe.ready && Date.now() - cachedSchemaProbe.checkedAt < 30_000) {
    return null;
  }

  try {
    const { error } = await sb.from('questions').select('id').limit(1);
    if (!error) {
      cachedSchemaProbe = { ready: true, checkedAt: Date.now() };
      return sb;
    }
    if (!loggedSchemaFallback) {
      loggedSchemaFallback = true;
      console.warn('[Store] Supabase schema chưa sẵn sàng, dùng máy chủ cục bộ:', error.message);
    }
    cachedSchemaProbe = { ready: false, checkedAt: Date.now() };
    return null;
  } catch {
    cachedSchemaProbe = { ready: false, checkedAt: Date.now() };
    return null;
  }
}

export async function isSupabaseSchemaReady(): Promise<boolean> {
  return Boolean(await getActiveSupabaseClient());
}

/**
 * Lưu tệp vào Supabase Storage (nếu đã kết nối) hoặc thư mục cục bộ an toàn trên server.
 */
export async function saveUploadedBinary(
  buffer: Buffer,
  folder: 'uploads' | 'music',
  safeFileName: string,
  mimeType: string
): Promise<string> {
  const sb = (await getActiveSupabaseClient()) || getSupabaseAdminClient();
  const bucket = folder === 'uploads' ? 'study-documents' : 'chill-music';

  if (sb) {
    const storagePath = `${Date.now()}-${safeFileName}`;
    const { error } = await sb.storage.from(bucket).upload(storagePath, buffer, {
      contentType: mimeType,
      upsert: false,
    });
    if (error) {
      throw new Error(`Lỗi lưu tệp lên Supabase Storage (${bucket}): ${error.message}`);
    }
    const { data } = sb.storage.from(bucket).getPublicUrl(storagePath);
    return data.publicUrl;
  }

  if (IS_SERVERLESS_READONLY) {
    throw new Error(
      `Chưa kết nối Supabase Storage (bucket "${bucket}") nên không thể lưu tệp trên máy chủ Vercel.`
    );
  }

  const targetDir = ensureUploadFolderDir(folder);
  const diskFileName = `${Date.now()}-${safeFileName}`;
  const resolved = path.resolve(targetDir, diskFileName);
  if (!resolved.startsWith(targetDir + path.sep)) {
    throw new Error('Đường dẫn tệp không hợp lệ.');
  }
  fs.writeFileSync(resolved, buffer);
  return folder === 'uploads'
    ? `/api/files/uploads/${encodeURIComponent(diskFileName)}`
    : `/api/files/music/${encodeURIComponent(diskFileName)}`;
}

/**
 * Đọc lại tệp đề cương gốc đã lưu trên server (Local disk hoặc Supabase Storage) để tiếp tục trích xuất các phần còn lại.
 */
export async function readUploadedDocumentBinary(fileUrl: string): Promise<Buffer> {
  if (fileUrl.startsWith('/api/files/uploads/')) {
    const rawName = decodeURIComponent(fileUrl.replace('/api/files/uploads/', ''));
    const safeBase = path.basename(rawName);
    const resolved = path.resolve(UPLOADS_DIR, safeBase);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      throw new Error('Không tìm thấy tệp gốc trên máy chủ để tiếp tục trích xuất.');
    }
    return fs.readFileSync(resolved);
  }

  if (fileUrl.startsWith('https://') || fileUrl.startsWith('http://')) {
    const res = await fetch(fileUrl);
    if (!res.ok) {
      throw new Error('Không thể tải lại tệp gốc từ Supabase Storage.');
    }
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  }

  throw new Error('Đường dẫn tệp gốc không hợp lệ.');
}

// ============================================================================
// REPOSITORY OPERATIONS (tự động dùng Supabase nếu đã cấu hình, ngược lại dùng Local DB)
// ============================================================================

export async function getAdminAuthRecord(): Promise<AdminAuthRecord> {
  if (IS_SERVERLESS_READONLY || isSupabaseConfigured() || !fs.existsSync(DB_FILE)) {
    return {};
  }
  const db = readLocalDb();
  return db.adminAuth || {};
}

export async function setAdminCredentials(
  email: string,
  hash: string,
  displayName = 'Quản trị viên 10B4'
): Promise<void> {
  const db = readLocalDb();
  db.adminAuth = { email, passwordHash: hash, displayName };
  writeLocalDb(db);
}

export type SupabaseAdminLoginResult =
  | { status: 'not_configured' }
  | { status: 'invalid_credentials' }
  | { status: 'forbidden_not_admin' }
  | {
      status: 'ok';
      userId: string;
      email: string;
      displayName: string;
      accessToken: string;
      refreshToken?: string;
      expiresAt?: number;
    };

export type SupabaseAdminVerifyResult =
  | { status: 'not_configured' }
  | { status: 'invalid_token' }
  | { status: 'forbidden_not_admin' }
  | {
      status: 'ok';
      userId: string;
      email: string;
      displayName: string;
    };

/**
 * Xác thực Email + Mật khẩu Quản trị viên qua Supabase Auth và đối chiếu bảng admin_profiles.
 * Chỉ tài khoản có mặt trong public.admin_profiles mới được phép vào khu vực Quản trị.
 */
export async function verifySupabaseAdminLogin(
  email: string,
  password: string
): Promise<SupabaseAdminLoginResult> {
  const sbAdmin = getSupabaseAdminClient();
  const url = process.env.SUPABASE_URL?.trim();
  const authApiKey =
    process.env.SUPABASE_ANON_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!sbAdmin || !url || !authApiKey) {
    return { status: 'not_configured' };
  }

  const ephemeralAuthClient = createClient(url, authApiKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const normalizedEmail = email.trim().toLowerCase();
  const { data, error } = await ephemeralAuthClient.auth.signInWithPassword({
    email: normalizedEmail,
    password,
  });

  if (error || !data.user || !data.session?.access_token) {
    return { status: 'invalid_credentials' };
  }

  // Kiểm tra bắt buộc trong danh sách public.admin_profiles (allowlist)
  const { data: profile, error: profileErr } = await sbAdmin
    .from('admin_profiles')
    .select('user_id, email, display_name')
    .eq('user_id', data.user.id)
    .maybeSingle();

  if (profileErr) {
    throw new Error(`Lỗi truy vấn bảng admin_profiles trên Supabase: ${profileErr.message}`);
  }
  if (!profile) {
    return { status: 'forbidden_not_admin' };
  }

  return {
    status: 'ok',
    userId: data.user.id,
    email: profile.email || data.user.email || normalizedEmail,
    displayName: profile.display_name || 'Quản trị viên 10B4',
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    expiresAt: data.session.expires_at ? data.session.expires_at * 1000 : undefined,
  };
}

/**
 * Xác minh Supabase JWT trực tiếp bằng sbAdmin.auth.getUser(token) và kiểm tra UID trong public.admin_profiles.
 */
export async function verifySupabaseAccessToken(
  accessToken: string
): Promise<SupabaseAdminVerifyResult> {
  const sbAdmin = getSupabaseAdminClient();
  if (!sbAdmin) {
    return { status: 'not_configured' };
  }

  const { data, error } = await sbAdmin.auth.getUser(accessToken);
  if (error || !data?.user) {
    return { status: 'invalid_token' };
  }

  const { data: profile, error: profileErr } = await sbAdmin
    .from('admin_profiles')
    .select('user_id, email, display_name')
    .eq('user_id', data.user.id)
    .maybeSingle();

  if (profileErr) {
    throw new Error(`Lỗi truy vấn bảng admin_profiles trên Supabase: ${profileErr.message}`);
  }
  if (!profile) {
    return { status: 'forbidden_not_admin' };
  }

  return {
    status: 'ok',
    userId: data.user.id,
    email: profile.email || data.user.email || '',
    displayName: profile.display_name || 'Quản trị viên 10B4',
  };
}

/**
 * Làm mới phiên Supabase Auth bằng refresh_token và kiểm tra lại quyền admin_profiles.
 */
export async function refreshSupabaseAdminSession(
  refreshToken: string
): Promise<SupabaseAdminLoginResult> {
  const sbAdmin = getSupabaseAdminClient();
  const url = process.env.SUPABASE_URL?.trim();
  const authApiKey =
    process.env.SUPABASE_ANON_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!sbAdmin || !url || !authApiKey) {
    return { status: 'not_configured' };
  }

  const ephemeralAuthClient = createClient(url, authApiKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await ephemeralAuthClient.auth.refreshSession({
    refresh_token: refreshToken,
  });

  if (error || !data.user || !data.session?.access_token) {
    return { status: 'invalid_credentials' };
  }

  const { data: profile, error: profileErr } = await sbAdmin
    .from('admin_profiles')
    .select('user_id, email, display_name')
    .eq('user_id', data.user.id)
    .maybeSingle();

  if (profileErr) {
    throw new Error(`Lỗi truy vấn bảng admin_profiles trên Supabase: ${profileErr.message}`);
  }
  if (!profile) {
    return { status: 'forbidden_not_admin' };
  }

  return {
    status: 'ok',
    userId: data.user.id,
    email: profile.email || data.user.email || '',
    displayName: profile.display_name || 'Quản trị viên 10B4',
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    expiresAt: data.session.expires_at ? data.session.expires_at * 1000 : undefined,
  };
}

/**
 * Thu hồi phiên Supabase Auth khi Quản trị viên đăng xuất.
 */
export async function revokeSupabaseAdminSession(accessToken: string): Promise<void> {
  const sbAdmin = getSupabaseAdminClient();
  if (!sbAdmin || !accessToken.trim()) return;
  try {
    await sbAdmin.auth.admin.signOut(accessToken.trim(), 'global');
  } catch {
    // Đã thu hồi cục bộ qua revokedTokenHashes và xóa cookie
  }
}

export const MAX_QUESTION_BANK_SIZE = 50000;
const SUPABASE_PAGE_SIZE = 1000;
const SUPABASE_MAX_PAGES = 200; // Safety ceiling: up to 200,000 rows without hard 1,000-row cap
const SUPABASE_UPSERT_CHUNK_SIZE = 250;
const MAX_SERVER_ATTEMPT_LOG = 10000;

interface SupabaseRangeQueryResult<T> {
  data: T[] | null;
  count?: number | null;
  error: { message: string; code?: string } | null;
}

export async function fetchAllSupabaseRows<T>(
  fetchPage: (
    from: number,
    to: number,
    requestExactCount: boolean
  ) => PromiseLike<SupabaseRangeQueryResult<T>>,
  options?: { pageSize?: number; maxPages?: number }
): Promise<T[]> {
  const pageSize = Math.max(1, options?.pageSize ?? SUPABASE_PAGE_SIZE);
  const maxPages = Math.max(1, options?.maxPages ?? SUPABASE_MAX_PAGES);
  const all: T[] = [];
  let from = 0;
  let totalCount: number | null = null;

  for (let page = 0; page < maxPages; page += 1) {
    const to = from + pageSize - 1;
    const { data, count, error } = await fetchPage(from, to, page === 0);
    if (error) {
      throw new Error(error.message);
    }
    if (page === 0 && typeof count === 'number' && Number.isFinite(count) && count >= 0) {
      totalCount = count;
    }

    const batch = Array.isArray(data) ? data : [];
    if (batch.length === 0) break;

    all.push(...batch);
    from += batch.length;

    if (totalCount !== null) {
      if (all.length >= totalCount) break;
    } else if (batch.length < pageSize) {
      break;
    }
  }

  if (totalCount !== null && all.length < totalCount) {
    throw new Error(
      `Chưa thể tải đủ dữ liệu (${all.length}/${totalCount} dòng) do chạm giới hạn phân trang.`
    );
  }

  return all;
}

export async function listSubjects(): Promise<Subject[]> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const data = await fetchAllSupabaseRows<Record<string, any>>((from, to, withCount) =>
      sb
        .from('subjects')
        .select('*', withCount ? { count: 'exact' } : undefined)
        .order('order_index', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
    );
    return data.map((r) => ({
      id: r.id,
      name: r.name,
      code: r.code,
      teacher: r.teacher ?? undefined,
      description: r.description ?? '',
      accentColor: r.accent_color ?? 'blue',
      orderIndex: r.order_index ?? 0,
      createdAt: r.created_at,
    }));
  }
  return readLocalDb().subjects.sort((a, b) => a.orderIndex - b.orderIndex);
}

export async function upsertSubject(subject: Subject): Promise<Subject> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const { error } = await sb.from('subjects').upsert({
      id: subject.id,
      name: subject.name,
      code: subject.code,
      teacher: subject.teacher ?? null,
      description: subject.description,
      accent_color: subject.accentColor,
      order_index: subject.orderIndex,
      created_at: subject.createdAt,
    });
    if (error) throw new Error(error.message);
    return subject;
  }
  const db = readLocalDb();
  const idx = db.subjects.findIndex((s) => s.id === subject.id);
  if (idx >= 0) db.subjects[idx] = subject;
  else db.subjects.push(subject);
  writeLocalDb(db);
  return subject;
}

export async function deleteSubjectById(id: string): Promise<void> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const { error } = await sb.from('subjects').delete().eq('id', id);
    if (error) throw new Error(error.message);
    return;
  }
  const db = readLocalDb();
  db.subjects = db.subjects.filter((s) => s.id !== id);
  db.topics = db.topics.filter((t) => t.subjectId !== id);
  db.documents = db.documents.filter((d) => d.subjectId !== id);
  db.questions = db.questions.filter((q) => q.subjectId !== id);
  db.reports = db.reports.filter((r) => r.subjectId !== id);
  writeLocalDb(db);
}

export async function listTopics(subjectId?: string): Promise<Topic[]> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const data = await fetchAllSupabaseRows<Record<string, any>>((from, to, withCount) => {
      let query = sb
        .from('topics')
        .select('*', withCount ? { count: 'exact' } : undefined)
        .order('order_index', { ascending: true })
        .order('id', { ascending: true });
      if (subjectId) query = query.eq('subject_id', subjectId);
      return query.range(from, to);
    });
    return data.map((r) => ({
      id: r.id,
      subjectId: r.subject_id,
      title: r.title,
      description: r.description ?? '',
      orderIndex: r.order_index ?? 0,
      createdAt: r.created_at,
    }));
  }
  const topics = readLocalDb().topics;
  return (subjectId ? topics.filter((t) => t.subjectId === subjectId) : topics).sort(
    (a, b) => a.orderIndex - b.orderIndex
  );
}

export async function upsertTopic(topic: Topic): Promise<Topic> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const { error } = await sb.from('topics').upsert({
      id: topic.id,
      subject_id: topic.subjectId,
      title: topic.title,
      description: topic.description ?? '',
      order_index: topic.orderIndex,
      created_at: topic.createdAt,
    });
    if (error) throw new Error(error.message);
    return topic;
  }
  const db = readLocalDb();
  const idx = db.topics.findIndex((t) => t.id === topic.id);
  if (idx >= 0) db.topics[idx] = topic;
  else db.topics.push(topic);
  writeLocalDb(db);
  return topic;
}

export async function deleteTopicById(id: string): Promise<void> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const { error } = await sb.from('topics').delete().eq('id', id);
    if (error) throw new Error(error.message);
    return;
  }
  const db = readLocalDb();
  db.topics = db.topics.filter((t) => t.id !== id);
  db.questions = db.questions.map((q) =>
    q.topicId === id ? { ...q, topicId: undefined } : q
  );
  writeLocalDb(db);
}

export async function listDocuments(includeDrafts: boolean): Promise<StudyDocument[]> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const data = await fetchAllSupabaseRows<Record<string, any>>((from, to, withCount) => {
      let query = sb
        .from('documents')
        .select('*', withCount ? { count: 'exact' } : undefined)
        .order('uploaded_at', { ascending: false })
        .order('id', { ascending: true });
      if (!includeDrafts) query = query.eq('status', 'published');
      return query.range(from, to);
    });
    return data.map((r) => {
      const draftPayload = (r.draft_payload || {}) as {
        draftQuestions?: StudyDocument['draftQuestions'];
        extractionProgress?: StudyDocument['extractionProgress'];
        integrityReport?: StudyDocument['integrityReport'];
      };
      return {
        id: r.id,
        subjectId: r.subject_id,
        topicId: r.topic_id ?? undefined,
        title: r.title,
        editionLabel: r.edition_label,
        fileName: r.file_name,
        mimeType: r.mime_type,
        fileSize: r.file_size,
        fileUrl: r.file_url,
        status: r.status,
        extractionSummary: r.extraction_summary ?? undefined,
        draftQuestions: includeDrafts ? draftPayload.draftQuestions : undefined,
        extractionProgress: includeDrafts ? draftPayload.extractionProgress : undefined,
        integrityReport: includeDrafts ? draftPayload.integrityReport : undefined,
        uploadedAt: r.uploaded_at,
      };
    });
  }
  const docs = readLocalDb().documents;
  return (includeDrafts ? docs : docs.filter((d) => d.status === 'published')).sort(
    (a, b) => b.uploadedAt.localeCompare(a.uploadedAt)
  );
}

export async function upsertDocument(doc: StudyDocument): Promise<StudyDocument> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const draftPayload =
      doc.status === 'draft'
        ? {
            draftQuestions: doc.draftQuestions || [],
            extractionProgress: doc.extractionProgress,
            integrityReport: doc.integrityReport,
          }
        : {
            extractionProgress: doc.extractionProgress,
            integrityReport: doc.integrityReport,
          };

    const { error } = await sb.from('documents').upsert({
      id: doc.id,
      subject_id: doc.subjectId,
      topic_id: doc.topicId ?? null,
      title: doc.title,
      edition_label: doc.editionLabel,
      file_name: doc.fileName,
      mime_type: doc.mimeType,
      file_size: doc.fileSize,
      file_url: doc.fileUrl,
      status: doc.status,
      extraction_summary: doc.extractionSummary ?? null,
      draft_payload: draftPayload,
      uploaded_at: doc.uploadedAt,
    });
    if (error) throw new Error(error.message);
    return doc;
  }
  const db = readLocalDb();
  const idx = db.documents.findIndex((d) => d.id === doc.id);
  if (idx >= 0) db.documents[idx] = doc;
  else db.documents.push(doc);
  writeLocalDb(db);
  return doc;
}

export async function deleteDocumentById(id: string): Promise<void> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const { error } = await sb.from('documents').delete().eq('id', id);
    if (error) throw new Error(error.message);
    return;
  }
  const db = readLocalDb();
  db.documents = db.documents.filter((d) => d.id !== id);
  db.questions = db.questions.filter((q) => q.documentId !== id);
  writeLocalDb(db);
}

function isMissingSchemaFeatureError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  if (err.code === '42703' || err.code === '42P01' || err.code === 'PGRST204' || err.code === 'PGRST205') {
    return true;
  }
  return /could not find .*(column|table)|column .* does not exist|relation .* does not exist/i.test(
    err.message || ''
  );
}

function extractTrailingNumericId(id: string): number | null {
  const m = id.match(/-(\d+)$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

export function sortQuestionsCanonical(items: Question[]): Question[] {
  const docEarliestCreated = new Map<string, string>();
  for (const q of items) {
    if (!q.documentId) continue;
    const prev = docEarliestCreated.get(q.documentId);
    const cur = q.createdAt || '';
    if (prev === undefined || (cur && (!prev || cur < prev))) {
      docEarliestCreated.set(q.documentId, cur);
    }
  }

  return items
    .map((q, idx) => ({ q, idx }))
    .sort((a, b) => {
      const docA = a.q.documentId || '';
      const docB = b.q.documentId || '';
      if (docA !== docB) {
        const docTimeA = (docA ? docEarliestCreated.get(docA) : a.q.createdAt) || '';
        const docTimeB = (docB ? docEarliestCreated.get(docB) : b.q.createdAt) || '';
        const docTimeCmp = docTimeA.localeCompare(docTimeB);
        if (docTimeCmp !== 0) return docTimeCmp;
        return docA.localeCompare(docB);
      }

      const secA = a.q.sectionIndex ?? 1;
      const secB = b.q.sectionIndex ?? 1;
      if (secA !== secB) return secA - secB;

      const sortA = a.q.sortIndex ?? a.q.orderNumber ?? Number.MAX_SAFE_INTEGER;
      const sortB = b.q.sortIndex ?? b.q.orderNumber ?? Number.MAX_SAFE_INTEGER;
      if (sortA !== sortB) return sortA - sortB;

      const ordA = a.q.orderNumber ?? Number.MAX_SAFE_INTEGER;
      const ordB = b.q.orderNumber ?? Number.MAX_SAFE_INTEGER;
      if (ordA !== ordB) return ordA - ordB;

      const numIdA = extractTrailingNumericId(a.q.id);
      const numIdB = extractTrailingNumericId(b.q.id);
      if (numIdA !== null && numIdB !== null && numIdA !== numIdB) {
        return numIdA - numIdB;
      }

      const createdCmp = (a.q.createdAt || '').localeCompare(b.q.createdAt || '');
      if (createdCmp !== 0) return createdCmp;

      const idCmp = a.q.id.localeCompare(b.q.id);
      if (idCmp !== 0) return idCmp;

      return a.idx - b.idx;
    })
    .map((entry) => entry.q);
}

export async function listQuestions(includeUnpublished: boolean): Promise<Question[]> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const data = await fetchAllSupabaseRows<Record<string, any>>((from, to, withCount) => {
      let query = sb
        .from('questions')
        .select('*', withCount ? { count: 'exact' } : undefined)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true });
      if (!includeUnpublished) query = query.eq('published', true);
      return query.range(from, to);
    });
    const mapped: Question[] = data.map((r) => ({
      id: r.id,
      subjectId: r.subject_id,
      topicId: r.topic_id ?? undefined,
      documentId: r.document_id ?? undefined,
      orderNumber: r.order_number ?? undefined,
      sortIndex: r.sort_index ?? undefined,
      sectionIndex: r.section_index ?? undefined,
      sectionTitle: r.section_title ?? undefined,
      sharedContext: r.shared_context ?? undefined,
      type: r.type,
      prompt: r.prompt,
      options: r.options ?? undefined,
      correctOption: r.correct_option ?? null,
      statements: r.statements ?? undefined,
      acceptedAnswers: r.accepted_answers ?? undefined,
      numericTolerance: r.numeric_tolerance ?? undefined,
      sourceDocName: r.source_doc_name ?? undefined,
      sourcePage: r.source_page ?? undefined,
      sourceExcerpt: r.source_excerpt ?? undefined,
      markingEvidence: r.marking_evidence ?? undefined,
      teacherOriginalAnswer: r.teacher_original_answer ?? undefined,
      aiProposedAnswer: r.ai_proposed_answer ?? undefined,
      answerSource: r.answer_source ?? undefined,
      suspectedConflictReason: r.suspected_conflict_reason ?? undefined,
      issueCategory: r.issue_category ?? undefined,
      confirmedBy: r.confirmed_by ?? undefined,
      revisionHistory: r.revision_history ?? undefined,
      reviewStatus: r.review_status ?? undefined,
      needsReview: Boolean(r.needs_review),
      reviewReason: r.review_reason ?? undefined,
      published: Boolean(r.published),
      explanation: r.explanation ?? undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
    return sortQuestionsCanonical(mapped);
  }
  const qs = readLocalDb().questions;
  return sortQuestionsCanonical(includeUnpublished ? qs : qs.filter((q) => q.published));
}

export async function upsertQuestionsBulk(items: Question[]): Promise<Question[]> {
  if (items.length === 0) return [];
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const coreRows = items.map((q) => ({
      id: q.id,
      subject_id: q.subjectId,
      topic_id: q.topicId ?? null,
      document_id: q.documentId ?? null,
      order_number: q.orderNumber ?? null,
      type: q.type,
      prompt: q.prompt,
      options: q.options ?? null,
      correct_option: q.correctOption ?? null,
      statements: q.statements ?? null,
      accepted_answers: q.acceptedAnswers ?? null,
      numeric_tolerance: q.numericTolerance ?? null,
      source_doc_name: q.sourceDocName ?? null,
      source_page: q.sourcePage ?? null,
      source_excerpt: q.sourceExcerpt ?? null,
      marking_evidence: q.markingEvidence ?? null,
      review_status: q.reviewStatus ?? (q.published ? 'published' : q.needsReview ? 'needs_review' : 'identified'),
      needs_review: q.needsReview,
      review_reason: q.reviewReason ?? null,
      published: q.published,
      explanation: q.explanation ?? null,
      created_at: q.createdAt,
      updated_at: q.updatedAt,
    }));
    const fullRows = items.map((q, idx) => ({
      ...coreRows[idx],
      sort_index: q.sortIndex ?? null,
      section_index: q.sectionIndex ?? null,
      section_title: q.sectionTitle ?? null,
      shared_context: q.sharedContext ?? null,
      teacher_original_answer: q.teacherOriginalAnswer ?? null,
      ai_proposed_answer: q.aiProposedAnswer ?? null,
      answer_source: q.answerSource ?? null,
      suspected_conflict_reason: q.suspectedConflictReason ?? null,
      issue_category: q.issueCategory ?? null,
      confirmed_by: q.confirmedBy ?? null,
      revision_history: q.revisionHistory ?? null,
    }));
    for (let i = 0; i < fullRows.length; i += SUPABASE_UPSERT_CHUNK_SIZE) {
      const fullChunk = fullRows.slice(i, i + SUPABASE_UPSERT_CHUNK_SIZE);
      const { error } = await sb.from('questions').upsert(fullChunk);
      if (error) {
        if (isMissingSchemaFeatureError(error)) {
          console.warn(
            '[Store] Supabase bảng questions chưa có cột bổ sung (hãy chạy lại supabase/schema.sql). Đang lưu bằng nhóm cột cốt lõi:',
            error.message
          );
          const coreChunk = coreRows.slice(i, i + SUPABASE_UPSERT_CHUNK_SIZE);
          const fallback = await sb.from('questions').upsert(coreChunk);
          if (fallback.error) throw new Error(fallback.error.message);
          continue;
        }
        throw new Error(error.message);
      }
    }
    return items;
  }
  const db = readLocalDb();
  for (const item of items) {
    const idx = db.questions.findIndex((q) => q.id === item.id);
    if (idx >= 0) db.questions[idx] = item;
    else db.questions.push(item);
  }
  writeLocalDb(db);
  return items;
}

export async function deleteQuestionById(id: string): Promise<void> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const { error } = await sb.from('questions').delete().eq('id', id);
    if (error) throw new Error(error.message);
    return;
  }
  const db = readLocalDb();
  db.questions = db.questions.filter((q) => q.id !== id);
  db.reports = db.reports.filter((r) => r.questionId !== id);
  writeLocalDb(db);
}

export async function listReports(): Promise<QuestionReport[]> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const data = await fetchAllSupabaseRows<Record<string, any>>((from, to, withCount) =>
      sb
        .from('question_reports')
        .select('*', withCount ? { count: 'exact' } : undefined)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to)
    );
    return data.map((r) => ({
      id: r.id,
      questionId: r.question_id,
      subjectId: r.subject_id,
      documentId: r.document_id ?? undefined,
      documentTitle: r.document_title ?? undefined,
      questionPrompt: r.question_prompt,
      reporterName: r.reporter_name,
      profileKey: r.profile_key ?? undefined,
      deviceId: r.device_id ?? undefined,
      reasonCategory: r.reason_category,
      description: r.description,
      status: r.status,
      adminNote: r.admin_note ?? undefined,
      createdAt: r.created_at,
      resolvedAt: r.resolved_at ?? undefined,
    }));
  }
  return readLocalDb().reports.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function upsertReport(report: QuestionReport): Promise<QuestionReport> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const coreRow = {
      id: report.id,
      question_id: report.questionId,
      subject_id: report.subjectId,
      question_prompt: report.questionPrompt,
      reporter_name: report.reporterName,
      reason_category: report.reasonCategory,
      description: report.description,
      status: report.status,
      admin_note: report.adminNote ?? null,
      created_at: report.createdAt,
      resolved_at: report.resolvedAt ?? null,
    };
    const fullRow = {
      ...coreRow,
      document_id: report.documentId ?? null,
      document_title: report.documentTitle ?? null,
      profile_key: report.profileKey ?? null,
      device_id: report.deviceId ?? null,
    };
    const { error } = await sb.from('question_reports').upsert(fullRow);
    if (error) {
      if (isMissingSchemaFeatureError(error)) {
        const fallback = await sb.from('question_reports').upsert(coreRow);
        if (fallback.error) {
          if (fallback.error.code === '23514') {
            throw new Error(
              'Cơ sở dữ liệu Supabase chưa chạy bản cập nhật schema mới cho loại lỗi / trạng thái báo cáo. Vui lòng chạy lại supabase/schema.sql.'
            );
          }
          throw new Error(fallback.error.message);
        }
        return report;
      }
      if (error.code === '23514') {
        throw new Error(
          'Cơ sở dữ liệu Supabase chưa chạy bản cập nhật schema mới cho loại lỗi / trạng thái báo cáo. Vui lòng chạy lại supabase/schema.sql.'
        );
      }
      throw new Error(error.message);
    }
    return report;
  }
  const db = readLocalDb();
  const idx = db.reports.findIndex((r) => r.id === report.id);
  if (idx >= 0) db.reports[idx] = report;
  else db.reports.push(report);
  writeLocalDb(db);
  return report;
}

export async function listMusicTracks(): Promise<MusicTrack[]> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const data = await fetchAllSupabaseRows<Record<string, any>>((from, to, withCount) =>
      sb
        .from('music_tracks')
        .select('*', withCount ? { count: 'exact' } : undefined)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
    );
    return data.map((r) => ({
      id: r.id,
      title: r.title,
      artist: r.artist,
      coverUrl: r.cover_url,
      audioUrl: r.audio_url,
      durationSec: r.duration_sec,
      isBuiltIn: Boolean(r.is_built_in),
      createdAt: r.created_at,
    }));
  }
  return readLocalDb().musicTracks;
}

export async function upsertMusicTrack(track: MusicTrack): Promise<MusicTrack> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const { error } = await sb.from('music_tracks').upsert({
      id: track.id,
      title: track.title,
      artist: track.artist,
      cover_url: track.coverUrl,
      audio_url: track.audioUrl,
      duration_sec: track.durationSec,
      is_built_in: Boolean(track.isBuiltIn),
      created_at: track.createdAt,
    });
    if (error) throw new Error(error.message);
    return track;
  }
  const db = readLocalDb();
  const idx = db.musicTracks.findIndex((t) => t.id === track.id);
  if (idx >= 0) db.musicTracks[idx] = track;
  else db.musicTracks.push(track);
  writeLocalDb(db);
  return track;
}

export async function deleteMusicTrackById(id: string): Promise<void> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const { error } = await sb.from('music_tracks').delete().eq('id', id);
    if (error) throw new Error(error.message);
    return;
  }
  const db = readLocalDb();
  db.musicTracks = db.musicTracks.filter((t) => t.id !== id);
  writeLocalDb(db);
}

const PROGRESS_META_KEY = '__10b4_meta';

function normalizeServerStudentProgress(raw?: Partial<StudentProgressState> | null): StudentProgressState {
  const rawNotes = raw?.notesByQuestion && typeof raw.notesByQuestion === 'object' ? { ...raw.notesByQuestion } : {};
  interface EmbeddedProgressMeta {
    bookmarkedIds?: unknown;
    wrongRecords?: unknown;
    attemptLog?: unknown;
  }
  let embeddedMeta: EmbeddedProgressMeta | null = null;

  if (PROGRESS_META_KEY in rawNotes) {
    const maybeMeta = (rawNotes as Record<string, unknown>)[PROGRESS_META_KEY];
    delete (rawNotes as Record<string, unknown>)[PROGRESS_META_KEY];
    if (typeof maybeMeta === 'string') {
      try {
        const parsed = JSON.parse(maybeMeta) as unknown;
        embeddedMeta = parsed && typeof parsed === 'object' ? (parsed as EmbeddedProgressMeta) : null;
      } catch {
        embeddedMeta = null;
      }
    } else if (maybeMeta && typeof maybeMeta === 'object') {
      embeddedMeta = maybeMeta as EmbeddedProgressMeta;
    }
  }

  const rawBookmarks: unknown[] = Array.isArray(raw?.bookmarkedIds)
    ? raw.bookmarkedIds
    : embeddedMeta && Array.isArray(embeddedMeta.bookmarkedIds)
      ? embeddedMeta.bookmarkedIds
      : [];
  const bookmarkedIds: string[] = Array.from(
    new Set(rawBookmarks.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0))
  );

  const wrongRecords =
    raw?.wrongRecords && typeof raw.wrongRecords === 'object'
      ? raw.wrongRecords
      : embeddedMeta?.wrongRecords && typeof embeddedMeta.wrongRecords === 'object'
        ? (embeddedMeta.wrongRecords as StudentProgressState['wrongRecords'])
        : {};

  const attemptLog = Array.isArray(raw?.attemptLog)
    ? raw.attemptLog.slice(0, MAX_SERVER_ATTEMPT_LOG)
    : embeddedMeta && Array.isArray(embeddedMeta.attemptLog)
      ? (embeddedMeta.attemptLog as NonNullable<StudentProgressState['attemptLog']>).slice(0, MAX_SERVER_ATTEMPT_LOG)
      : [];

  return {
    studentName: String(raw?.studentName || 'Học sinh 10B4').slice(0, 80),
    statsByQuestion:
      raw?.statsByQuestion && typeof raw.statsByQuestion === 'object' ? raw.statsByQuestion : {},
    recentSessions: Array.isArray(raw?.recentSessions) ? raw.recentSessions.slice(0, 50) : [],
    notesByQuestion: rawNotes,
    bookmarkedIds,
    wrongRecords,
    attemptLog,
  };
}

export async function getStudentProgress(profileKey: string): Promise<StudentProgressState> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const { data } = await sb
      .from('student_progress')
      .select('*')
      .eq('profile_key', profileKey)
      .maybeSingle();
    if (data) {
      return normalizeServerStudentProgress({
        studentName: data.student_name || 'Học sinh 10B4',
        statsByQuestion: data.stats_by_question || {},
        recentSessions: data.recent_sessions || [],
        notesByQuestion: data.notes_by_question || {},
        bookmarkedIds: Array.isArray(data.bookmarked_ids) ? data.bookmarked_ids : undefined,
        wrongRecords: data.wrong_records && typeof data.wrong_records === 'object' ? data.wrong_records : undefined,
        attemptLog: Array.isArray(data.attempt_log) ? data.attempt_log : undefined,
      });
    }
  } else {
    const db = readLocalDb();
    if (db.progressByProfile[profileKey]) {
      return normalizeServerStudentProgress(db.progressByProfile[profileKey]);
    }
  }
  return normalizeServerStudentProgress();
}

export async function saveStudentProgress(
  profileKey: string,
  progress: StudentProgressState
): Promise<StudentProgressState> {
  const normalized = normalizeServerStudentProgress(progress);
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const corePayload = {
      profile_key: profileKey,
      student_name: normalized.studentName,
      stats_by_question: normalized.statsByQuestion,
      recent_sessions: normalized.recentSessions.slice(0, 50),
      notes_by_question: normalized.notesByQuestion,
      updated_at: new Date().toISOString(),
    };
    const fullPayload = {
      ...corePayload,
      bookmarked_ids: normalized.bookmarkedIds ?? [],
      wrong_records: normalized.wrongRecords ?? {},
      attempt_log: (normalized.attemptLog ?? []).slice(0, MAX_SERVER_ATTEMPT_LOG),
    };
    const { error } = await sb.from('student_progress').upsert(fullPayload);
    if (error) {
      if (isMissingSchemaFeatureError(error)) {
        const fallbackNotes = {
          ...normalized.notesByQuestion,
          [PROGRESS_META_KEY]: JSON.stringify({
            bookmarkedIds: normalized.bookmarkedIds ?? [],
            wrongRecords: normalized.wrongRecords ?? {},
            attemptLog: (normalized.attemptLog ?? []).slice(0, MAX_SERVER_ATTEMPT_LOG),
          }),
        };
        const fallback = await sb.from('student_progress').upsert({
          ...corePayload,
          notes_by_question: fallbackNotes,
        });
        if (fallback.error) throw new Error(fallback.error.message);
        return normalized;
      }
      throw new Error(error.message);
    }
    return normalized;
  }
  const db = readLocalDb();
  db.progressByProfile[profileKey] = normalized;
  writeLocalDb(db);
  return normalized;
}

export function getAiBudgetPersistedState(): AiBudgetPersistedState {
  if (cachedSchemaProbe?.ready || isSupabaseConfigured() || IS_SERVERLESS_READONLY) {
    inMemoryAiBudget = normalizeBudgetForToday(inMemoryAiBudget);
    return inMemoryAiBudget;
  }
  const db = readLocalDb();
  const normalized = normalizeBudgetForToday(db.aiBudget);
  if (!db.aiBudget || db.aiBudget.dateKey !== normalized.dateKey) {
    db.aiBudget = normalized;
    writeLocalDb(db);
  }
  inMemoryAiBudget = normalized;
  return normalized;
}

export function saveAiBudgetPersistedState(
  updater: (prev: AiBudgetPersistedState) => AiBudgetPersistedState
): AiBudgetPersistedState {
  const current = getAiBudgetPersistedState();
  const next = normalizeBudgetForToday(updater(current));
  inMemoryAiBudget = next;
  if (!cachedSchemaProbe?.ready && !isSupabaseConfigured() && !IS_SERVERLESS_READONLY) {
    const db = readLocalDb();
    db.aiBudget = next;
    writeLocalDb(db);
  }
  return next;
}

export async function upsertDeviceVisit(input: {
  deviceId: string;
  studentName?: string;
  deviceType: 'mobile' | 'tablet' | 'desktop';
  browser: string;
  os: string;
  incrementVisit: boolean;
}): Promise<{
  visit: DeviceVisitRecord;
  migrationRequired?: boolean;
  migrationMessage?: string;
}> {
  const now = new Date().toISOString();
  const cleanName = input.studentName?.trim().slice(0, 80);
  const sb = await getActiveSupabaseClient();

  if (sb) {
    const { data: existing, error: selectErr } = await sb
      .from('device_visits')
      .select('*')
      .eq('device_id', input.deviceId)
      .maybeSingle();

    if (selectErr && isMissingSchemaFeatureError(selectErr)) {
      return {
        visit: {
          deviceId: input.deviceId,
          studentName: cleanName || 'Chưa đặt tên',
          deviceType: input.deviceType,
          browser: input.browser,
          os: input.os,
          visitCount: 1,
          firstSeenAt: now,
          lastSeenAt: now,
        },
        migrationRequired: true,
        migrationMessage:
          'Bảng public.device_visits chưa được tạo trên Supabase. Hãy chạy supabase/schema.sql trong Supabase SQL Editor.',
      };
    }
    if (selectErr) {
      throw new Error(selectErr.message);
    }

    const nextVisitCount = existing
      ? input.incrementVisit
        ? Math.max(1, Number(existing.visit_count || 1)) + 1
        : Math.max(1, Number(existing.visit_count || 1))
      : 1;
    const resolvedName = cleanName || existing?.student_name || 'Chưa đặt tên';
    const firstSeenAt = existing?.first_seen_at || now;

    const { data: saved, error: upsertErr } = await sb
      .from('device_visits')
      .upsert(
        {
          device_id: input.deviceId,
          student_name: resolvedName,
          device_type: input.deviceType,
          browser: input.browser,
          os: input.os,
          visit_count: nextVisitCount,
          first_seen_at: firstSeenAt,
          last_seen_at: now,
        },
        { onConflict: 'device_id' }
      )
      .select('*')
      .single();

    if (upsertErr) {
      if (isMissingSchemaFeatureError(upsertErr)) {
        return {
          visit: {
            deviceId: input.deviceId,
            studentName: resolvedName,
            deviceType: input.deviceType,
            browser: input.browser,
            os: input.os,
            visitCount: nextVisitCount,
            firstSeenAt,
            lastSeenAt: now,
          },
          migrationRequired: true,
          migrationMessage:
            'Bảng public.device_visits chưa được tạo trên Supabase. Hãy chạy supabase/schema.sql trong Supabase SQL Editor.',
        };
      }
      throw new Error(upsertErr.message);
    }

    return {
      visit: {
        deviceId: saved.device_id,
        studentName: saved.student_name,
        deviceType: saved.device_type,
        browser: saved.browser,
        os: saved.os,
        visitCount: saved.visit_count,
        firstSeenAt: saved.first_seen_at,
        lastSeenAt: saved.last_seen_at,
      },
    };
  }

  const db = readLocalDb();
  const visits = Array.isArray(db.deviceVisits) ? [...db.deviceVisits] : [];
  const idx = visits.findIndex((v) => v.deviceId === input.deviceId);
  const existing = idx >= 0 ? visits[idx] : undefined;

  const record: DeviceVisitRecord = {
    deviceId: input.deviceId,
    studentName: cleanName || existing?.studentName || 'Chưa đặt tên',
    deviceType: input.deviceType,
    browser: input.browser,
    os: input.os,
    visitCount: existing
      ? input.incrementVisit
        ? existing.visitCount + 1
        : existing.visitCount
      : 1,
    firstSeenAt: existing?.firstSeenAt || now,
    lastSeenAt: now,
  };

  if (idx >= 0) visits[idx] = record;
  else visits.push(record);

  db.deviceVisits = visits;
  writeLocalDb(db);
  return { visit: record };
}

export async function listDeviceVisits(): Promise<DeviceVisitListResponse> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    let data: Record<string, any>[];
    try {
      data = await fetchAllSupabaseRows<Record<string, any>>((from, to, withCount) =>
        sb
          .from('device_visits')
          .select('*', withCount ? { count: 'exact' } : undefined)
          .order('last_seen_at', { ascending: false })
          .order('device_id', { ascending: true })
          .range(from, to)
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isMissingSchemaFeatureError({ message: msg })) {
        return {
          records: [],
          storageMode: 'supabase',
          migrationRequired: true,
          migrationMessage:
            'Bảng public.device_visits chưa được tạo trên Supabase. Vui lòng chạy lại tệp supabase/schema.sql trong Supabase SQL Editor để kích hoạt theo dõi thiết bị.',
        };
      }
      throw new Error(msg);
    }

    const records: DeviceVisitRecord[] = data.map((r) => ({
      deviceId: r.device_id,
      studentName: r.student_name || 'Chưa đặt tên',
      deviceType:
        r.device_type === 'mobile' || r.device_type === 'tablet' ? r.device_type : 'desktop',
      browser: r.browser || 'Trình duyệt khác',
      os: r.os || 'Hệ điều hành khác',
      visitCount: Number(r.visit_count || 1),
      firstSeenAt: r.first_seen_at,
      lastSeenAt: r.last_seen_at,
    }));

    return {
      records,
      storageMode: 'supabase',
    };
  }

  const visits = [...(readLocalDb().deviceVisits || [])].sort((a, b) =>
    b.lastSeenAt.localeCompare(a.lastSeenAt)
  );
  return {
    records: visits,
    storageMode: 'local',
  };
}


