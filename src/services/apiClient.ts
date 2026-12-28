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

export const COOKIE_SESSION_SENTINEL = '__cookie_session__';

export interface BootstrapPayload {
  subjects: Subject[];
  topics: Topic[];
  documents: StudyDocument[];
  questions: Question[];
  musicTracks: MusicTrack[];
  storageMode: 'supabase' | 'local';
  geminiConfigured: boolean;
  questionBankLimit?: number;
  questionTotalCount?: number;
  aiBudget?: AiBudgetStatus;
}

export interface AuthStatusPayload {
  supabaseAuthEnabled: boolean;
  envConfigured: boolean;
  hasClaimedAdmin: boolean;
  isAuthenticated: boolean;
  adminName?: string;
  adminEmail?: string;
  forbiddenReason?: string;
}

interface AdminAuthHandlers {
  onTokenRefreshed?: (token: string, info?: { adminName?: string; adminEmail?: string }) => void;
  onSessionExpired?: (message: string) => void;
}

let adminAuthHandlers: AdminAuthHandlers = {};
let inflightRefreshPromise: Promise<{
  ok: boolean;
  token?: string;
  adminName?: string;
  adminEmail?: string;
  error?: string;
}> | null = null;

export function configureAdminAuthHandlers(handlers: AdminAuthHandlers): void {
  adminAuthHandlers = handlers;
}

