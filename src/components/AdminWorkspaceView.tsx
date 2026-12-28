import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  CheckCircle2,
  Edit3,
  Eye,
  FileText,
  FileUp,
  Flag,
  FolderPlus,
  Headphones,
  Laptop,
  LogOut,
  Play,
  Plus,
  RefreshCw,
  Save,
  SearchCheck,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
} from 'lucide-react';
import type {
  AiBudgetStatus,
  AnswerLocation,
  AnswerOrigin,
  DeviceVisitListResponse,
  ExtractionDraftItem,
  ExtractionIntegrityReport,
  MusicTrack,
  OptionKey,
  Question,
  QuestionModerationCategory,
  QuestionReport,
  QuestionReviewStatus,
  StudyDocument,
  Subject,
  Topic,
} from '../types/index';
import {
  classifyDraftModeration,
  MODERATION_STATUS_META,
  summarizeDraftModeration,
} from '../utils/moderationLogic';
import {
  continueDocumentExtraction,
  createSubject,
  createTopic,
  deleteDocument,
  deleteMusicTrack,
  deleteQuestion,
  deleteSubject,
  deleteTopic,
  fetchAiBudgetStatus,
  fetchAuthStatus,
  fetchDeviceVisits,
  fetchReports,
  loginAdmin,
  logoutAdmin,
  publishDocumentQuestions,
  requestDocumentAiAssist,
  reverifyDocumentDraft,
  saveDocumentDraft,
  saveQuestion,
  setupAdminAccount,
  updateAiBudgetControl,
  updateReportStatus,
  uploadAndExtractDocument,
  uploadMusicTrack,
  type AuthStatusPayload,
} from '../services/apiClient';
import { AdminQuestionEditorModal } from './AdminQuestionEditorModal';

const REPORT_REASON_LABELS: Record<QuestionReport['reasonCategory'], string> = {
  wrong_answer: 'Sai đáp án so với đề cương',
  typo_content: 'Lỗi chính tả / thiếu nội dung',
  missing_options: 'Thiếu phương án lựa chọn (A, B, C, D)',
  missing_image_formula: 'Thiếu hình ảnh / bảng / lỗi công thức',
  other: 'Vấn đề khác',
};

const REPORT_STATUS_META: Record<
  QuestionReport['status'],
  { label: string; tone: string }
> = {
  open: {
    label: 'Chờ xử lý',
    tone: 'text-rose-700 dark:text-rose-300 bg-rose-500/10 border-rose-500/30',
  },
  in_progress: {
    label: 'Đang xử lý',
    tone: 'text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/30',
  },
  resolved: {
    label: 'Đã giải quyết',
    tone: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/25',
  },
};

interface AdminWorkspaceViewProps {
  adminToken: string | null;
  sessionNotice?: string | null;
  onClearSessionNotice?: () => void;
  onSetAdminToken: (token: string | null) => void;
  subjects: Subject[];
  topics: Topic[];
  documents: StudyDocument[];
  questions: Question[];
  musicTracks: MusicTrack[];
  storageMode: 'supabase' | 'local';
  geminiConfigured: boolean;
  onRefreshData: () => Promise<void>;
}

type AdminTab = 'extract' | 'catalog' | 'questions' | 'reports' | 'devices' | 'music';
type DraftFilter = 'all' | 'identified' | 'confirmed' | 'unanswered' | 'needs_review';

const STATUS_LABELS: Record<QuestionReviewStatus, { label: string; tone: string }> = {
  identified: {
    label: 'ĐÃ XÁC MINH',
    tone: 'text-blue-700 dark:text-cyan-300 bg-blue-500/10 border-blue-500/25 dark:border-cyan-400/25',
  },
  needs_review: {
    label: 'CẦN KIỂM TRA',
    tone: 'text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/30',
  },
  unanswered: {
    label: 'CHƯA TÌM THẤY ĐÁP ÁN',
    tone: 'text-rose-700 dark:text-rose-300 bg-rose-500/10 border-rose-500/30',
  },
  confirmed: {
    label: 'ĐÃ DUYỆT',
    tone: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/25',
  },
  published: {
    label: 'ĐÃ XUẤT BẢN',
    tone: 'text-teal-700 dark:text-teal-300 bg-teal-500/10 border-teal-500/25',
  },
};

const ANSWER_ORIGIN_META: Record<AnswerOrigin, { label: string; tone: string }> = {
  official_doc: {
    label: 'Nguồn: Tài liệu chính thức',
    tone: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/20',
  },
  ai_proposed: {
    label: 'Nguồn: AI gợi ý tham khảo',
    tone: 'text-indigo-700 dark:text-indigo-300 bg-indigo-500/10 border-indigo-500/25',
  },
  admin_manual: {
    label: 'Nguồn: Quản trị viên duyệt',
    tone: 'text-teal-700 dark:text-teal-300 bg-teal-500/10 border-teal-500/25',
  },
  unverified: {
    label: 'Chưa xác minh nguồn đáp án',
    tone: 'text-rose-700 dark:text-rose-300 bg-rose-500/10 border-rose-500/25',
  },
};

const ANSWER_LOCATION_LABELS: Record<AnswerLocation, string> = {
  inline_underline: 'Gạch chân trong đề',
  inline_color: 'Chữ màu trong đề',
  inline_highlight: 'Tô sáng trong đề',
  inline_symbol: 'Ký hiệu trong đề',
  below_question: 'Ngay dưới câu hỏi',
  page_footer: 'Đáp án cuối trang',
  section_end: 'Bảng đáp án cuối phần',
  doc_end_key: 'Bảng đáp án cuối tài liệu',
  table_key: 'Bảng Đúng / Sai',
  none: 'Chưa rõ vị trí',
};

function renderAnnotatedExcerpt(raw: string) {
  const parts = raw.split(
    /(\[\[(?:GẠCH_CHÂN_ĐỎ|GẠCH_CHÂN|CHỮ_ĐỎ|CHỮ_MÀU|TÔ_SÁNG|TÔ_ĐỎ)[^\]]*\]\])/g
  );
  return parts.map((part, idx) => {
    const match = part.match(
      /^\[\[(GẠCH_CHÂN_ĐỎ|GẠCH_CHÂN|CHỮ_ĐỎ|CHỮ_MÀU|TÔ_SÁNG|TÔ_ĐỎ)(?:\+[^:]+)?\:([\s\S]*)\]\]$/
    );
    if (!match) {
      return <span key={idx}>{part}</span>;
    }
    const tag = match[1];
    const content = match[2];
    const isRed = tag === 'GẠCH_CHÂN_ĐỎ' || tag === 'CHỮ_ĐỎ' || tag === 'TÔ_ĐỎ';
    const isHighlight = tag === 'TÔ_SÁNG';
    const isUnder = tag === 'GẠCH_CHÂN' || tag === 'GẠCH_CHÂN_ĐỎ' || part.includes('GẠCH_CHÂN');

    return (
      <span
        key={idx}
        className={`px-1 rounded font-semibold ${
          isRed
            ? 'text-rose-600 dark:text-rose-400 bg-rose-500/10'
            : isHighlight
            ? 'text-amber-800 dark:text-amber-200 bg-amber-300/40 dark:bg-amber-500/25'
            : 'text-blue-700 dark:text-cyan-300 bg-blue-500/10'
        } ${isUnder ? 'underline decoration-2 underline-offset-4' : ''}`}
      >
        {content}
      </span>
    );
  });
}

