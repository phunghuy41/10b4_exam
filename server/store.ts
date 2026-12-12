import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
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
  aiBudget?: AiBudgetPersistedState;
}

let inMemoryAiBudget: AiBudgetPersistedState = createDefaultAiBudgetState();

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const MUSIC_DIR = path.join(DATA_DIR, 'music');

function ensureLocalDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.mkdirSync(MUSIC_DIR, { recursive: true });
}

function readLocalDb(): LocalDbSchema {
  ensureLocalDirs();
  if (!fs.existsSync(DB_FILE)) {
    const seed = createInitialSeedData();
    const initial: LocalDbSchema = {
      adminAuth: {},
      ...seed,
      progressByProfile: {},
    };
    writeLocalDb(initial);
    return initial;
  }

  const raw = fs.readFileSync(DB_FILE, 'utf8');
  return JSON.parse(raw) as LocalDbSchema;
}

function writeLocalDb(db: LocalDbSchema): void {
  ensureLocalDirs();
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
  const sb = await getActiveSupabaseClient();
  const bucket = folder === 'uploads' ? 'study-documents' : 'chill-music';

  if (sb) {
    const storagePath = `${Date.now()}-${safeFileName}`;
    const { error } = await sb.storage.from(bucket).upload(storagePath, buffer, {
      contentType: mimeType,
      upsert: false,
    });
    if (error) {
      throw new Error(`Lỗi lưu tệp lên Supabase Storage: ${error.message}`);
    }
    const { data } = sb.storage.from(bucket).getPublicUrl(storagePath);
    return data.publicUrl;
  }

  ensureLocalDirs();
  const targetDir = folder === 'uploads' ? UPLOADS_DIR : MUSIC_DIR;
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

/**
 * Xác thực Email + Mật khẩu Quản trị viên qua Supabase Auth và đối chiếu bảng admin_profiles.
 * Chỉ tài khoản có mặt trong public.admin_profiles mới được phép vào khu vực Quản trị.
 */
export async function verifySupabaseAdminLogin(
  email: string,
  password: string
): Promise<
  | { status: 'not_configured' }
  | { status: 'invalid_credentials' }
  | { status: 'forbidden_not_admin' }
  | { status: 'ok'; email: string; displayName: string }
> {
  const sbAdmin = await getActiveSupabaseClient();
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

  if (error || !data.user) {
    return { status: 'invalid_credentials' };
  }

  // Kiểm tra bắt buộc trong danh sách public.admin_profiles (allowlist)
  const { data: profile, error: profileErr } = await sbAdmin
    .from('admin_profiles')
    .select('user_id, email, display_name')
    .eq('user_id', data.user.id)
    .maybeSingle();

  if (profileErr || !profile) {
    return { status: 'forbidden_not_admin' };
  }

  return {
    status: 'ok',
    email: profile.email || normalizedEmail,
    displayName: profile.display_name || 'Quản trị viên 10B4',
  };
}

export async function listSubjects(): Promise<Subject[]> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('subjects')
      .select('*')
      .order('order_index', { ascending: true });
    if (error) throw new Error(error.message);
    return (data || []).map((r) => ({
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
    let query = sb.from('topics').select('*').order('order_index', { ascending: true });
    if (subjectId) query = query.eq('subject_id', subjectId);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return (data || []).map((r) => ({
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
    let query = sb.from('documents').select('*').order('uploaded_at', { ascending: false });
    if (!includeDrafts) query = query.eq('status', 'published');
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return (data || []).map((r) => {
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

export async function listQuestions(includeUnpublished: boolean): Promise<Question[]> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    let query = sb.from('questions').select('*').order('created_at', { ascending: true });
    if (!includeUnpublished) query = query.eq('published', true);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return (data || []).map((r) => ({
      id: r.id,
      subjectId: r.subject_id,
      topicId: r.topic_id ?? undefined,
      documentId: r.document_id ?? undefined,
      orderNumber: r.order_number ?? undefined,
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
      reviewStatus: r.review_status ?? undefined,
      needsReview: Boolean(r.needs_review),
      reviewReason: r.review_reason ?? undefined,
      published: Boolean(r.published),
      explanation: r.explanation ?? undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }
  const qs = readLocalDb().questions;
  return includeUnpublished ? qs : qs.filter((q) => q.published);
}

export async function upsertQuestionsBulk(items: Question[]): Promise<Question[]> {
  if (items.length === 0) return [];
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const rows = items.map((q) => ({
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
    const { error } = await sb.from('questions').upsert(rows);
    if (error) throw new Error(error.message);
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
    const { data, error } = await sb
      .from('question_reports')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data || []).map((r) => ({
      id: r.id,
      questionId: r.question_id,
      subjectId: r.subject_id,
      questionPrompt: r.question_prompt,
      reporterName: r.reporter_name,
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
    const { error } = await sb.from('question_reports').upsert({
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
    });
    if (error) throw new Error(error.message);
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
    const { data, error } = await sb
      .from('music_tracks')
      .select('*')
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message);
    return (data || []).map((r) => ({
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

export async function getStudentProgress(profileKey: string): Promise<StudentProgressState> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const { data } = await sb
      .from('student_progress')
      .select('*')
      .eq('profile_key', profileKey)
      .maybeSingle();
    if (data) {
      return {
        studentName: data.student_name || 'Học sinh 10B4',
        statsByQuestion: data.stats_by_question || {},
        recentSessions: data.recent_sessions || [],
        notesByQuestion: data.notes_by_question || {},
      };
    }
  } else {
    const db = readLocalDb();
    if (db.progressByProfile[profileKey]) {
      return db.progressByProfile[profileKey];
    }
  }
  return {
    studentName: 'Học sinh 10B4',
    statsByQuestion: {},
    recentSessions: [],
    notesByQuestion: {},
  };
}

export async function saveStudentProgress(
  profileKey: string,
  progress: StudentProgressState
): Promise<StudentProgressState> {
  const sb = await getActiveSupabaseClient();
  if (sb) {
    const { error } = await sb.from('student_progress').upsert({
      profile_key: profileKey,
      student_name: progress.studentName,
      stats_by_question: progress.statsByQuestion,
      recent_sessions: progress.recentSessions.slice(0, 50),
      notes_by_question: progress.notesByQuestion,
      updated_at: new Date().toISOString(),
    });
    if (error) throw new Error(error.message);
    return progress;
  }
  const db = readLocalDb();
  db.progressByProfile[profileKey] = {
    ...progress,
    recentSessions: progress.recentSessions.slice(0, 50),
  };
  writeLocalDb(db);
  return db.progressByProfile[profileKey];
}

export function getAiBudgetPersistedState(): AiBudgetPersistedState {
  if (cachedSchemaProbe?.ready) {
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
  if (!cachedSchemaProbe?.ready) {
    const db = readLocalDb();
    db.aiBudget = next;
    writeLocalDb(db);
  }
  return next;
}

