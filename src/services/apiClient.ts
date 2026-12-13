import type {
  AiBudgetStatus,
  DeviceVisitListResponse,
  DeviceVisitRecord,
  ExtractionDraftItem,
  MusicTrack,
  Question,
  QuestionExplanation,
  QuestionReport,
  StudentProgressState,
  StudyDocument,
  Subject,
  Topic,
} from '../types/index';

export interface BootstrapPayload {
  subjects: Subject[];
  topics: Topic[];
  documents: StudyDocument[];
  questions: Question[];
  musicTracks: MusicTrack[];
  storageMode: 'supabase' | 'local';
  geminiConfigured: boolean;
  aiBudget?: AiBudgetStatus;
}

export interface AuthStatusPayload {
  supabaseAuthEnabled: boolean;
  envConfigured: boolean;
  hasClaimedAdmin: boolean;
  isAuthenticated: boolean;
  adminName?: string;
  adminEmail?: string;
}

async function handleResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Yêu cầu thất bại (Mã ${res.status})`);
  }
  return data as T;
}

function authHeaders(token: string | null): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function fetchBootstrap(token: string | null): Promise<BootstrapPayload> {
  const res = await fetch('/api/bootstrap', {
    headers: authHeaders(token),
  });
  return handleResponse<BootstrapPayload>(res);
}

export async function fetchAuthStatus(token: string | null): Promise<AuthStatusPayload> {
  const res = await fetch('/api/auth/status', {
    headers: authHeaders(token),
  });
  return handleResponse<AuthStatusPayload>(res);
}

export async function setupAdminAccount(
  email: string,
  password: string
): Promise<{ token: string; adminName: string; adminEmail?: string }> {
  const res = await fetch('/api/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return handleResponse(res);
}

export async function loginAdmin(
  email: string,
  password: string
): Promise<{ token: string; adminName: string; adminEmail?: string }> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return handleResponse(res);
}

export async function createSubject(
  token: string,
  payload: {
    name: string;
    code?: string;
    teacher?: string;
    description?: string;
    accentColor?: string;
  }
): Promise<Subject> {
  const res = await fetch('/api/subjects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function deleteSubject(token: string, id: string): Promise<void> {
  const res = await fetch(`/api/subjects/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeaders(token),
  });
  await handleResponse(res);
}

export async function createTopic(
  token: string,
  payload: { subjectId?: string; subjectName?: string; title: string; description?: string }
): Promise<Topic> {
  const res = await fetch('/api/topics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function deleteTopic(token: string, id: string): Promise<void> {
  const res = await fetch(`/api/topics/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeaders(token),
  });
  await handleResponse(res);
}

export interface DocumentExtractionPayload {
  document: StudyDocument;
  summary: string;
  draftQuestions: ExtractionDraftItem[];
  extractionProgress?: StudyDocument['extractionProgress'];
  integrityReport?: StudyDocument['integrityReport'];
}

export async function uploadAndExtractDocument(
  token: string,
  formData: FormData
): Promise<DocumentExtractionPayload> {
  const res = await fetch('/api/documents/extract', {
    method: 'POST',
    headers: authHeaders(token),
    body: formData,
  });
  return handleResponse(res);
}

export async function continueDocumentExtraction(
  token: string,
  docId: string
): Promise<DocumentExtractionPayload> {
  const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/extract-next`, {
    method: 'POST',
    headers: authHeaders(token),
  });
  return handleResponse(res);
}

export async function saveDocumentDraft(
  token: string,
  docId: string,
  questions: ExtractionDraftItem[]
): Promise<{
  document: StudyDocument;
  draftQuestions: ExtractionDraftItem[];
  integrityReport: StudyDocument['integrityReport'];
}> {
  const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/draft`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ questions }),
  });
  return handleResponse(res);
}

export async function reverifyDocumentDraft(
  token: string,
  docId: string
): Promise<{
  document: StudyDocument;
  draftQuestions: ExtractionDraftItem[];
  integrityReport: StudyDocument['integrityReport'];
  matchedCount: number;
}> {
  const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/reverify`, {
    method: 'POST',
    headers: authHeaders(token),
  });
  return handleResponse(res);
}