export function AdminWorkspaceView({
  adminToken,
  sessionNotice,
  onClearSessionNotice,
  onSetAdminToken,
  subjects,
  topics,
  documents,
  questions,
  musicTracks,
  storageMode,
  geminiConfigured,
  onRefreshData,
}: AdminWorkspaceViewProps) {
  const [authStatus, setAuthStatus] = useState<AuthStatusPayload | null>(null);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('extract');
  const [reports, setReports] = useState<QuestionReport[]>([]);
  const [aiBudget, setAiBudget] = useState<AiBudgetStatus | null>(null);
  const [togglingBudget, setTogglingBudget] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Tab 1: Extract & Adaptive Verification
  const [extractSubjectName, setExtractSubjectName] = useState('');
  const [extractTopicTitle, setExtractTopicTitle] = useState('');
  const [docTitle, setDocTitle] = useState('');
  const [editionLabel, setEditionLabel] = useState('Đề cương ôn tập · Lớp 10B4');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [reverifying, setReverifying] = useState(false);
  const [assistingAi, setAssistingAi] = useState(false);
  const [draftDoc, setDraftDoc] = useState<StudyDocument | null>(null);
  const [draftSummary, setDraftSummary] = useState('');
  const [draftItems, setDraftItems] = useState<ExtractionDraftItem[]>([]);
  const [integrityReport, setIntegrityReport] = useState<ExtractionIntegrityReport | null>(null);
  const [draftFilter, setDraftFilter] = useState<DraftFilter>('all');
  const [moderationFilter, setModerationFilter] = useState<'all' | QuestionModerationCategory>('all');
  const [showModerationTable, setShowModerationTable] = useState(true);
  const [compareTempId, setCompareTempId] = useState<string | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [confirmMissingOverride, setConfirmMissingOverride] = useState(false);

  // Tab 2: Subject & Topic Manual Creation
  const [newSubName, setNewSubName] = useState('');
  const [newSubCode, setNewSubCode] = useState('');
  const [newSubTeacher, setNewSubTeacher] = useState('');
  const [newSubDesc, setNewSubDesc] = useState('');
  const [newTopicSubName, setNewTopicSubName] = useState('');
  const [newTopicTitle, setNewTopicTitle] = useState('');

  // Tab 3: Question Bank Manual Filter & Editor Modal
  const [qFilterQuery, setQFilterQuery] = useState('');
  const [qFilterReviewOnly, setQFilterReviewOnly] = useState(false);
  const [bankPage, setBankPage] = useState(1);
  const [moderationRowLimit, setModerationRowLimit] = useState(120);
  const [editingQuestion, setEditingQuestion] = useState<Partial<Question> | null>(null);

  // Tab 4: Reports Filter
  const [reportStatusFilter, setReportStatusFilter] = useState<'all' | QuestionReport['status']>('all');

  // Tab 5: Visitor Devices
  const [deviceVisitsData, setDeviceVisitsData] = useState<DeviceVisitListResponse | null>(null);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [deviceSearch, setDeviceSearch] = useState('');
  const [deviceTypeFilter, setDeviceTypeFilter] = useState<'all' | 'mobile' | 'tablet' | 'desktop'>('all');
  const [deviceTimeFilter, setDeviceTimeFilter] = useState<'all' | 'today' | '7d' | '30d'>('all');

  // Tab 6: Music upload
  const [musicTitle, setMusicTitle] = useState('');
  const [musicArtist, setMusicArtist] = useState('10B4 Chill Studio');
  const [musicFile, setMusicFile] = useState<File | null>(null);
  const musicFileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingMusic, setUploadingMusic] = useState(false);

  useEffect(() => {
    void fetchAuthStatus(adminToken)
      .then(setAuthStatus)
      .catch(() => {});
  }, [adminToken]);

  const loadDeviceVisits = async (token: string) => {
    setLoadingDevices(true);
    try {
      const data = await fetchDeviceVisits(token);
      setDeviceVisitsData(data);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Không thể tải danh sách thiết bị truy cập.'
      );
    } finally {
      setLoadingDevices(false);
    }
  };

  useEffect(() => {
    if (adminToken) {
      void fetchReports(adminToken)
        .then(setReports)
        .catch((err) => {
          setErrorBanner(
            err instanceof Error ? err.message : 'Không thể tải danh sách báo cáo lỗi.'
          );
        });
      void fetchAiBudgetStatus(adminToken)
        .then(setAiBudget)
        .catch(() => {});
      void loadDeviceVisits(adminToken);
    } else {
      setDeviceVisitsData(null);
      setReports([]);
      setAiBudget(null);
    }
  }, [adminToken]);

  const savedDraftDocs = useMemo(
    () => documents.filter((d) => d.status === 'draft'),
    [documents]
  );

  const matchedExtractSubject = useMemo(
    () =>
      subjects.find(
        (s) => s.name.trim().toLowerCase() === extractSubjectName.trim().toLowerCase()
      ),
    [subjects, extractSubjectName]
  );

  const extractTopicSuggestions = useMemo(() => {
    if (matchedExtractSubject) {
      return topics.filter((t) => t.subjectId === matchedExtractSubject.id);
    }
    return topics;
  }, [matchedExtractSubject, topics]);

  const moderationSummary = useMemo(
    () => summarizeDraftModeration(draftItems, integrityReport),
    [draftItems, integrityReport]
  );

  const moderationRows = useMemo(
    () =>
      draftItems.map((item, idx) => ({
        item,
        index: idx,
        meta: classifyDraftModeration(item, integrityReport),
      })),
    [draftItems, integrityReport]
  );

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    onClearSessionNotice?.();
    setAuthBusy(true);
    try {
      const isFirstRunSetup = Boolean(
        authStatus &&
          !authStatus.supabaseAuthEnabled &&
          !authStatus.envConfigured &&
          !authStatus.hasClaimedAdmin
      );
      const res = isFirstRunSetup
        ? await setupAdminAccount(authEmail.trim(), authPassword)
        : await loginAdmin(authEmail.trim(), authPassword);
      onSetAdminToken(res.token);
      setAuthPassword('');
      await onRefreshData();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Xác thực Quản trị viên thất bại.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logoutAdmin(adminToken);
    } catch {
      // ignore network errors on logout and always clear client session
    }
    onSetAdminToken(null);
    setDraftDoc(null);
    setDraftItems([]);
    setIntegrityReport(null);
    setDeviceVisitsData(null);
    setReports([]);
    setAiBudget(null);
  };

  // ============================================================================
  // UNAUTHENTICATED ADMIN GATE (EMAIL + PASSWORD VIA SUPABASE OR ENV/FIRST-RUN)
  // ============================================================================
  if (!adminToken) {
    const isFirstRunSetup = Boolean(
      authStatus &&
        !authStatus.supabaseAuthEnabled &&
        !authStatus.envConfigured &&
        !authStatus.hasClaimedAdmin
    );

    return (
      <div className="max-w-md mx-auto py-8 sm:py-14">
        <form
          onSubmit={handleAuthSubmit}
          className="p-6 sm:p-8 rounded-[30px] liquid-glass border border-white/85 dark:border-white/10 space-y-5"
        >
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-600/15 to-cyan-500/15 border border-blue-500/20 dark:border-cyan-400/20 flex items-center justify-center">
            <ShieldCheck className="w-6 h-6 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-blue-600 dark:text-cyan-400">
              {authStatus?.supabaseAuthEnabled
                ? 'Bảo vệ bằng Supabase Auth & bảng admin_profiles'
                : 'Bảo vệ bằng Email & Mật khẩu Quản trị'}
            </p>
            <h1 className="display-font text-2xl sm:text-[26px] font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
              {isFirstRunSetup
                ? 'Thiết lập tài khoản Quản trị lần đầu'
                : 'Đăng nhập Quản trị viên 10B4'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {isFirstRunSetup
                ? 'Tạo Email và Mật khẩu Quản trị duy nhất để bảo vệ quyền thêm môn học, tải đề cương và duyệt câu hỏi.'
                : 'Chỉ tài khoản Quản trị viên được cấp quyền (Email + Mật khẩu) mới có thể truy cập khu vực này.'}
            </p>
          </div>

          <div className="space-y-3.5">
            <div>
              <label
                htmlFor="admin-email-input"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Email Quản trị viên
              </label>
              <input
                id="admin-email-input"
                type="email"
                required
                autoComplete="email"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="admin10b4@example.com"
                className="w-full h-12 px-4 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
              />
            </div>

            <div>
              <label
                htmlFor="admin-passcode-input"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                {isFirstRunSetup ? 'Mật khẩu Quản trị mới (tối thiểu 6 ký tự)' : 'Mật khẩu Quản trị'}
              </label>
              <input
                id="admin-passcode-input"
                type="password"
                required
                autoComplete={isFirstRunSetup ? 'new-password' : 'current-password'}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="Nhập mật khẩu..."
                className="w-full h-12 px-4 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
              />
            </div>
          </div>

          {(authError || sessionNotice) && (
            <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-xs font-medium text-rose-700 dark:text-rose-300">
              {authError || sessionNotice}
            </div>
          )}

          <button
            type="submit"
            disabled={authBusy}
            className="w-full min-h-[48px] rounded-2xl liquid-btn-primary text-sm font-semibold disabled:opacity-60"
          >
            {authBusy
              ? 'Đang xác thực...'
              : isFirstRunSetup
              ? 'Tạo tài khoản Quản trị & Vào trang'
              : 'Đăng nhập Quản trị'}
          </button>
        </form>
      </div>
    );
  }

  // ============================================================================
  // CHUNKED RESUMABLE EXTRACTION & ADAPTIVE ANSWER VERIFICATION HANDLERS
  // ============================================================================
  const applyExtractionPayload = (res: {
    document: StudyDocument;
    summary?: string;
    draftQuestions: ExtractionDraftItem[];
    integrityReport?: ExtractionIntegrityReport;
  }) => {
    setDraftDoc(res.document);
    if (res.summary !== undefined) {
      setDraftSummary(res.summary);
    }
    setDraftItems(res.draftQuestions);
    setIntegrityReport(res.integrityReport || res.document.integrityReport || null);
    setConfirmMissingOverride(false);
    if (res.draftQuestions.length > 0 && !compareTempId) {
      setCompareTempId(res.draftQuestions[0].tempId);
    }
  };

  const chainRemainingChunks = async (initialDoc: StudyDocument) => {
    let latestDoc = initialDoc;
    // Tự động tiếp tục xử lý nối tiếp các phần còn lại cho tài liệu lớn (500+ câu)
    while (latestDoc.extractionProgress && !latestDoc.extractionProgress.isComplete) {
      const nextRes = await continueDocumentExtraction(adminToken, latestDoc.id);
      latestDoc = nextRes.document;
      applyExtractionPayload(nextRes);
    }
    return latestDoc;
  };

  const handleExtractUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    const subjectTrimmed = extractSubjectName.trim();
    if (!selectedFile || !subjectTrimmed) {
      setErrorBanner('Vui lòng nhập tên môn học và chọn tệp đề cương trước khi tải lên.');
      return;
    }

    setErrorBanner(null);
    setNotice(null);
    setExtracting(true);
    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      fd.append('subjectName', subjectTrimmed);
      if (matchedExtractSubject) {
        fd.append('subjectId', matchedExtractSubject.id);
      }
      if (extractTopicTitle.trim()) {
        fd.append('topicTitle', extractTopicTitle.trim());
      }
      fd.append('title', docTitle.trim() || selectedFile.name);
      fd.append('editionLabel', editionLabel.trim() || 'Đề cương ôn tập');

      const firstRes = await uploadAndExtractDocument(adminToken, fd);
      applyExtractionPayload(firstRes);
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setDocTitle('');

      const finalDoc = await chainRemainingChunks(firstRes.document);
      await onRefreshData();
      setNotice(
        `Đã hoàn tất trích xuất ${finalDoc.draftQuestions?.length || 0} câu hỏi. Vui lòng kiểm tra đối chiếu trước khi xuất bản.`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? `${err.message} (Dữ liệu các phần đã xử lý đã được lưu an toàn, bạn có thể bấm "Tiếp tục trích xuất").`
          : 'Lỗi khi trích xuất đề cương.'
      );
      await onRefreshData();
    } finally {
      setExtracting(false);
    }
  };

  const handleResumeExtraction = async (targetDocId: string) => {
    setExtracting(true);
    setErrorBanner(null);
    try {
      const res = await continueDocumentExtraction(adminToken, targetDocId);
      applyExtractionPayload(res);
      const finalDoc = await chainRemainingChunks(res.document);
      await onRefreshData();
      setNotice(`Đã tiếp tục trích xuất xong ${finalDoc.draftQuestions?.length || 0} câu hỏi.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Lỗi khi tiếp tục trích xuất.');
      await onRefreshData();
    } finally {
      setExtracting(false);
    }
  };

  const handleReverifyDraft = async () => {
    if (!draftDoc) return;
    setReverifying(true);
    setErrorBanner(null);
    try {
      const res = await reverifyDocumentDraft(adminToken, draftDoc.id);
      applyExtractionPayload(res);
      await onRefreshData();
      setNotice(
        `Đã rà quét lại file gốc & bảng đáp án: tìm thấy ${res.matchedCount} câu khớp đáp án chuẩn.`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Không thể quét lại đáp án từ file gốc.'
      );
    } finally {
      setReverifying(false);
    }
  };

  const handleRequestAiAssist = async (mode: 'auto' | 'ocr_scan' | 'propose_flagged') => {
    if (!draftDoc) return;
    setAssistingAi(true);
    setErrorBanner(null);
    setNotice(null);
    try {
      const res = await requestDocumentAiAssist(adminToken, draftDoc.id, mode);
      applyExtractionPayload(res);
      await onRefreshData();
      if (res.partialError) {
        setErrorBanner(
          `Đã lưu an toàn ${res.draftQuestions.length} câu trước khi tạm dừng OCR: ${res.partialError}`
        );
      } else {
        setNotice(
          mode === 'ocr_scan'
            ? `Đã dùng AI OCR đọc thêm từ trang scan: tổng cộng ${res.draftQuestions.length} câu${
                res.integrityReport?.scanPagesPendingOcr?.length
                  ? ` (còn ${res.integrityReport.scanPagesPendingOcr.length} trang chưa đọc, bấm lại để đọc tiếp)`
                  : ''
              }.`
            : `AI Free Tier đã đề xuất tham khảo cho ${res.proposedCount} câu chưa rõ/nghi vấn (chưa tự xác nhận — cần quản trị viên duyệt).`
        );
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Không thể gọi hỗ trợ AI Free Tier lúc này.'
      );
    } finally {
      setAssistingAi(false);
    }
  };

  const handleConfirmAllIdentified = () => {
    const actor = authStatus?.adminEmail || 'Quản trị viên';
    setDraftItems((prev) =>
      prev.map((item) => {
        if (item.reviewStatus !== 'identified') return item;
        const hasValidAnswer =
          (item.type === 'multiple_choice' && Boolean(item.correctOption)) ||
          (item.type === 'true_false' &&
            Boolean(item.statements?.some((s) => s.isTrue !== null))) ||
          (item.type === 'short_answer' && Boolean(item.acceptedAnswers?.length));
        if (!hasValidAnswer) return item;
        return {
          ...item,
          needsReview: false,
          reviewStatus: 'confirmed',
          reviewReason: undefined,
          confirmedBy: actor,
        };
      })
    );
    setNotice('Đã xác nhận đồng loạt các câu hỏi đã nhận diện đủ đáp án.');
  };

  const handleSaveDraftEdits = async () => {
    if (!draftDoc) return;
    setSavingDraft(true);
    setErrorBanner(null);
    try {
      const res = await saveDocumentDraft(adminToken, draftDoc.id, draftItems);
      setDraftDoc(res.document);
      setDraftItems(res.draftQuestions);
      setIntegrityReport(res.integrityReport || null);
      await onRefreshData();
      setNotice('Đã lưu bản nháp và cập nhật kết quả kiểm tra chất lượng.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Không thể lưu bản nháp.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handlePublishDraft = async () => {
    if (!draftDoc) return;
    setPublishing(true);
    setErrorBanner(null);
    try {
      await publishDocumentQuestions(adminToken, draftDoc.id, {
        topicId: draftDoc.topicId,
        questions: draftItems,
        allowMissingOverride: confirmMissingOverride,
      });
      setNotice(`Đã xuất bản ${draftItems.length} câu hỏi từ "${draftDoc.title}" cho lớp 10B4.`);
      setDraftDoc(null);
      setDraftItems([]);
      setIntegrityReport(null);
      setCompareTempId(null);
      setConfirmMissingOverride(false);
      await onRefreshData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Chưa thể xuất bản đề cương.');
    } finally {
      setPublishing(false);
    }
  };

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    try {
      await createSubject(adminToken, {
        name: newSubName.trim(),
        code: newSubCode.trim() || undefined,
        teacher: newSubTeacher.trim() || undefined,
        description: newSubDesc.trim(),
        accentColor: 'blue',
      });
      setNewSubName('');
      setNewSubCode('');
      setNewSubTeacher('');
      setNewSubDesc('');
      await onRefreshData();
      setNotice('Đã thêm môn học mới.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Lỗi tạo môn học.');
    }
  };

  const handleCreateTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTopicSubName.trim() || !newTopicTitle.trim()) {
      setErrorBanner('Vui lòng nhập tên môn học và tên chương/chủ đề.');
      return;
    }
    setErrorBanner(null);
    try {
      const matched = subjects.find(
        (s) => s.name.trim().toLowerCase() === newTopicSubName.trim().toLowerCase()
      );
      await createTopic(adminToken, {
        subjectId: matched?.id,
        subjectName: newTopicSubName.trim(),
        title: newTopicTitle.trim(),
      });
      setNewTopicTitle('');
      await onRefreshData();
      setNotice('Đã thêm chương / chủ đề mới.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Lỗi tạo chủ đề.');
    }
  };

  const handleUploadMusic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!musicFile) {
      setErrorBanner('Vui lòng chọn tệp âm thanh MP3/WAV/OGG.');
      return;
    }
    setUploadingMusic(true);
    setErrorBanner(null);
    try {
      const fd = new FormData();
      fd.append('file', musicFile);
      fd.append('title', musicTitle.trim() || musicFile.name);
      fd.append('artist', musicArtist.trim() || '10B4 Chill Studio');
      await uploadMusicTrack(adminToken, fd);
      setMusicTitle('');
      setMusicFile(null);
      if (musicFileInputRef.current) musicFileInputRef.current.value = '';
      await onRefreshData();
      setNotice('Đã thêm bản nhạc mới vào danh sách phát lớp 10B4.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Lỗi tải nhạc lên.');
    } finally {
      setUploadingMusic(false);
    }
  };

  const openReportsCount = reports.filter((r) => r.status !== 'resolved').length;
  const reviewQuestionsCount = questions.filter((q) => q.needsReview).length;

  const filteredReports = reports.filter((r) => {
    if (reportStatusFilter !== 'all' && r.status !== reportStatusFilter) return false;
    return true;
  });

  const filteredBankQuestions = questions.filter((q) => {
    if (qFilterReviewOnly && !q.needsReview) return false;
    const query = qFilterQuery.trim().toLowerCase();
    if (!query) return true;
    const sub = subjects.find((s) => s.id === q.subjectId);
    const topic = q.topicId ? topics.find((t) => t.id === q.topicId) : undefined;
    return (
      q.prompt.toLowerCase().includes(query) ||
      Boolean(sub?.name.toLowerCase().includes(query)) ||
      Boolean(sub?.code.toLowerCase().includes(query)) ||
      Boolean(topic?.title.toLowerCase().includes(query)) ||
      Boolean(q.sourceDocName?.toLowerCase().includes(query))
    );
  });
  const BANK_PAGE_SIZE = 50;
  const bankTotalPages = Math.max(1, Math.ceil(filteredBankQuestions.length / BANK_PAGE_SIZE));
  const safeBankPage = Math.min(Math.max(1, bankPage), bankTotalPages);
  const bankPageStartIdx = (safeBankPage - 1) * BANK_PAGE_SIZE;
  const pagedBankQuestions = filteredBankQuestions.slice(
    bankPageStartIdx,
    bankPageStartIdx + BANK_PAGE_SIZE
  );

  // Live audit calculation on current draft items
  const liveStatusCounts = draftItems.reduce(
    (acc, item) => {
      acc[item.reviewStatus] = (acc[item.reviewStatus] || 0) + 1;
      return acc;
    },
    { identified: 0, needs_review: 0, unanswered: 0, confirmed: 0, published: 0 } as Record<
      QuestionReviewStatus,
      number
    >
  );
  const unresolvedCount = liveStatusCounts.unanswered + liveStatusCounts.needs_review;
  const liveCompleteAnswersCount = draftItems.filter((item) => {
    if (item.type === 'multiple_choice') {
      return Boolean(item.correctOption) && Boolean(item.options && item.options.length >= 2);
    }
    if (item.type === 'true_false') {
      return Boolean(item.statements?.length) && item.statements!.every((s) => s.isTrue !== null);
    }
    return Boolean(item.acceptedAnswers && item.acceptedAnswers.length > 0);
  }).length;
  const hasCountOrSequenceMismatch = Boolean(
    draftItems.length > 0 &&
      unresolvedCount === 0 &&
      ((integrityReport?.expectedSourceCount &&
        draftItems.length < integrityReport.expectedSourceCount) ||
        (integrityReport?.missingNumbers && integrityReport.missingNumbers.length > 0))
  );
  const filteredModerationRows = moderationRows.filter(
    (row) => moderationFilter === 'all' || row.meta.category === moderationFilter
  );
  const filteredDraftItems = draftItems.filter((item) => {
    if (draftFilter === 'all') return true;
    return item.reviewStatus === draftFilter;
  });
  const activeCompareItem =
    draftItems.find((d) => d.tempId === compareTempId) || filteredDraftItems[0] || null;

  const allDeviceVisits = deviceVisitsData?.records || [];
  const filteredDeviceVisits = allDeviceVisits.filter((rec) => {
    if (deviceTypeFilter !== 'all' && rec.deviceType !== deviceTypeFilter) return false;
    if (deviceTimeFilter !== 'all') {
      const seenMs = new Date(rec.lastSeenAt).getTime();
      const nowMs = Date.now();
      if (deviceTimeFilter === 'today') {
        const startOfDay = new Date();
        startOfDay.setHours(0, 0, 0, 0);
        if (seenMs < startOfDay.getTime()) return false;
      } else if (deviceTimeFilter === '7d') {
        if (seenMs < nowMs - 7 * 86400_000) return false;
      } else if (deviceTimeFilter === '30d') {
        if (seenMs < nowMs - 30 * 86400_000) return false;
      }
    }
    const q = deviceSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      rec.studentName.toLowerCase().includes(q) ||
      rec.browser.toLowerCase().includes(q) ||
      rec.os.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6 pb-12">
      {/* Shared Datalists for Optional Autocomplete */}
      <datalist id="admin-subject-suggestions">
        {subjects.map((s) => (
          <option key={s.id} value={s.name} />
        ))}
      </datalist>

      {/* Admin Header */}
      <header className="p-5 sm:p-7 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <p className="font-mono text-[11px] font-medium text-blue-600 dark:text-cyan-400">
            Quản trị viên 10B4{authStatus?.adminEmail ? ` · ${authStatus.adminEmail}` : ''} ·{' '}
            {storageMode === 'supabase' ? 'Supabase Cloud' : 'Máy chủ cục bộ'} ·{' '}
            {geminiConfigured ? 'Gemini AI Sẵn sàng' : 'Chế độ đọc cấu trúc tự động'}
          </p>
          <h1 className="display-font text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Quản lý đề cương, đối chiếu đáp án & ngân hàng câu hỏi
          </h1>
        </div>

        <button
          type="button"
          onClick={handleLogout}
          className="min-h-[42px] px-4 py-2 rounded-2xl border border-slate-200/80 dark:border-white/10 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-white/80 dark:hover:bg-white/10 inline-flex items-center gap-2 self-start md:self-auto whitespace-nowrap transition-colors"
        >
          <LogOut className="w-4 h-4" aria-hidden="true" />
          <span>Đăng xuất Quản trị</span>
        </button>
      </header>

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-1.5 p-1.5 rounded-2xl glass-surface border border-white/80 dark:border-white/10 overflow-x-auto">
        {[
          { id: 'extract', label: 'Tải đề cương & Kiểm chứng AI' },
          { id: 'catalog', label: `Môn học & Tài liệu (${subjects.length})` },
          {
            id: 'questions',
            label: `Ngân hàng câu hỏi (${questions.length}${reviewQuestionsCount > 0 ? ` · ${reviewQuestionsCount} cần duyệt` : ''})`,
          },
          { id: 'reports', label: `Báo cáo câu sai (${openReportsCount})` },
          { id: 'devices', label: `Thiết bị đã truy cập (${allDeviceVisits.length})` },
          { id: 'music', label: `Nhạc học tập (${musicTracks.length})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setActiveTab(tab.id as AdminTab);
              if (tab.id === 'devices' && adminToken) {
                void loadDeviceVisits(adminToken);
              }
            }}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-all ${
              activeTab === tab.id
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {notice && (
        <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-sm text-emerald-900 dark:text-emerald-200 flex items-center gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {errorBanner && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-sm text-rose-900 dark:text-rose-200 flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
          <span>{errorBanner}</span>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: UPLOAD STUDY GUIDE & ADAPTIVE EXTRACTION + SIDE-BY-SIDE CHECK   */}
      {/* ===================================================================== */}
      {activeTab === 'extract' && (
        <div className="space-y-6">
          {/* Free-Tier Zero-Cost Budget Monitor & Pause Toggle */}
          {aiBudget && (
            <section className="p-4 sm:p-5 rounded-[24px] glass-surface border border-white/80 dark:border-white/10 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-teal-700 dark:text-cyan-300">
                    Chính sách API 0 đồng · Khóa Free Tier ({aiBudget.modelId})
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Lượt gọi AI hôm nay:{' '}
                    <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                      {aiBudget.callsToday}/{aiBudget.dailyLimit}
                    </span>{' '}
                    · Tốc độ:{' '}
                    <span className="font-mono font-bold tabular-nums">
                      {aiBudget.callsLastMinute}/{aiBudget.rpmLimit}/phút
                    </span>{' '}
                    · Đã xử lý cục bộ 0đ & cache:{' '}
                    <span className="font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {aiBudget.zeroCostLocalOpsToday + aiBudget.cachedHitsToday} lượt
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {aiBudget.quotaExhausted && (
                    <button
                      type="button"
                      disabled={togglingBudget}
                      onClick={async () => {
                        setTogglingBudget(true);
                        try {
                          const next = await updateAiBudgetControl(adminToken, { clearCooldown: true });
                          setAiBudget(next);
                        } finally {
                          setTogglingBudget(false);
                        }
                      }}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl border border-amber-500/40 text-amber-700 dark:text-amber-300 text-xs font-semibold hover:bg-amber-500/10"
                    >
                      Mở lại hạn mức tạm nghỉ
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={togglingBudget}
                    onClick={async () => {
                      setTogglingBudget(true);
                      try {
                        const next = await updateAiBudgetControl(adminToken, {
                          pausedByAdmin: !aiBudget.pausedByAdmin,
                        });
                        setAiBudget(next);
                      } finally {
                        setTogglingBudget(false);
                      }
                    }}
                    className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                      aiBudget.pausedByAdmin
                        ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                        : 'border-slate-300 dark:border-white/15 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/10'
                    }`}
                  >
                    {aiBudget.pausedByAdmin ? 'Bật lại AI Free Tier' : 'Tạm dừng AI (Chỉ chạy 0đ)'}
                  </button>
                </div>
              </div>

              {(aiBudget.pausedByAdmin || aiBudget.quotaExhausted) && (
                <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
                  {aiBudget.quotaPausedReason ||
                    'Chức năng gọi AI đang tạm dừng. Website vẫn trích xuất Word/PDF văn bản, chấm bài, lưu Sổ câu sai và dùng lời giải cache với 0 lượt API.'}
                </p>
              )}

              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Không tự nâng cấp sang model trả phí. Tải lên đề cương (DOCX, PDF văn bản, TXT, HTML, RTF) chạy hoàn toàn bằng thuật toán 0đ (0 lượt API). AI Free Tier ({aiBudget.modelId}) chỉ chạy khi bấm nút thủ công cho ảnh/PDF scan, gợi ý câu nghi vấn, hoặc khi học sinh yêu cầu "Giải thích sâu với AI".
              </p>
            </section>
          )}

          <form
            onSubmit={handleExtractUpload}
            className="p-5 sm:p-7 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 space-y-5"
          >
            <div className="space-y-1.5">
              <h2 className="display-font text-lg sm:text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
                <span>Tải đề cương gốc & Trích xuất thuật toán 0đ (1.000+ câu)</span>
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="ex-sub-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  1. Nhập tên môn học (thủ công) *
                </label>
                <input
                  id="ex-sub-name"
                  type="text"
                  required
                  list="admin-subject-suggestions"
                  value={extractSubjectName}
                  onChange={(e) => setExtractSubjectName(e.target.value)}
                  placeholder="VD: Toán học 10, Ngữ văn 10, Sinh học..."
                  className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
                />
              </div>

              <div>
                <label htmlFor="ex-topic-title" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  2. Chương / Chủ đề (nhập thủ công, tùy chọn)
                </label>
                <input
                  id="ex-topic-title"
                  type="text"
                  list="admin-extract-topics"
                  value={extractTopicTitle}
                  onChange={(e) => setExtractTopicTitle(e.target.value)}
                  placeholder="VD: Ôn tập Giữa kỳ 1 (để trống = chung toàn môn)"
                  className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
                />
                <datalist id="admin-extract-topics">
                  {extractTopicSuggestions.map((t) => (
                    <option key={t.id} value={t.title} />
                  ))}
                </datalist>
              </div>

              <div>
                <label htmlFor="ex-title" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Tên đề cương hiển thị
                </label>
                <input
                  id="ex-title"
                  type="text"
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  placeholder="Ví dụ: Đề cương Giữa HK1 (527 câu)"
                  className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
                />
              </div>

              <div>
                <label htmlFor="ex-edition" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Nhãn phiên bản đề cương
                </label>
                <input
                  id="ex-edition"
                  type="text"
                  value={editionLabel}
                  onChange={(e) => setEditionLabel(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
                />
              </div>
            </div>

            <div>
              <label htmlFor="ex-file" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                3. Chọn tệp đề cương (PDF, DOC/DOCX, PPTX, ODT, RTF, HTML, Ảnh PNG/JPG, TXT/CSV)
              </label>
              <input
                ref={fileInputRef}
                id="ex-file"
                type="file"
                accept=".pdf,.doc,.docx,.pptx,.odt,.rtf,.html,.htm,.png,.jpg,.jpeg,.webp,.txt,.md,.csv"
                onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                className="block w-full text-sm text-slate-600 dark:text-slate-300 file:mr-4 file:py-2.5 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-blue-500/10 file:text-blue-700 dark:file:bg-cyan-500/15 dark:file:text-cyan-300 hover:file:bg-blue-500/20 cursor-pointer"
              />
            </div>

            <button
              type="submit"
              disabled={extracting || !selectedFile}
              className="min-h-[48px] px-6 py-2.5 rounded-2xl liquid-btn-primary disabled:opacity-50 text-sm font-semibold inline-flex items-center gap-2"
            >
              <FileUp className="w-4 h-4" aria-hidden="true" />
              <span>{extracting ? 'Đang trích xuất & kiểm định...' : 'Tải lên & Lọc đề bằng thuật toán (0đ)'}</span>
            </button>
          </form>

          {/* Saved Drafts Recovery List */}
          {savedDraftDocs.length > 0 && !draftDoc && (
            <section className="p-5 sm:p-6 rounded-[28px] liquid-glass border border-amber-500/30 space-y-3">
              <h3 className="display-font text-base font-bold text-slate-900 dark:text-white">
                Bản nháp đề cương đang chờ kiểm tra / tiếp tục ({savedDraftDocs.length})
              </h3>
              <div className="divide-y divide-slate-200/60 dark:divide-white/10">
                {savedDraftDocs.map((doc) => {
                  const sub = subjects.find((s) => s.id === doc.subjectId);
                  const prog = doc.extractionProgress;
                  return (
                    <div key={doc.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm">
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {doc.title} <span className="text-xs font-normal text-slate-500 dark:text-slate-400">({sub?.name || 'Môn học'})</span>
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          <span className="tabular-nums">{doc.draftQuestions?.length || 0}</span> câu đã lưu
                          {prog ? ` · Phần ${prog.completedChunks}/${prog.totalChunks}` : ''}
                          {prog && !prog.isComplete ? ' · Chưa xong, có thể tiếp tục' : ' · Chờ kiểm tra xuất bản'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {prog && !prog.isComplete && (
                          <button
                            type="button"
                            onClick={() => handleResumeExtraction(doc.id)}
                            disabled={extracting}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                          >
                            <Play className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Tiếp tục trích xuất</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setDraftDoc(doc);
                            setDraftSummary(doc.extractionSummary || '');
                            setDraftItems(doc.draftQuestions || []);
                            setIntegrityReport(doc.integrityReport || null);
                            setConfirmMissingOverride(false);
                            if (doc.draftQuestions && doc.draftQuestions.length > 0) {
                              setCompareTempId(doc.draftQuestions[0].tempId);
                            }
                          }}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-xl liquid-btn-primary text-xs font-semibold"
                        >
                          Mở kiểm tra & đối chiếu
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* ================================================================= */}
          {/* DRAFT INTEGRITY AUDIT & SIDE-BY-SIDE COMPARISON STUDIO            */}
          {/* ================================================================= */}
          {draftDoc && (
            <section className="p-5 sm:p-7 rounded-[30px] liquid-glass border border-blue-500/25 dark:border-cyan-400/25 space-y-6">
              {/* Top Action Bar */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200/60 dark:border-white/10 pb-5">
                <div className="space-y-1">
                  <p className="font-mono text-[11px] font-medium text-blue-600 dark:text-cyan-400">
                    Kiểm chứng chất lượng trước khi công bố · {draftDoc.fileName}
                  </p>
                  <h3 className="display-font text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                    {draftDoc.title} (<span className="tabular-nums">{draftItems.length}</span> câu đã trích xuất)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {draftSummary}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {draftDoc.extractionProgress && !draftDoc.extractionProgress.isComplete && (
                    <button
                      type="button"
                      disabled={extracting}
                      onClick={() => handleResumeExtraction(draftDoc.id)}
                      className="min-h-[42px] px-3.5 py-2 rounded-2xl bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
                    >
                      <Play className="w-4 h-4" aria-hidden="true" />
                      <span>
                        Tiếp tục ({draftDoc.extractionProgress.completedChunks}/
                        {draftDoc.extractionProgress.totalChunks})
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={reverifying || extracting || assistingAi}
                    onClick={handleReverifyDraft}
                    className="min-h-[42px] px-3.5 py-2 rounded-2xl border border-blue-500/30 dark:border-cyan-400/30 text-blue-700 dark:text-cyan-300 hover:bg-blue-500/10 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
                  >
                    {reverifying ? (
                      <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <SearchCheck className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>{reverifying ? 'Đang dò đáp án...' : 'Quét lại đáp án gốc (0đ)'}</span>
                  </button>

                  {Boolean(integrityReport?.scanPagesPendingOcr?.length) && (
                    <button
                      type="button"
                      disabled={assistingAi || extracting}
                      onClick={() => handleRequestAiAssist('ocr_scan')}
                      className="min-h-[42px] px-3.5 py-2 rounded-2xl border border-indigo-500/30 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
                    >
                      <Sparkles className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {assistingAi
                          ? 'Đang OCR bằng AI...'
                          : `Dùng AI OCR ${integrityReport?.scanPagesPendingOcr?.length} trang scan`}
                      </span>
                    </button>
                  )}

                  {unresolvedCount > 0 && (
                    <button
                      type="button"
                      disabled={assistingAi || extracting}
                      onClick={() => handleRequestAiAssist('propose_flagged')}
                      className="min-h-[42px] px-3.5 py-2 rounded-2xl border border-amber-500/35 text-amber-800 dark:text-amber-300 hover:bg-amber-500/10 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
                    >
                      <Sparkles className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {assistingAi
                          ? 'Đang hỏi gợi ý AI...'
                          : `Nhờ AI gợi ý ${Math.min(15, unresolvedCount)} câu chưa rõ`}
                      </span>
                    </button>
                  )}

                  {liveStatusCounts.identified > 0 && (
                    <button
                      type="button"
                      onClick={handleConfirmAllIdentified}
                      className="min-h-[42px] px-3.5 py-2 rounded-2xl border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <CheckCheck className="w-4 h-4" aria-hidden="true" />
                      <span>Xác nhận {liveStatusCounts.identified} câu đã nhận diện</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={savingDraft}
                    onClick={handleSaveDraftEdits}
                    className="min-h-[42px] px-3.5 py-2 rounded-2xl border border-slate-200/80 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:bg-white/80 dark:hover:bg-white/10 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Save className="w-4 h-4" aria-hidden="true" />
                    <span>{savingDraft ? 'Đang lưu...' : 'Lưu bản nháp'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={
                      publishing ||
                      extracting ||
                      draftItems.length === 0 ||
                      unresolvedCount > 0 ||
                      (hasCountOrSequenceMismatch && !confirmMissingOverride) ||
                      Boolean(draftDoc.extractionProgress && !draftDoc.extractionProgress.isComplete)
                    }
                    onClick={handlePublishDraft}
                    className="min-h-[42px] px-5 py-2 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors"
                  >
                    {publishing ? 'Đang xuất bản...' : 'Xuất bản đề cương ngay'}
                  </button>
                </div>
              </div>

              {/* Partial chunk recovery notice if any */}
              {draftDoc.extractionProgress?.lastError && (
                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-900 dark:text-amber-200">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <p className="font-semibold">
                        Một phần tài liệu cần đọc lại ({draftDoc.extractionProgress.lastError})
                      </p>
                      <p className="text-xs opacity-85 mt-0.5">
                        Các phần đã nhận diện trước đó vẫn được giữ nguyên. Bấm thử lại để tiếp tục tìm câu và đáp án.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={extracting}
                    onClick={() => handleResumeExtraction(draftDoc.id)}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Thử đọc lại</span>
                  </button>
                </div>
              )}

              {/* Chunk Progress Bar if multi-part */}
              {draftDoc.extractionProgress && draftDoc.extractionProgress.totalChunks > 1 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-300">
                    <span>
                      Tiến độ xử lý tài liệu lớn: {draftDoc.extractionProgress.completedChunks}/
                      {draftDoc.extractionProgress.totalChunks} phần
                    </span>
                    <span className="font-mono tabular-nums">
                      {Math.round(
                        (draftDoc.extractionProgress.completedChunks /
                          draftDoc.extractionProgress.totalChunks) *
                          100
                      )}
                      %
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-blue-600 to-cyan-500 transition-all duration-300"
                      style={{
                        width: `${Math.round(
                          (draftDoc.extractionProgress.completedChunks /
                            draftDoc.extractionProgress.totalChunks) *
                            100
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Integrity & Count Metrics Bar */}
              <div className="p-4 sm:p-5 rounded-2xl glass-surface border border-white/75 dark:border-white/10 space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs">
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Đếm gốc / Trích xuất</p>
                    <p className="font-mono text-base font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {draftItems.length}
                      {integrityReport?.expectedSourceCount
                        ? ` / ${integrityReport.expectedSourceCount}`
                        : ''}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Đầy đủ đáp án</p>
                    <p className="font-mono text-base font-bold text-teal-600 dark:text-emerald-400 tabular-nums mt-0.5">
                      {liveCompleteAnswersCount} / {draftItems.length}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Đã nhận diện / Xác nhận</p>
                    <p className="font-mono text-base font-bold text-blue-600 dark:text-cyan-400 tabular-nums mt-0.5">
                      {liveStatusCounts.identified + liveStatusCounts.confirmed}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Nghi vấn / Mâu thuẫn</p>
                    <p className="font-mono text-base font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
                      {liveStatusCounts.needs_review}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Chưa rõ đáp án</p>
                    <p className="font-mono text-base font-bold text-rose-600 dark:text-rose-400 tabular-nums mt-0.5">
                      {liveStatusCounts.unanswered}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Tốc độ & Chế độ</p>
                    <p className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200 mt-1 tabular-nums">
                      {integrityReport?.processingDurationMs !== undefined
                        ? `${integrityReport.processingDurationMs}ms · `
                        : ''}
                      {integrityReport?.engineMode === 'hybrid_ai_assisted'
                        ? 'AI Hỗ trợ'
                        : 'Thuật toán 0đ'}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      TN: {draftItems.filter((i) => i.type === 'multiple_choice').length} · Đ/S:{' '}
                      {draftItems.filter((i) => i.type === 'true_false').length} · Ngắn:{' '}
                      {draftItems.filter((i) => i.type === 'short_answer').length}
                    </p>
                  </div>
                </div>

                {/* Per-Section Scoped Breakdown (Bài / Chương) */}
                {integrityReport?.sectionsSummary && integrityReport.sectionsSummary.length > 0 && (
                  <div className="pt-2.5 border-t border-slate-200/60 dark:border-white/10 space-y-1.5">
                    <p className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      Cấu trúc phân vùng phát hiện ({integrityReport.sectionsSummary.length} phần / bài):
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {integrityReport.sectionsSummary.map((sec) => (
                        <div
                          key={`${sec.sectionIndex}-${sec.sectionTitle}`}
                          className="px-3 py-2 rounded-xl bg-white/65 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/10 text-xs flex items-center justify-between gap-2"
                        >
                          <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                            {sec.sectionTitle}
                          </span>
                          <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 shrink-0 tabular-nums">
                            {sec.questionCount} câu
                            {sec.missingNumbers.length > 0
                              ? ` · thiếu ${sec.missingNumbers.length}`
                              : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {(integrityReport?.missingNumbers?.length ||
                  integrityReport?.duplicateNumbers?.length ||
                  integrityReport?.duplicateRiskItems?.length ||
                  integrityReport?.ocrOrStructureIssues?.length ||
                  integrityReport?.scanPagesPendingOcr?.length ||
                  Boolean(
                    integrityReport?.expectedSourceCount &&
                      draftItems.length < integrityReport.expectedSourceCount
                  ) ||
                  unresolvedCount > 0) && (
                  <div className="pt-2.5 border-t border-slate-200/60 dark:border-white/10 space-y-2 text-xs">
                    {integrityReport &&
                      integrityReport.expectedSourceCount > 0 &&
                      draftItems.length < integrityReport.expectedSourceCount && (
                        <p className="text-rose-700 dark:text-rose-300 font-semibold">
                          Chênh lệch số lượng câu hỏi: phát hiện độc lập {integrityReport.expectedSourceCount} câu trong tài liệu gốc nhưng mới trích xuất {draftItems.length} câu.
                        </p>
                      )}
                    {integrityReport && integrityReport.missingNumbers.length > 0 && (
                      <p className="text-amber-700 dark:text-amber-300 font-medium">
                        Cảnh báo thiếu số thứ tự câu:{' '}
                        {integrityReport.missingNumbers.slice(0, 15).join(', ')}
                        {integrityReport.missingNumbers.length > 15 ? '...' : ''}
                      </p>
                    )}
                    {integrityReport && integrityReport.duplicateNumbers.length > 0 && (
                      <p className="text-amber-700 dark:text-amber-300 font-medium">
                        Cảnh báo trùng số thứ tự trong cùng phần:{' '}
                        {integrityReport.duplicateNumbers.join(', ')}
                      </p>
                    )}
                    {integrityReport?.duplicateRiskItems &&
                      integrityReport.duplicateRiskItems.length > 0 && (
                        <p className="text-amber-700 dark:text-amber-300 font-medium">
                          Phát hiện {integrityReport.duplicateRiskItems.length} câu có nguy cơ trùng nội dung.
                        </p>
                      )}
                    {integrityReport?.scanPagesPendingOcr &&
                      integrityReport.scanPagesPendingOcr.length > 0 && (
                        <p className="text-indigo-700 dark:text-indigo-300 font-medium">
                          Trang scan chưa có lớp văn bản: Trang{' '}
                          {integrityReport.scanPagesPendingOcr.join(', ')} (có thể bấm "Dùng AI OCR" ở trên).
                        </p>
                      )}
                    {unresolvedCount > 0 && (
                      <p className="text-rose-700 dark:text-rose-300 font-semibold">
                        Còn {unresolvedCount} câu chưa xác định hoặc cần kiểm tra — hệ thống khóa xuất bản cho tới khi bạn rà soát xong.
                      </p>
                    )}

                    {hasCountOrSequenceMismatch && (
                      <label className="mt-2 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-2.5 text-amber-900 dark:text-amber-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={confirmMissingOverride}
                          onChange={(e) => setConfirmMissingOverride(e.target.checked)}
                          className="w-4 h-4 mt-0.5 rounded accent-amber-600 shrink-0"
                        />
                        <span>
                          <strong>Xác nhận ngoại lệ thiếu câu / nhảy số:</strong> Tôi đã đối chiếu tệp gốc và xác nhận đề giáo viên thực sự không có số thứ tự bị thiếu, cho phép xuất bản {draftItems.length} câu hiện tại.
                        </span>
                      </label>
                    )}
                  </div>
                )}
              </div>

              {/* Structured 6-Status Moderation Table (Bảng kiểm duyệt câu hỏi) */}
              <div className="p-4 sm:p-5 rounded-2xl glass-surface border border-white/75 dark:border-white/10 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="display-font text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                      Bảng kiểm duyệt câu hỏi ({draftItems.length} câu)
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Kiểm tra từng câu theo 6 trạng thái chuẩn và bấm &ldquo;Mở sửa&rdquo; để nhảy thẳng tới phần chỉnh sửa.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowModerationTable((v) => !v)}
                    className="min-h-[34px] px-3 py-1 rounded-xl border border-slate-200/80 dark:border-white/15 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-white/80 dark:hover:bg-white/10 whitespace-nowrap"
                  >
                    {showModerationTable ? 'Thu gọn bảng' : 'Mở bảng kiểm duyệt'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setModerationFilter('all')}
                    className={`min-h-[34px] px-3 py-1 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                      moderationFilter === 'all'
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
                        : 'bg-white/65 dark:bg-white/[0.05] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Tất cả ({draftItems.length})
                  </button>
                  {(Object.keys(MODERATION_STATUS_META) as QuestionModerationCategory[]).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setModerationFilter(cat)}
                      className={`min-h-[34px] px-3 py-1 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors ${
                        moderationFilter === cat
                          ? 'ring-2 ring-blue-600 dark:ring-cyan-400 ' + MODERATION_STATUS_META[cat].tone
                          : 'border-slate-200/70 dark:border-white/10 bg-white/60 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {MODERATION_STATUS_META[cat].label} ({moderationSummary[cat]})
                    </button>
                  ))}
                </div>

                {showModerationTable && (
                  <div className="overflow-x-auto max-h-72 overflow-y-auto rounded-xl border border-slate-200/70 dark:border-white/10 bg-white/55 dark:bg-slate-950/40">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-slate-100/95 dark:bg-slate-900/95 border-b border-slate-200/70 dark:border-white/10 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        <tr>
                          <th className="py-2.5 px-3 whitespace-nowrap">Câu</th>
                          <th className="py-2.5 px-3">Nội dung</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">Trạng thái</th>
                          <th className="py-2.5 px-3">Chi tiết kiểm duyệt</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                        {filteredModerationRows.slice(0, moderationRowLimit).map(({ item, index, meta }) => (
                          <tr key={item.tempId} className="hover:bg-white/70 dark:hover:bg-white/[0.03]">
                            <td className="py-2.5 px-3 font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                              {item.orderNumber ? `Câu ${item.orderNumber}` : `#${index + 1}`}
                            </td>
                            <td className="py-2.5 px-3 max-w-xs">
                              <p className="text-slate-800 dark:text-slate-100 line-clamp-1">{item.prompt}</p>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className={`px-2 py-0.5 rounded-md border font-semibold ${meta.tone}`}>
                                {meta.label}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 max-w-sm">
                              <p className="line-clamp-1">{meta.detail}</p>
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  setDraftFilter('all');
                                  setCompareTempId(item.tempId);
                                  window.setTimeout(() => {
                                    document
                                      .getElementById(`draft-item-${item.tempId}`)
                                      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                  }, 40);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                              >
                                Mở sửa
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {filteredModerationRows.length > moderationRowLimit && (
                      <div className="p-2.5 text-center border-t border-slate-200/60 dark:border-white/10">
                        <button
                          type="button"
                          onClick={() => setModerationRowLimit((prev) => prev + 200)}
                          className="min-h-[34px] px-3 py-1 rounded-lg bg-white/80 dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/15 text-xs font-semibold text-blue-700 dark:text-cyan-300 hover:bg-blue-50 dark:hover:bg-white/10"
                        >
                          Xem thêm ({filteredModerationRows.length - moderationRowLimit} dòng còn lại)
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 5-Group Filter Tabs inside Draft Review */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { id: 'all', label: `Tất cả (${draftItems.length})` },
                    { id: 'identified', label: `Đã nhận diện (${liveStatusCounts.identified})` },
                    { id: 'confirmed', label: `Đã xác nhận (${liveStatusCounts.confirmed})` },
                    { id: 'unanswered', label: `Chưa rõ đáp án (${liveStatusCounts.unanswered})` },
                    { id: 'needs_review', label: `Nghi vấn / Lỗi (${liveStatusCounts.needs_review})` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setDraftFilter(f.id as DraftFilter)}
                      className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                        draftFilter === f.id
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
                          : 'bg-white/60 dark:bg-white/[0.05] text-slate-600 dark:text-slate-300 hover:bg-white/90 dark:hover:bg-white/10'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Split Workspace: Left = Editable Draft Hairline List | Right = Sticky Source Viewer */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
                <div className="xl:col-span-7 rounded-2xl glass-surface border border-white/75 dark:border-white/10 divide-y divide-slate-200/60 dark:divide-white/10 max-h-[72vh] overflow-y-auto">
                  {filteredDraftItems.map((item) => {
                    const realIdx = draftItems.findIndex((d) => d.tempId === item.tempId);
                    const statusBadge = STATUS_LABELS[item.reviewStatus] || STATUS_LABELS.identified;
                    const isSelected = activeCompareItem?.tempId === item.tempId;

                    return (
                      <div
                        key={item.tempId}
                        id={`draft-item-${item.tempId}`}
                        className={`p-4 sm:p-5 space-y-3 transition-colors ${
                          isSelected
                            ? 'bg-blue-500/[0.06] dark:bg-cyan-500/[0.08] border-l-4 border-l-blue-600 dark:border-l-cyan-400'
                            : item.reviewStatus === 'unanswered' || item.reviewStatus === 'needs_review'
                            ? 'bg-amber-500/[0.04]'
                            : ''
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-slate-900 dark:text-white">
                              {item.orderNumber ? `Câu ${item.orderNumber}` : `Câu #${realIdx + 1}`} ·{' '}
                              {item.sourcePage || 'Trang 1'}
                            </span>
                            {item.sectionTitle && (
                              <span className="px-2 py-0.5 rounded-md bg-slate-200/70 dark:bg-white/10 text-slate-700 dark:text-slate-200 font-medium">
                                {item.sectionTitle}
                              </span>
                            )}
                            <span className={`px-2 py-0.5 rounded-md border font-semibold ${statusBadge.tone}`}>
                              {statusBadge.label}
                            </span>
                            {item.answerOrigin && (
                              <span
                                className={`px-2 py-0.5 rounded-md border font-medium ${
                                  ANSWER_ORIGIN_META[item.answerOrigin].tone
                                }`}
                              >
                                {ANSWER_ORIGIN_META[item.answerOrigin].label}
                              </span>
                            )}
                            {item.crossPageMerged && (
                              <span className="px-2 py-0.5 rounded-md bg-sky-500/10 border border-sky-500/25 text-sky-700 dark:text-sky-300 font-medium">
                                Nối qua trang
                              </span>
                            )}
                            {item.teacherOriginalAnswer && (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 font-mono font-semibold">
                                Dấu gốc GV: {item.teacherOriginalAnswer}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => setCompareTempId(item.tempId)}
                              className="text-blue-600 dark:text-cyan-400 font-semibold inline-flex items-center gap-1 hover:underline"
                            >
                              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Đối chiếu gốc</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDraftItems((prev) => prev.filter((d) => d.tempId !== item.tempId))
                              }
                              className="text-rose-600 dark:text-rose-400 hover:underline font-medium"
                            >
                              Xóa
                            </button>
                          </div>
                        </div>

                        {item.sharedContext && (
                          <div className="p-2.5 rounded-xl bg-blue-500/[0.06] dark:bg-cyan-500/[0.08] border border-blue-500/20 text-[11px] text-slate-700 dark:text-slate-300 line-clamp-2">
                            <strong>Ngữ cảnh chung:</strong> {item.sharedContext}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                          <span>
                            <strong>Vị trí đáp án:</strong>{' '}
                            {ANSWER_LOCATION_LABELS[item.answerLocation || 'none']}
                          </span>
                          <span>
                            <strong>Bằng chứng:</strong> {item.markingEvidence || 'Chưa rõ'}
                          </span>
                          {item.parsedGivens && (
                            <span>
                              <strong>Dữ kiện đề:</strong> {item.parsedGivens}
                            </span>
                          )}
                        </div>

                        {(item.reviewReason || item.suspectedConflictReason) && (
                          <p className="text-xs font-medium text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{item.suspectedConflictReason || item.reviewReason}</span>
                          </p>
                        )}

                        {item.aiProposedAnswer && (
                          <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/25 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="text-indigo-800 dark:text-indigo-200 space-y-0.5">
                              <p className="font-medium">
                                AI Free Tier gợi ý tham khảo: <strong>{item.aiProposedAnswer}</strong>
                              </p>
                              {item.aiProposedReason && (
                                <p className="text-[11px] opacity-85">{item.aiProposedReason}</p>
                              )}
                            </div>
                            {item.type === 'multiple_choice' &&
                              ['A', 'B', 'C', 'D', 'E', 'F'].includes(
                                item.aiProposedAnswer.trim().toUpperCase()
                              ) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const copy = [...draftItems];
                                    const nextOpt = item.aiProposedAnswer!
                                      .trim()
                                      .toUpperCase() as OptionKey;
                                    const actor = authStatus?.adminEmail || 'Quản trị viên';
                                    const history = [...(copy[realIdx].revisionHistory || [])];
                                    history.push({
                                      at: new Date().toISOString(),
                                      actor,
                                      action: 'apply_ai_proposal',
                                      previousAnswer: copy[realIdx].correctOption ?? undefined,
                                      newAnswer: nextOpt,
                                    });
                                    copy[realIdx] = {
                                      ...copy[realIdx],
                                      correctOption: nextOpt,
                                      answerOrigin: 'admin_manual',
                                      needsReview: false,
                                      reviewStatus: 'confirmed',
                                      reviewReason: undefined,
                                      confirmedBy: actor,
                                      revisionHistory: history,
                                    };
                                    setDraftItems(copy);
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                                >
                                  Áp dụng &amp; Duyệt {item.aiProposedAnswer}
                                </button>
                              )}
                          </div>
                        )}

                        <textarea
                          rows={2}
                          value={item.prompt}
                          onChange={(e) => {
                            const copy = [...draftItems];
                            copy[realIdx] = { ...copy[realIdx], prompt: e.target.value };
                            setDraftItems(copy);
                          }}
                          className="w-full p-3 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
                        />

                        {item.type === 'multiple_choice' && item.options && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {item.options.map((opt, oIdx) => (
                              <div key={opt.key} className="flex items-center gap-2">
                                <input
                                  type="radio"
                                  name={`draft-mc-${item.tempId}`}
                                  checked={item.correctOption === opt.key}
                                  onChange={() => {
                                    const copy = [...draftItems];
                                    const actor = authStatus?.adminEmail || 'Quản trị viên';
                                    const history = [...(copy[realIdx].revisionHistory || [])];
                                    if (copy[realIdx].correctOption !== opt.key) {
                                      history.push({
                                        at: new Date().toISOString(),
                                        actor,
                                        action: 'admin_select_mc',
                                        previousAnswer: copy[realIdx].correctOption ?? undefined,
                                        newAnswer: opt.key,
                                      });
                                    }
                                    copy[realIdx] = {
                                      ...copy[realIdx],
                                      correctOption: opt.key,
                                      needsReview: false,
                                      reviewStatus: 'confirmed',
                                      reviewReason: undefined,
                                      confirmedBy: actor,
                                      revisionHistory: history.length > 0 ? history : undefined,
                                    };
                                    setDraftItems(copy);
                                  }}
                                  className="w-4 h-4 accent-blue-600 dark:accent-cyan-400 shrink-0"
                                />
                                <span className="font-mono text-xs font-bold text-slate-700 dark:text-slate-200">
                                  {opt.key}.
                                </span>
                                <input
                                  type="text"
                                  value={opt.text}
                                  onChange={(e) => {
                                    const copy = [...draftItems];
                                    const opts = [...(copy[realIdx].options || [])];
                                    opts[oIdx] = { ...opts[oIdx], text: e.target.value };
                                    copy[realIdx] = { ...copy[realIdx], options: opts };
                                    setDraftItems(copy);
                                  }}
                                  className="flex-1 h-9 px-2.5 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-xs text-slate-900 dark:text-white"
                                />
                              </div>
                            ))}
                          </div>
                        )}

                        {item.type === 'true_false' && item.statements && (
                          <div className="space-y-2">
                            {item.statements.map((st, sIdx) => (
                              <div key={st.key} className="flex items-center gap-2">
                                <span className="font-mono text-xs font-bold text-slate-700 dark:text-slate-200">
                                  {st.key})
                                </span>
                                <input
                                  type="text"
                                  value={st.text}
                                  onChange={(e) => {
                                    const copy = [...draftItems];
                                    const sts = [...(copy[realIdx].statements || [])];
                                    sts[sIdx] = { ...sts[sIdx], text: e.target.value };
                                    copy[realIdx] = { ...copy[realIdx], statements: sts };
                                    setDraftItems(copy);
                                  }}
                                  className="flex-1 h-9 px-2.5 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-xs text-slate-900 dark:text-white"
                                />
                                <select
                                  value={st.isTrue === true ? 'true' : st.isTrue === false ? 'false' : 'null'}
                                  onChange={(e) => {
                                    const copy = [...draftItems];
                                    const sts = [...(copy[realIdx].statements || [])];
                                    sts[sIdx] = {
                                      ...sts[sIdx],
                                      isTrue:
                                        e.target.value === 'true'
                                          ? true
                                          : e.target.value === 'false'
                                          ? false
                                          : null,
                                    };
                                    const hasNull = sts.some((x) => x.isTrue === null);
                                    copy[realIdx] = {
                                      ...copy[realIdx],
                                      statements: sts,
                                      needsReview: hasNull,
                                      reviewStatus: hasNull ? 'unanswered' : 'confirmed',
                                      reviewReason: hasNull
                                        ? 'Có nhận định chưa xác định Đúng hay Sai.'
                                        : undefined,
                                    };
                                    setDraftItems(copy);
                                  }}
                                  className="h-9 px-2 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-xs font-semibold text-slate-900 dark:text-white"
                                >
                                  <option value="true">Đúng</option>
                                  <option value="false">Sai</option>
                                  <option value="null">Chưa rõ</option>
                                </select>
                              </div>
                            ))}
                          </div>
                        )}

                        {item.type === 'short_answer' && (
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                            <div className="sm:col-span-6 flex items-center gap-2">
                              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                                Đáp án:
                              </span>
                              <input
                                type="text"
                                value={(item.acceptedAnswers || []).join(', ')}
                                onChange={(e) => {
                                  const copy = [...draftItems];
                                  const arr = e.target.value
                                    .split(',')
                                    .map((s) => s.trim())
                                    .filter(Boolean);
                                  copy[realIdx] = {
                                    ...copy[realIdx],
                                    acceptedAnswers: arr,
                                    answerOrigin: arr.length > 0 ? 'admin_manual' : 'unverified',
                                    needsReview: arr.length === 0,
                                    reviewStatus: arr.length === 0 ? 'unanswered' : 'confirmed',
                                    confirmedBy:
                                      arr.length > 0 ? authStatus?.adminEmail || 'Quản trị viên' : undefined,
                                    reviewReason:
                                      arr.length === 0 ? 'Chưa nhập đáp án cho câu trả lời ngắn.' : undefined,
                                  };
                                  setDraftItems(copy);
                                }}
                                className="flex-1 h-9 px-2.5 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-xs text-slate-900 dark:text-white"
                              />
                            </div>
                            <div className="sm:col-span-3 flex items-center gap-1.5">
                              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                                Đơn vị:
                              </span>
                              <input
                                type="text"
                                placeholder="cm, m/s..."
                                value={item.acceptedUnit || ''}
                                onChange={(e) => {
                                  const copy = [...draftItems];
                                  copy[realIdx] = { ...copy[realIdx], acceptedUnit: e.target.value || undefined };
                                  setDraftItems(copy);
                                }}
                                className="w-full h-9 px-2 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-xs text-slate-900 dark:text-white"
                              />
                            </div>
                            <div className="sm:col-span-3 flex items-center gap-1.5">
                              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                                Sai số ±:
                              </span>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="0.01"
                                value={item.numericTolerance ?? ''}
                                onChange={(e) => {
                                  const copy = [...draftItems];
                                  const v = e.target.value === '' ? undefined : Number(e.target.value);
                                  copy[realIdx] = {
                                    ...copy[realIdx],
                                    numericTolerance: v !== undefined && Number.isFinite(v) ? v : undefined,
                                  };
                                  setDraftItems(copy);
                                }}
                                className="w-full h-9 px-2 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-xs text-slate-900 dark:text-white"
                              />
                            </div>
                          </div>
                        )}

                        {(item.reviewStatus === 'needs_review' ||
                          item.reviewStatus === 'identified') && (
                          <div className="pt-1 flex justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                const copy = [...draftItems];
                                copy[realIdx] = {
                                  ...copy[realIdx],
                                  needsReview: false,
                                  reviewStatus: 'confirmed',
                                  answerOrigin:
                                    copy[realIdx].answerOrigin === 'official_doc'
                                      ? 'official_doc'
                                      : 'admin_manual',
                                  reviewReason: undefined,
                                  confirmedBy: authStatus?.adminEmail || 'Quản trị viên',
                                };
                                setDraftItems(copy);
                              }}
                              className="min-h-[34px] px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1 transition-colors"
                            >
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Duyệt &amp; Xác nhận đáp án</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Right Pane: Side-by-Side Source Document Comparison */}
                <aside className="xl:col-span-5 xl:sticky xl:top-20 p-5 rounded-3xl glass-surface border border-white/75 dark:border-white/10 space-y-4">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200/60 dark:border-white/10 pb-3">
                    <h4 className="display-font text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <FileText className="w-4 h-4 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
                      <span>Đối chiếu tài liệu gốc</span>
                    </h4>
                    <a
                      href={draftDoc.fileUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs font-semibold text-blue-600 dark:text-cyan-400 hover:underline"
                    >
                      Mở tệp gốc
                    </a>
                  </div>

                  {activeCompareItem ? (
                    <div className="space-y-3 text-xs sm:text-sm">
                      <p className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
                        {activeCompareItem.orderNumber
                          ? `Câu ${activeCompareItem.orderNumber}`
                          : 'Câu đang chọn'}{' '}
                        · {activeCompareItem.sourcePage || 'Trang 1'}
                        {activeCompareItem.sectionTitle
                          ? ` · ${activeCompareItem.sectionTitle}`
                          : ''}
                      </p>

                      {(activeCompareItem.teacherOriginalAnswer ||
                        activeCompareItem.aiProposedAnswer) && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                          <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
                            <span className="text-emerald-700 dark:text-emerald-300 font-semibold block">
                              Đáp án gốc giáo viên
                            </span>
                            <span className="font-mono font-bold text-slate-900 dark:text-white">
                              {activeCompareItem.teacherOriginalAnswer || 'Không ghi nhận dấu'}
                            </span>
                          </div>
                          {activeCompareItem.aiProposedAnswer && (
                            <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20">
                              <span className="text-indigo-700 dark:text-indigo-300 font-semibold block">
                                Gợi ý AI Free Tier
                              </span>
                              <span className="font-mono font-bold text-slate-900 dark:text-white">
                                {activeCompareItem.aiProposedAnswer}
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {activeCompareItem.sharedContext && (
                        <div className="p-3 rounded-2xl bg-blue-500/[0.06] dark:bg-cyan-500/[0.08] border border-blue-500/20 text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap max-h-36 overflow-y-auto">
                          <strong className="block text-blue-700 dark:text-cyan-300 mb-1">
                            Ngữ cảnh chung:
                          </strong>
                          {activeCompareItem.sharedContext}
                        </div>
                      )}

                      {activeCompareItem.sourceExcerpt ? (
                        <div className="p-4 rounded-2xl bg-white/85 dark:bg-slate-950/85 border border-slate-200/80 dark:border-white/10 whitespace-pre-wrap leading-relaxed text-xs sm:text-sm text-slate-800 dark:text-slate-200 max-h-72 overflow-y-auto">
                          {renderAnnotatedExcerpt(activeCompareItem.sourceExcerpt)}
                        </div>
                      ) : (
                        <div className="p-4 rounded-2xl bg-white/80 dark:bg-slate-950/80 border border-slate-200/80 dark:border-white/10 text-xs text-slate-600 dark:text-slate-300 space-y-2">
                          <p>
                            Tài liệu gốc là tệp PDF/Hình ảnh. Hãy đối chiếu trực tiếp tại{' '}
                            <strong>{activeCompareItem.sourcePage || 'Trang 1'}</strong> bên dưới hoặc trong cửa sổ tệp gốc.
                          </p>
                          <p>
                            <strong>Dấu hiệu ghi nhận:</strong>{' '}
                            {activeCompareItem.markingEvidence || 'Chưa rõ'}
                          </p>
                        </div>
                      )}

                      {activeCompareItem.revisionHistory &&
                        activeCompareItem.revisionHistory.length > 0 && (
                          <div className="p-3 rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/10 text-[11px] space-y-1">
                            <p className="font-bold text-slate-600 dark:text-slate-300">
                              Lịch sử chỉnh sửa ({activeCompareItem.revisionHistory.length}):
                            </p>
                            {activeCompareItem.revisionHistory.slice(-4).map((rev, rIdx) => (
                              <p key={rIdx} className="text-slate-600 dark:text-slate-400">
                                {rev.actor}: {rev.previousAnswer || '—'} → {rev.newAnswer || '—'}
                              </p>
                            ))}
                          </div>
                        )}

                      {draftDoc.mimeType.startsWith('image/') && (
                        <img
                          src={draftDoc.fileUrl}
                          alt={`Ảnh đề gốc ${draftDoc.fileName}`}
                          className="w-full max-h-80 object-contain rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white"
                        />
                      )}

                      {draftDoc.mimeType === 'application/pdf' && (
                        <iframe
                          title="Xem trước PDF đề cương gốc"
                          src={draftDoc.fileUrl}
                          className="w-full h-72 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white"
                        />
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Bấm "Đối chiếu gốc" ở một câu hỏi bất kỳ bên trái để kiểm tra so sánh 1-1 với tài liệu giáo viên.
                    </p>
                  )}
                </aside>
              </div>
            </section>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: SUBJECTS, TOPICS & DOCUMENTS (MANUAL INPUTS ONLY)              */}
      {/* ===================================================================== */}
      {activeTab === 'catalog' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={handleCreateSubject}
            className="p-5 sm:p-6 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 space-y-4"
          >
            <h2 className="display-font text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FolderPlus className="w-4 h-4 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
              <span>Thêm môn học mới (nhập thủ công)</span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="new-sub-name" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Tên môn học *
                </label>
                <input
                  id="new-sub-name"
                  type="text"
                  required
                  value={newSubName}
                  onChange={(e) => setNewSubName(e.target.value)}
                  placeholder="VD: Sinh học 10, Công nghệ..."
                  className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label htmlFor="new-sub-code" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Mã môn (tùy chọn)
                </label>
                <input
                  id="new-sub-code"
                  type="text"
                  value={newSubCode}
                  onChange={(e) => setNewSubCode(e.target.value)}
                  placeholder="Tự tạo nếu để trống"
                  className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <div>
              <label htmlFor="new-sub-teacher" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Giáo viên / Ghi chú tổ bộ môn (tùy chọn)
              </label>
              <input
                id="new-sub-teacher"
                type="text"
                value={newSubTeacher}
                onChange={(e) => setNewSubTeacher(e.target.value)}
                placeholder="Nhập tên giáo viên nếu muốn hiển thị"
                className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="new-sub-desc" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Mô tả nội dung trọng tâm (tùy chọn)
              </label>
              <input
                id="new-sub-desc"
                type="text"
                value={newSubDesc}
                onChange={(e) => setNewSubDesc(e.target.value)}
                placeholder="VD: Trọng tâm ôn tập học kỳ 1"
                className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              className="min-h-[44px] px-5 py-2 rounded-2xl liquid-btn-primary text-sm font-semibold"
            >
              Tạo môn học
            </button>

            <div className="pt-4 border-t border-slate-200/60 dark:border-white/10 divide-y divide-slate-200/60 dark:divide-white/10">
              {subjects.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Chưa có môn học nào. Hãy tạo môn đầu tiên ở biểu mẫu trên.
                </p>
              ) : (
                subjects.map((s) => (
                  <div key={s.id} className="flex items-center justify-between text-sm py-2.5">
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {s.name} <span className="font-mono text-xs text-slate-500 dark:text-slate-400">({s.code})</span>
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteSubject(adminToken, s.id);
                        await onRefreshData();
                      }}
                      aria-label={`Xóa môn ${s.name}`}
                      className="min-h-[36px] min-w-[36px] rounded-xl text-rose-600 hover:bg-rose-500/10 flex items-center justify-center transition-colors"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </form>

          <div className="space-y-6">
            <form
              onSubmit={handleCreateTopic}
              className="p-5 sm:p-6 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 space-y-4"
            >
              <h2 className="display-font text-base font-bold text-slate-900 dark:text-white">
                Thêm chương / chủ đề mới
              </h2>
              <div>
                <label htmlFor="topic-sub-name" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Tên môn học *
                </label>
                <input
                  id="topic-sub-name"
                  type="text"
                  required
                  list="admin-subject-suggestions"
                  value={newTopicSubName}
                  onChange={(e) => setNewTopicSubName(e.target.value)}
                  placeholder="Nhập tên môn học..."
                  className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={newTopicTitle}
                  onChange={(e) => setNewTopicTitle(e.target.value)}
                  placeholder="Tên chương / chủ đề..."
                  aria-label="Tên chương hoặc chủ đề mới"
                  className="flex-1 h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white"
                />
                <button
                  type="submit"
                  className="min-h-[44px] px-4 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-sm font-semibold whitespace-nowrap"
                >
                  Thêm
                </button>
              </div>

              <div className="max-h-48 overflow-y-auto divide-y divide-slate-200/60 dark:divide-white/10 pt-2">
                {topics.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                    Chưa có chương hoặc chủ đề nào.
                  </p>
                ) : (
                  topics.map((t) => {
                    const sub = subjects.find((s) => s.id === t.subjectId);
                    return (
                      <div key={t.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-700 dark:text-slate-200">
                          <strong className="text-blue-600 dark:text-cyan-400">{sub?.name || 'Môn'}:</strong>{' '}
                          {t.title}
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteTopic(adminToken, t.id);
                            await onRefreshData();
                          }}
                          aria-label={`Xóa chủ đề ${t.title}`}
                          className="text-rose-600 dark:text-rose-400 hover:underline shrink-0"
                        >
                          Xóa
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </form>

            <div className="p-5 sm:p-6 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 space-y-3">
              <h2 className="display-font text-base font-bold text-slate-900 dark:text-white">
                Tài liệu đề cương đã lưu (<span className="tabular-nums">{documents.length}</span>)
              </h2>
              {documents.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Chưa có tài liệu đề cương nào được tải lên.
                </p>
              ) : (
                <div className="divide-y divide-slate-200/60 dark:divide-white/10">
                  {documents.map((d) => (
                    <div key={d.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 dark:text-white truncate">{d.title}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {d.status === 'published' ? 'Đã xuất bản' : 'Bản nháp'} · {d.fileName}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteDocument(adminToken, d.id);
                          await onRefreshData();
                        }}
                        aria-label={`Xóa tài liệu ${d.title}`}
                        className="min-h-[36px] min-w-[36px] rounded-xl text-rose-600 hover:bg-rose-500/10 flex items-center justify-center shrink-0 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: QUESTION BANK                                                  */}
      {/* ===================================================================== */}
      {activeTab === 'questions' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[240px]">
              <input
                type="search"
                list="admin-subject-suggestions"
                value={qFilterQuery}
                onChange={(e) => {
                  setQFilterQuery(e.target.value);
                  setBankPage(1);
                }}
                placeholder="Lọc theo tên môn, chủ đề hoặc câu hỏi..."
                aria-label="Lọc ngân hàng câu hỏi theo môn học hoặc nội dung"
                className="h-11 px-4 rounded-2xl glass-surface border border-white/80 dark:border-white/10 text-sm text-slate-900 dark:text-white w-full sm:w-80 focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
              />

              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={qFilterReviewOnly}
                  onChange={(e) => {
                    setQFilterReviewOnly(e.target.checked);
                    setBankPage(1);
                  }}
                  className="w-4 h-4 accent-amber-600"
                />
                <span>Chỉ hiện câu cần kiểm tra ({reviewQuestionsCount})</span>
              </label>
            </div>

            <button
              type="button"
              onClick={() => setEditingQuestion({})}
              className="min-h-[44px] px-4 py-2 rounded-2xl liquid-btn-primary text-sm font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Thêm câu hỏi</span>
            </button>
          </div>

          {filteredBankQuestions.length === 0 ? (
            <div className="p-10 rounded-[28px] liquid-glass border border-dashed border-slate-300/80 dark:border-white/15 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                Chưa có câu hỏi nào phù hợp
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Hãy tải đề cương ở tab "Tải đề cương & Kiểm chứng AI" hoặc bấm "Thêm câu hỏi" để tự tạo câu mới.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                <span>
                  Hiển thị {bankPageStartIdx + 1}–{Math.min(bankPageStartIdx + BANK_PAGE_SIZE, filteredBankQuestions.length)} trên tổng{' '}
                  <strong className="text-slate-900 dark:text-white">{filteredBankQuestions.length.toLocaleString('vi-VN')}</strong> câu hỏi
                  {filteredBankQuestions.length !== questions.length && ` (lọc từ ${questions.length.toLocaleString('vi-VN')} câu)`}
                  {' · '}Dung lượng ngân hàng: <strong className="text-slate-900 dark:text-white">{questions.length.toLocaleString('vi-VN')} / 50.000</strong>
                </span>
                {bankTotalPages > 1 && (
                  <span>
                    Trang {safeBankPage}/{bankTotalPages}
                  </span>
                )}
              </div>

              <div className="divide-y divide-slate-200/60 dark:divide-white/10 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 overflow-hidden">
                {pagedBankQuestions.map((q) => {
                  const sub = subjects.find((s) => s.id === q.subjectId);
                  const topic = q.topicId ? topics.find((t) => t.id === q.topicId) : undefined;
                  return (
                    <div key={q.id} className="p-4 sm:p-5 flex items-start justify-between gap-4">
                      <div className="space-y-1 min-w-0">
                        <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {sub?.name || 'Môn học'}
                          {topic ? ` · ${topic.title}` : ''}
                          {q.orderNumber ? ` · Câu ${q.orderNumber}` : ''} · {q.type} ·{' '}
                          {q.published ? 'Đã xuất bản' : 'Chờ duyệt'}
                          {q.markingEvidence ? ` · ${q.markingEvidence}` : ''}
                        </p>
                        <p className="text-sm text-slate-900 dark:text-slate-100">{q.prompt}</p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setEditingQuestion(q)}
                          aria-label="Sửa câu hỏi"
                          className="min-h-[38px] min-w-[38px] rounded-xl text-blue-600 dark:text-cyan-400 hover:bg-blue-500/10 flex items-center justify-center transition-colors"
                        >
                          <Edit3 className="w-4 h-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteQuestion(adminToken, q.id);
                            await onRefreshData();
                          }}
                          aria-label="Xóa câu hỏi"
                          className="min-h-[38px] min-w-[38px] rounded-xl text-rose-600 hover:bg-rose-500/10 flex items-center justify-center transition-colors"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {bankTotalPages > 1 && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={safeBankPage <= 1}
                    onClick={() => setBankPage((p) => Math.max(1, p - 1))}
                    className="min-h-[40px] px-4 rounded-xl border border-slate-300/80 dark:border-white/15 bg-white/75 dark:bg-white/[0.06] text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-40"
                  >
                    Trang trước
                  </button>
                  <span className="font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    {safeBankPage} / {bankTotalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safeBankPage >= bankTotalPages}
                    onClick={() => setBankPage((p) => Math.min(bankTotalPages, p + 1))}
                    className="min-h-[40px] px-4 rounded-xl border border-slate-300/80 dark:border-white/15 bg-white/75 dark:bg-white/[0.06] text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-40"
                  >
                    Trang sau
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: STUDENT QUESTION REPORTS                                       */}
      {/* ===================================================================== */}
      {activeTab === 'reports' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'all', label: `Tất cả (${reports.length})` },
                {
                  id: 'open',
                  label: `Chờ xử lý (${reports.filter((r) => r.status === 'open').length})`,
                },
                {
                  id: 'in_progress',
                  label: `Đang xử lý (${reports.filter((r) => r.status === 'in_progress').length})`,
                },
                {
                  id: 'resolved',
                  label: `Đã giải quyết (${reports.filter((r) => r.status === 'resolved').length})`,
                },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setReportStatusFilter(tab.id as 'all' | QuestionReport['status'])}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                    reportStatusFilter === tab.id
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
                      : 'glass-surface border border-white/80 dark:border-white/10 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredReports.length === 0 ? (
            <div className="p-10 rounded-[28px] liquid-glass border border-dashed border-slate-300/80 dark:border-white/15 text-center text-sm text-slate-500 dark:text-slate-400">
              {reports.length === 0
                ? 'Chưa có báo cáo câu sai nào từ học sinh.'
                : 'Không có báo cáo nào ở trạng thái đang lọc.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-200/60 dark:divide-white/10 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 overflow-hidden">
              {filteredReports.map((rep) => {
                const sub = subjects.find((s) => s.id === rep.subjectId);
                const linkedQ = questions.find((q) => q.id === rep.questionId);
                const statusMeta = REPORT_STATUS_META[rep.status] || REPORT_STATUS_META.open;
                const reasonLabel =
                  REPORT_REASON_LABELS[rep.reasonCategory] || 'Vấn đề khác';
                return (
                  <div key={rep.id} className="p-5 sm:p-6 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                          <Flag className="w-3.5 h-3.5 text-rose-600 shrink-0" aria-hidden="true" />
                          <span>
                            {sub?.name || 'Môn học'}
                            {rep.documentTitle ? ` · ${rep.documentTitle}` : ''} · Người báo:{' '}
                            {rep.reporterName}
                          </span>
                        </span>
                        <span className={`px-2 py-0.5 rounded-md border font-semibold ${statusMeta.tone}`}>
                          {statusMeta.label}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-200/70 dark:bg-white/10 text-slate-700 dark:text-slate-200 font-medium">
                          {reasonLabel}
                        </span>
                      </div>
                      <span className="font-mono text-slate-400 tabular-nums">
                        {new Date(rep.createdAt).toLocaleString('vi-VN')}
                      </span>
                    </div>

                    <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                      Câu hỏi: {rep.questionPrompt}
                    </p>
                    <p className="text-sm font-medium text-slate-900 dark:text-white">
                      Chi tiết lỗi: {rep.description}
                    </p>
                    {rep.adminNote && (
                      <p className="text-xs text-blue-700 dark:text-cyan-300">
                        Ghi chú xử lý: {rep.adminNote}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {linkedQ && (
                        <button
                          type="button"
                          onClick={() => setEditingQuestion(linkedQ)}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-xl liquid-btn-primary text-xs font-semibold whitespace-nowrap"
                        >
                          Mở & Sửa câu hỏi này
                        </button>
                      )}
                      {rep.status !== 'in_progress' && rep.status !== 'resolved' && (
                        <button
                          type="button"
                          onClick={async () => {
                            const updated = await updateReportStatus(
                              adminToken,
                              rep.id,
                              'in_progress'
                            );
                            setReports((prev) =>
                              prev.map((item) => (item.id === rep.id ? updated : item))
                            );
                          }}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/15 text-xs font-semibold text-amber-800 dark:text-amber-300 whitespace-nowrap transition-colors"
                        >
                          Đánh dấu đang xử lý
                        </button>
                      )}
                      {rep.status !== 'resolved' ? (
                        <button
                          type="button"
                          onClick={async () => {
                            const updated = await updateReportStatus(
                              adminToken,
                              rep.id,
                              'resolved'
                            );
                            setReports((prev) =>
                              prev.map((item) => (item.id === rep.id ? updated : item))
                            );
                          }}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/15 text-xs font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap transition-colors"
                        >
                          Đánh dấu đã giải quyết
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            const updated = await updateReportStatus(adminToken, rep.id, 'open');
                            setReports((prev) =>
                              prev.map((item) => (item.id === rep.id ? updated : item))
                            );
                          }}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-200/80 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-white/70 dark:hover:bg-white/10 whitespace-nowrap transition-colors"
                        >
                          Mở lại báo cáo
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: VISITOR DEVICES LOG (ADMIN ONLY)                               */}
      {/* ===================================================================== */}
      {activeTab === 'devices' && (
        <div className="space-y-4">
          <div className="p-5 sm:p-6 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="display-font text-lg font-bold text-slate-900 dark:text-white">
                  Thiết bị đã truy cập website
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Theo dõi tên hiển thị, loại thiết bị, trình duyệt và số lượt truy cập theo từng mã trình duyệt.
                </p>
              </div>
              <button
                type="button"
                disabled={loadingDevices}
                onClick={() => adminToken && loadDeviceVisits(adminToken)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/70 dark:bg-white/[0.05] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/10 inline-flex items-center gap-1.5 self-start sm:self-auto"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingDevices ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{loadingDevices ? 'Đang tải...' : 'Làm mới'}</span>
              </button>
            </div>

            {deviceVisitsData?.migrationRequired && (
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs sm:text-sm text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Cần chạy migration Supabase cho bảng device_visits</p>
                  <p className="text-xs opacity-90 mt-0.5">
                    {deviceVisitsData.migrationMessage ||
                      'Hãy mở Supabase SQL Editor và chạy tệp supabase/schema.sql (an toàn, không làm mất dữ liệu cũ).'}
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
              <div className="p-3.5 rounded-2xl bg-white/60 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/10">
                <p className="text-xs text-slate-500 dark:text-slate-400">Tổng thiết bị</p>
                <p className="font-mono text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {allDeviceVisits.length}
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-white/60 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/10">
                <p className="text-xs text-slate-500 dark:text-slate-400">Tổng lượt truy cập</p>
                <p className="font-mono text-xl font-bold text-blue-600 dark:text-cyan-400 tabular-nums mt-0.5">
                  {allDeviceVisits.reduce((sum, r) => sum + r.visitCount, 0)}
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-white/60 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/10">
                <p className="text-xs text-slate-500 dark:text-slate-400">Điện thoại / Tablet</p>
                <p className="font-mono text-xl font-bold text-teal-600 dark:text-emerald-400 tabular-nums mt-0.5">
                  {allDeviceVisits.filter((r) => r.deviceType !== 'desktop').length}
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-white/60 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/10">
                <p className="text-xs text-slate-500 dark:text-slate-400">Máy tính</p>
                <p className="font-mono text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {allDeviceVisits.filter((r) => r.deviceType === 'desktop').length}
                </p>
              </div>
            </div>

            {/* Search & Filters */}
            <div className="flex flex-col md:flex-row gap-3">
              <input
                type="search"
                value={deviceSearch}
                onChange={(e) => setDeviceSearch(e.target.value)}
                placeholder="Tìm theo tên học sinh, trình duyệt hoặc hệ điều hành..."
                aria-label="Tìm kiếm thiết bị truy cập"
                className="flex-1 h-11 px-4 rounded-2xl border border-slate-200/80 dark:border-white/15 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <select
                value={deviceTypeFilter}
                onChange={(e) =>
                  setDeviceTypeFilter(e.target.value as 'all' | 'mobile' | 'tablet' | 'desktop')
                }
                aria-label="Lọc theo loại thiết bị"
                className="h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/15 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white"
              >
                <option value="all">Tất cả loại thiết bị</option>
                <option value="mobile">Điện thoại</option>
                <option value="tablet">Máy tính bảng</option>
                <option value="desktop">Máy tính</option>
              </select>
              <select
                value={deviceTimeFilter}
                onChange={(e) =>
                  setDeviceTimeFilter(e.target.value as 'all' | 'today' | '7d' | '30d')
                }
                aria-label="Lọc theo khoảng thời gian truy cập"
                className="h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/15 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white"
              >
                <option value="all">Mọi thời điểm</option>
                <option value="today">Hôm nay</option>
                <option value="7d">7 ngày qua</option>
                <option value="30d">30 ngày qua</option>
              </select>
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Lưu ý kỹ thuật: Mỗi trình duyệt tạo một mã thiết bị ngẫu nhiên lưu trong localStorage. Nếu xóa dữ liệu duyệt web, dùng tab ẩn danh hoặc đổi máy/trình duyệt khác, hệ thống sẽ ghi nhận một mã mới. Không thu thập IP cá nhân hay dữ liệu nhạy cảm.
            </p>
          </div>

          {filteredDeviceVisits.length === 0 ? (
            <div className="p-10 rounded-[28px] liquid-glass border border-dashed border-slate-300/80 dark:border-white/15 text-center text-sm text-slate-500 dark:text-slate-400">
              {allDeviceVisits.length === 0
                ? 'Chưa ghi nhận thiết bị truy cập nào.'
                : 'Không có thiết bị nào khớp với bộ lọc hiện tại.'}
            </div>
          ) : (
            <div className="rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 overflow-hidden">
              {/* Mobile Responsive Device List */}
              <div className="md:hidden divide-y divide-slate-200/60 dark:divide-white/10">
                {filteredDeviceVisits.map((rec) => {
                  const DeviceIcon =
                    rec.deviceType === 'mobile'
                      ? Smartphone
                      : rec.deviceType === 'tablet'
                      ? Tablet
                      : Laptop;
                  const deviceLabel =
                    rec.deviceType === 'mobile'
                      ? 'Điện thoại'
                      : rec.deviceType === 'tablet'
                      ? 'Máy tính bảng'
                      : 'Máy tính';
                  return (
                    <div key={rec.deviceId} className="p-4 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {rec.studentName}
                          </p>
                          <p className="font-mono text-[11px] text-slate-400 truncate">
                            {rec.deviceId}
                          </p>
                        </div>
                        <span className="font-mono font-bold text-blue-600 dark:text-cyan-400 tabular-nums shrink-0">
                          {rec.visitCount} lượt
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-300">
                        <span className="inline-flex items-center gap-1 font-medium">
                          <DeviceIcon className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
                          {deviceLabel}
                        </span>
                        <span>{rec.browser} · {rec.os}</span>
                      </div>
                      <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        Gần nhất: {new Date(rec.lastSeenAt).toLocaleString('vi-VN')}
                      </p>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200/70 dark:border-white/10 text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                      <th className="py-3.5 px-4 sm:px-5">Tên học sinh</th>
                      <th className="py-3.5 px-4">Thiết bị</th>
                      <th className="py-3.5 px-4">Trình duyệt / Hệ điều hành</th>
                      <th className="py-3.5 px-4 text-right">Số lượt</th>
                      <th className="py-3.5 px-4">Truy cập gần nhất</th>
                      <th className="py-3.5 px-4 sm:px-5">Lần đầu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                    {filteredDeviceVisits.map((rec) => {
                      const DeviceIcon =
                        rec.deviceType === 'mobile'
                          ? Smartphone
                          : rec.deviceType === 'tablet'
                          ? Tablet
                          : Laptop;
                      const deviceLabel =
                        rec.deviceType === 'mobile'
                          ? 'Điện thoại'
                          : rec.deviceType === 'tablet'
                          ? 'Máy tính bảng'
                          : 'Máy tính';
                      return (
                        <tr
                          key={rec.deviceId}
                          className="hover:bg-white/40 dark:hover:bg-white/[0.03] transition-colors"
                        >
                          <td className="py-3.5 px-4 sm:px-5">
                            <p className="font-semibold text-slate-900 dark:text-white">
                              {rec.studentName}
                            </p>
                            <p className="font-mono text-[11px] text-slate-400 truncate max-w-[160px]">
                              {rec.deviceId}
                            </p>
                          </td>
                          <td className="py-3.5 px-4">
                            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200 font-medium whitespace-nowrap">
                              <DeviceIcon className="w-4 h-4 text-blue-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
                              <span>{deviceLabel}</span>
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-slate-700 dark:text-slate-200">
                            {rec.browser} · {rec.os}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                            {rec.visitCount}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                            {new Date(rec.lastSeenAt).toLocaleString('vi-VN')}
                          </td>
                          <td className="py-3.5 px-4 sm:px-5 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                            {new Date(rec.firstSeenAt).toLocaleString('vi-VN')}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 6: CHILL MUSIC MANAGER                                            */}
      {/* ===================================================================== */}
      {activeTab === 'music' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={handleUploadMusic}
            className="p-5 sm:p-6 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 space-y-4"
          >
            <h2 className="display-font text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Headphones className="w-4 h-4 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
              <span>Tải nhạc học tập lên danh sách phát</span>
            </h2>
            <input
              type="text"
              value={musicTitle}
              onChange={(e) => setMusicTitle(e.target.value)}
              placeholder="Tên bản nhạc (VD: Lo-fi buổi tối ôn bài)"
              className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white"
            />
            <input
              type="text"
              value={musicArtist}
              onChange={(e) => setMusicArtist(e.target.value)}
              placeholder="Nghệ sĩ / Nguồn"
              className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white"
            />
            <input
              ref={musicFileInputRef}
              type="file"
              accept=".mp3,.wav,.ogg,.m4a"
              onChange={(e) => setMusicFile(e.target.files?.[0] || null)}
              className="block w-full text-sm text-slate-600 dark:text-slate-300 file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-blue-500/10 file:text-blue-700 dark:file:bg-cyan-500/15 dark:file:text-cyan-300 cursor-pointer"
            />
            <button
              type="submit"
              disabled={uploadingMusic || !musicFile}
              className="min-h-[44px] px-5 py-2 rounded-2xl liquid-btn-primary disabled:opacity-50 text-sm font-semibold"
            >
              {uploadingMusic ? 'Đang tải lên...' : 'Tải bản nhạc lên'}
            </button>
          </form>

          <div className="p-5 sm:p-6 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 space-y-3">
            <h2 className="display-font text-base font-bold text-slate-900 dark:text-white">
              Danh sách nhạc hiện tại (<span className="tabular-nums">{musicTracks.length}</span>)
            </h2>
            <div className="divide-y divide-slate-200/60 dark:divide-white/10">
              {musicTracks.map((t) => (
                <div key={t.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 dark:text-white truncate">{t.title}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t.artist} · {t.isBuiltIn ? 'Nhạc nền tích hợp' : 'Tệp tải lên'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteMusicTrack(adminToken, t.id);
                      await onRefreshData();
                    }}
                    aria-label={`Xóa bài ${t.title}`}
                    className="min-h-[36px] min-w-[36px] rounded-xl text-rose-600 hover:bg-rose-500/10 flex items-center justify-center shrink-0 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {editingQuestion && (
        <AdminQuestionEditorModal
          initial={editingQuestion}
          subjects={subjects}
          topics={topics}
          onClose={() => setEditingQuestion(null)}
          onSave={async (payload) => {
            await saveQuestion(adminToken, payload);
            await onRefreshData();
            setNotice('Đã lưu cập nhật câu hỏi.');
          }}
        />
      )}
    </div>
  );
}