async function handleResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Yêu cầu thất bại (Mã ${res.status})`);
  }
  return data as T;
}

function authHeaders(token: string | null | undefined): Record<string, string> {
  const headers: Record<string, string> = {
    'X-10B4-Client': 'web',
  };
  if (token && token !== COOKIE_SESSION_SENTINEL) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function refreshAdminSession(): Promise<{
  token: string;
  adminName?: string;
  adminEmail?: string;
}> {
  if (!inflightRefreshPromise) {
    inflightRefreshPromise = (async () => {
      try {
        const res = await fetch('/api/auth/refresh', {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-10B4-Client': 'web' },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.token) {
          return {
            ok: false,
            error:
              data?.error ||
              'Phiên quản trị không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
          };
        }
        return {
          ok: true,
          token: String(data.token),
          adminName: data.adminName,
          adminEmail: data.adminEmail,
        };
      } catch {
        return {
          ok: false,
          error: 'Không thể làm mới phiên quản trị. Vui lòng đăng nhập lại.',
        };
      } finally {
        inflightRefreshPromise = null;
      }
    })();
  }

  const result = await inflightRefreshPromise;
  if (!result.ok || !result.token) {
    throw new Error(
      result.error || 'Phiên quản trị không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.'
    );
  }
  adminAuthHandlers.onTokenRefreshed?.(result.token, {
    adminName: result.adminName,
    adminEmail: result.adminEmail,
  });
  return {
    token: result.token,
    adminName: result.adminName,
    adminEmail: result.adminEmail,
  };
}

async function fetchAdminProtected(
  url: string,
  token: string | null | undefined,
  init: RequestInit = {}
): Promise<Response> {
  const buildInit = (activeToken: string | null | undefined): RequestInit => ({
    ...init,
    credentials: 'include',
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      ...authHeaders(activeToken),
    },
  });

  const firstRes = await fetch(url, buildInit(token));
  if (firstRes.status !== 401) {
    return firstRes;
  }

  try {
    const refreshed = await refreshAdminSession();
    const retryRes = await fetch(url, buildInit(refreshed.token));
    if (retryRes.status === 401) {
      const errData = await retryRes.clone().json().catch(() => ({}));
      adminAuthHandlers.onSessionExpired?.(
        errData?.error || 'Phiên quản trị không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.'
      );
    }
    return retryRes;
  } catch (refreshErr) {
    const msg =
      refreshErr instanceof Error
        ? refreshErr.message
        : 'Phiên quản trị không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.';
    adminAuthHandlers.onSessionExpired?.(msg);
    return firstRes;
  }
}

export async function fetchBootstrap(token: string | null): Promise<BootstrapPayload> {
  const res = await fetch('/api/bootstrap', {
    credentials: 'include',
    headers: authHeaders(token),
  });
  return handleResponse<BootstrapPayload>(res);
}

export async function fetchAuthStatus(token: string | null): Promise<AuthStatusPayload> {
  const res = await fetch('/api/auth/status', {
    credentials: 'include',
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
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-10B4-Client': 'web' },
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
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-10B4-Client': 'web' },
    body: JSON.stringify({ email, password }),
  });
  return handleResponse(res);
}

export async function logoutAdmin(token: string | null): Promise<void> {
  const res = await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders(token),
  });
  await handleResponse(res);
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
  const res = await fetchAdminProtected('/api/subjects', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function deleteSubject(token: string, id: string): Promise<void> {
  const res = await fetchAdminProtected(`/api/subjects/${encodeURIComponent(id)}`, token, {
    method: 'DELETE',
  });
  await handleResponse(res);
}

export async function createTopic(
  token: string,
  payload: { subjectId?: string; subjectName?: string; title: string; description?: string }
): Promise<Topic> {
  const res = await fetchAdminProtected('/api/topics', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function deleteTopic(token: string, id: string): Promise<void> {
  const res = await fetchAdminProtected(`/api/topics/${encodeURIComponent(id)}`, token, {
    method: 'DELETE',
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
  const res = await fetchAdminProtected('/api/documents/extract', token, {
    method: 'POST',
    body: formData,
  });
  return handleResponse(res);
}

export async function continueDocumentExtraction(
  token: string,
  docId: string
): Promise<DocumentExtractionPayload> {
  const res = await fetchAdminProtected(
    `/api/documents/${encodeURIComponent(docId)}/extract-next`,
    token,
    {
      method: 'POST',
    }
  );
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
  const res = await fetchAdminProtected(`/api/documents/${encodeURIComponent(docId)}/draft`, token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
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
  const res = await fetchAdminProtected(
    `/api/documents/${encodeURIComponent(docId)}/reverify`,
    token,
    {
      method: 'POST',
    }
  );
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
  partialError?: string;
}> {
  const res = await fetchAdminProtected(
    `/api/documents/${encodeURIComponent(docId)}/ai-assist`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    }
  );
  return handleResponse(res);
}

export async function publishDocumentQuestions(
  token: string,
  docId: string,
  payload: { topicId?: string; questions: ExtractionDraftItem[]; allowMissingOverride?: boolean }
): Promise<{ document: StudyDocument; questions: Question[] }> {
  const res = await fetchAdminProtected(
    `/api/documents/${encodeURIComponent(docId)}/publish`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
  return handleResponse(res);
}

export async function deleteDocument(token: string, id: string): Promise<void> {
  const res = await fetchAdminProtected(`/api/documents/${encodeURIComponent(id)}`, token, {
    method: 'DELETE',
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
  const res = await fetchAdminProtected(url, token, {
    method: isUpdate ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(question),
  });
  return handleResponse(res);
}

export async function deleteQuestion(token: string, id: string): Promise<void> {
  const res = await fetchAdminProtected(`/api/questions/${encodeURIComponent(id)}`, token, {
    method: 'DELETE',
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
  const res = await fetchAdminProtected('/api/ai/budget', token);
  return handleResponse(res);
}

export async function updateAiBudgetControl(
  token: string,
  payload: { pausedByAdmin?: boolean; clearCooldown?: boolean }
): Promise<AiBudgetStatus> {
  const res = await fetchAdminProtected('/api/ai/budget/control', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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
  const res = await fetchAdminProtected('/api/reports', token);
  return handleResponse(res);
}

export async function updateReportStatus(
  token: string,
  reportId: string,
  status: QuestionReport['status'],
  adminNote?: string
): Promise<QuestionReport> {
  const res = await fetchAdminProtected(`/api/reports/${encodeURIComponent(reportId)}`, token, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, adminNote }),
  });
  return handleResponse(res);
}

export async function uploadMusicTrack(token: string, formData: FormData): Promise<MusicTrack> {
  const res = await fetchAdminProtected('/api/music/upload', token, {
    method: 'POST',
    body: formData,
  });
  return handleResponse(res);
}

export async function deleteMusicTrack(token: string, id: string): Promise<void> {
  const res = await fetchAdminProtected(`/api/music/${encodeURIComponent(id)}`, token, {
    method: 'DELETE',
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
  const res = await fetchAdminProtected('/api/admin/device-visits', token);
  return handleResponse(res);
}