export async function requestDocumentAiAssist(
  token: string,
  docId: string,
  mode: 'auto' | 'ocr_scan' | 'propose_flagged' = 'auto'
): Promise<{
  document: StudyDocument;
  draftQuestions: ExtractionDraftItem[];
  integrityReport?: StudyDocument['integrityReport'];
  proposedCount: number;
}> {
  const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/ai-assist`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ mode }),
  });
  return handleResponse(res);
}

export async function publishDocumentQuestions(
  token: string,
  docId: string,
  payload: { topicId?: string; questions: ExtractionDraftItem[]; allowMissingOverride?: boolean }
): Promise<{ document: StudyDocument; questions: Question[] }> {
  const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function deleteDocument(token: string, id: string): Promise<void> {
  const res = await fetch(`/api/documents/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeaders(token),
  });
  await handleResponse(res);
}

export async function saveQuestion(
  token: string,
  question: Partial<Question> & { id?: string; subjectName?: string; topicTitle?: string }
): Promise<Question> {
  const isUpdate = Boolean(question.id);
  const url = isUpdate
    ? `/api/questions/${encodeURIComponent(question.id!)}`
    : '/api/questions';
  const res = await fetch(url, {
    method: isUpdate ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(question),
  });
  return handleResponse(res);
}

export async function deleteQuestion(token: string, id: string): Promise<void> {
  const res = await fetch(`/api/questions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeaders(token),
  });
  await handleResponse(res);
}

export async function requestWrongAnswerExplanation(
  questionId: string,
  studentAnswerText: string,
  forceDeepAi = false
): Promise<
  QuestionExplanation & {
    encouragement: string;
    cached?: boolean;
    zeroCostFallback?: boolean;
  }
> {
  const res = await fetch('/api/ai/explain', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ questionId, studentAnswerText, forceDeepAi }),
  });
  return handleResponse(res);
}

export async function fetchAiBudgetStatus(token: string): Promise<AiBudgetStatus> {
  const res = await fetch('/api/ai/budget', {
    headers: authHeaders(token),
  });
  return handleResponse(res);
}

export async function updateAiBudgetControl(
  token: string,
  payload: { pausedByAdmin?: boolean; clearCooldown?: boolean }
): Promise<AiBudgetStatus> {
  const res = await fetch('/api/ai/budget/control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function submitQuestionReport(payload: {
  questionId: string;
  documentId?: string;
  profileKey?: string;
  deviceId?: string;
  reporterName: string;
  reasonCategory: QuestionReport['reasonCategory'];
  description: string;
}): Promise<QuestionReport> {
  const res = await fetch('/api/reports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function fetchReports(token: string): Promise<QuestionReport[]> {
  const res = await fetch('/api/reports', {
    headers: authHeaders(token),
  });
  return handleResponse(res);
}

export async function updateReportStatus(
  token: string,
  reportId: string,
  status: QuestionReport['status'],
  adminNote?: string
): Promise<QuestionReport> {
  const res = await fetch(`/api/reports/${encodeURIComponent(reportId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ status, adminNote }),
  });
  return handleResponse(res);
}

export async function uploadMusicTrack(token: string, formData: FormData): Promise<MusicTrack> {
  const res = await fetch('/api/music/upload', {
    method: 'POST',
    headers: authHeaders(token),
    body: formData,
  });
  return handleResponse(res);
}

export async function deleteMusicTrack(token: string, id: string): Promise<void> {
  const res = await fetch(`/api/music/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeaders(token),
  });
  await handleResponse(res);
}

export async function fetchStudentProgress(profileKey: string): Promise<StudentProgressState> {
  const res = await fetch(`/api/progress/${encodeURIComponent(profileKey)}`);
  return handleResponse(res);
}

export async function saveStudentProgressRemote(
  profileKey: string,
  progress: StudentProgressState
): Promise<StudentProgressState> {
  const res = await fetch(`/api/progress/${encodeURIComponent(profileKey)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(progress),
  });
  return handleResponse(res);
}

export async function trackDeviceVisit(payload: {
  deviceId: string;
  studentName?: string;
  incrementVisit?: boolean;
}): Promise<{
  ok: boolean;
  visit: DeviceVisitRecord;
  migrationRequired?: boolean;
  migrationMessage?: string;
}> {
  const res = await fetch('/api/device-visits/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function fetchDeviceVisits(token: string): Promise<DeviceVisitListResponse> {
  const res = await fetch('/api/admin/device-visits', {
    headers: authHeaders(token),
  });
  return handleResponse(res);
}

