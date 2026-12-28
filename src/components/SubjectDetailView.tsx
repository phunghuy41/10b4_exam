import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  BookOpen,
  Clock,
  ExternalLink,
  FileText,
  Layers,
  Play,
  RotateCcw,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  PracticeMode,
  Question,
  QuestionType,
  SavedQuizSession,
  StudentProgressState,
  StudyDocument,
  Subject,
  Topic,
} from '../types/index';
import { computeSubjectProgress, sortQuestionsOriginalOrder } from '../utils/quizLogic';
import {
  buildQuickRangePresets,
  describeQuestionPosition,
  getFirstUnansweredPosition,
  stripLeadingQuestionPrefix,
} from '../utils/sessionPersistence';

export interface PracticeLaunchConfig {
  subjectId: string;
  mode: PracticeMode;
  topicId?: string;
  documentId?: string;
  questionType?: QuestionType;
  bookmarkedOnly?: boolean;
  rangeStart?: number;
  rangeEnd?: number;
  startQuestionId?: string;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  examMinutes?: number;
}

interface SubjectDetailViewProps {
  subject: Subject;
  topics: Topic[];
  documents: StudyDocument[];
  questions: Question[];
  progress: StudentProgressState;
  savedSession?: SavedQuizSession | null;
  onResumeSession?: (session: SavedQuizSession) => void;
  onDiscardSavedSession?: (subjectId: string) => void;
  onBack: () => void;
  onLaunchPractice: (config: PracticeLaunchConfig) => void;
  onToggleBookmark: (questionId: string) => void;
}

function formatShortElapsed(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}p ${String(r).padStart(2, '0')}s`;
}

export function SubjectDetailView({
  subject,
  topics,
  documents,
  questions,
  progress,
  savedSession,
  onResumeSession,
  onDiscardSavedSession,
  onBack,
  onLaunchPractice,
  onToggleBookmark,
}: SubjectDetailViewProps) {
  const [selectedTopicId, setSelectedTopicId] = useState<string>('all');
  const [selectedDocumentId, setSelectedDocumentId] = useState<string>('all');
  const [selectedType, setSelectedType] = useState<'all' | QuestionType>('all');
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [rangeStartInput, setRangeStartInput] = useState<string>('');
  const [rangeEndInput, setRangeEndInput] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState('');
  const [shuffleQuestions, setShuffleQuestions] = useState(false);
  const [shuffleOptions, setShuffleOptions] = useState(false);
  const [visibleCount, setVisibleCount] = useState(30);

  const subjectTopics = useMemo(
    () => topics.filter((t) => t.subjectId === subject.id).sort((a, b) => a.orderIndex - b.orderIndex),
    [topics, subject.id]
  );

  const subjectDocs = useMemo(
    () => documents.filter((d) => d.subjectId === subject.id),
    [documents, subject.id]
  );

  const subjectQuestions = useMemo(
    () =>
      sortQuestionsOriginalOrder(
        questions.filter((q) => q.subjectId === subject.id && q.published)
      ),
    [questions, subject.id]
  );

  const stats = useMemo(
    () => computeSubjectProgress(subject.id, questions, progress.statsByQuestion),
    [subject.id, questions, progress.statsByQuestion]
  );

  const bookmarkedSet = useMemo(
    () => new Set(progress.bookmarkedIds || []),
    [progress.bookmarkedIds]
  );

  const subjectBookmarkedCount = useMemo(
    () => subjectQuestions.filter((q) => bookmarkedSet.has(q.id)).length,
    [subjectQuestions, bookmarkedSet]
  );

  const preTypeQuestions = useMemo(() => {
    const qLower = searchTerm.trim().toLowerCase();
    return subjectQuestions.filter((q) => {
      if (selectedDocumentId !== 'all' && q.documentId !== selectedDocumentId) return false;
      if (selectedTopicId !== 'all' && q.topicId !== selectedTopicId) return false;
      if (bookmarkedOnly && !bookmarkedSet.has(q.id)) return false;
      if (qLower && !q.prompt.toLowerCase().includes(qLower)) {
        return false;
      }
      return true;
    });
  }, [subjectQuestions, selectedDocumentId, selectedTopicId, bookmarkedOnly, bookmarkedSet, searchTerm]);

  const preRangeQuestions = useMemo(() => {
    if (selectedType === 'all') return preTypeQuestions;
    return preTypeQuestions.filter((q) => q.type === selectedType);
  }, [preTypeQuestions, selectedType]);

  // Reset khoảng câu khi đổi bộ lọc khiến tổng câu nhỏ hơn khoảng cũ
  useEffect(() => {
    const startVal = Number.parseInt(rangeStartInput.trim(), 10);
    if (Number.isFinite(startVal) && startVal > preRangeQuestions.length && preRangeQuestions.length > 0) {
      setRangeStartInput('');
      setRangeEndInput('');
    }
  }, [preRangeQuestions.length, rangeStartInput]);

  useEffect(() => {
    setVisibleCount(30);
  }, [selectedDocumentId, selectedTopicId, selectedType, bookmarkedOnly, rangeStartInput, rangeEndInput, searchTerm]);

  const parsedRangeStart = useMemo(() => {
    const n = Number.parseInt(rangeStartInput.trim(), 10);
    return Number.isFinite(n) && n >= 1 ? n : undefined;
  }, [rangeStartInput]);

  const parsedRangeEnd = useMemo(() => {
    const n = Number.parseInt(rangeEndInput.trim(), 10);
    return Number.isFinite(n) && n >= 1 ? n : undefined;
  }, [rangeEndInput]);

  const rangeBoundsError = useMemo(() => {
    if (preRangeQuestions.length === 0) return null;
    if (parsedRangeStart !== undefined && parsedRangeStart > preRangeQuestions.length) {
      return `Số bắt đầu (${parsedRangeStart}) lớn hơn tổng số câu hiện có (${preRangeQuestions.length}).`;
    }
    if (parsedRangeStart !== undefined && parsedRangeEnd !== undefined && parsedRangeEnd < parsedRangeStart) {
      return `Số bắt đầu (${parsedRangeStart}) phải nhỏ hơn hoặc bằng số kết thúc (${parsedRangeEnd}).`;
    }
    return null;
  }, [parsedRangeStart, parsedRangeEnd, preRangeQuestions.length]);

  const filteredEntries = useMemo(() => {
    const withPositions = preRangeQuestions.map((q, idx) => ({
      question: q,
      continuousPosition: idx + 1,
    }));
    if (parsedRangeStart === undefined && parsedRangeEnd === undefined) {
      return withPositions;
    }
    const start = parsedRangeStart ?? 1;
    const end = parsedRangeEnd ?? preRangeQuestions.length;
    if (end < start) return [];
    return withPositions.slice(Math.max(0, start - 1), end);
  }, [preRangeQuestions, parsedRangeStart, parsedRangeEnd]);

  const filteredQuestions = useMemo(
    () => filteredEntries.map((e) => e.question),
    [filteredEntries]
  );

  const quickPresets = useMemo(
    () => buildQuickRangePresets(preRangeQuestions, 50),
    [preRangeQuestions]
  );

  const firstUnansweredPos = useMemo(
    () => getFirstUnansweredPosition(preRangeQuestions, progress.statsByQuestion),
    [preRangeQuestions, progress.statsByQuestion]
  );

  const countsByType = useMemo(() => {
    return {
      mc: preTypeQuestions.filter((q) => q.type === 'multiple_choice').length,
      tf: preTypeQuestions.filter((q) => q.type === 'true_false').length,
      sa: preTypeQuestions.filter((q) => q.type === 'short_answer').length,
    };
  }, [preTypeQuestions]);

  const hasValidRange = parsedRangeStart !== undefined || parsedRangeEnd !== undefined;
  const activeStartEntry = filteredEntries[0] || null;
  const activeEndEntry = filteredEntries[filteredEntries.length - 1] || null;
  const startDetail = activeStartEntry
    ? describeQuestionPosition(activeStartEntry.question, activeStartEntry.continuousPosition)
    : '';
  const endDetail = activeEndEntry
    ? describeQuestionPosition(activeEndEntry.question, activeEndEntry.continuousPosition)
    : '';

  const applyRange = (start?: number, end?: number) => {
    setRangeStartInput(start !== undefined ? String(start) : '');
    setRangeEndInput(end !== undefined ? String(end) : '');
  };

  const launch = (
    mode: PracticeMode,
    examMinutes?: number,
    overrideBookmarkedOnly?: boolean,
    startQuestionId?: string
  ) => {
    onLaunchPractice({
      subjectId: subject.id,
      mode,
      topicId: selectedTopicId !== 'all' ? selectedTopicId : undefined,
      documentId: selectedDocumentId !== 'all' ? selectedDocumentId : undefined,
      questionType: selectedType !== 'all' ? selectedType : undefined,
      bookmarkedOnly: overrideBookmarkedOnly ?? bookmarkedOnly,
      rangeStart: startQuestionId ? undefined : parsedRangeStart,
      rangeEnd: startQuestionId ? undefined : parsedRangeEnd,
      startQuestionId,
      shuffleQuestions: startQuestionId ? false : shuffleQuestions,
      shuffleOptions,
      examMinutes,
    });
  };

  return (
    <div className="space-y-7 md:space-y-9">
      {/* Back + Editorial Subject Header */}
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] px-3 -ml-3 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-white/10 inline-flex items-center gap-2 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Tất cả môn học</span>
        </button>

        <section className="p-6 sm:p-8 rounded-[30px] liquid-glass border border-white/85 dark:border-white/10 space-y-6">
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-6">
            <div className="space-y-2">
              <p className="font-mono text-xs font-semibold text-blue-600 dark:text-cyan-400 tracking-wide">
                {subject.code}
                {subject.teacher ? ` · ${subject.teacher}` : ''}
              </p>
              <h1 className="display-font text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                {subject.name}
              </h1>
              {subject.description && (
                <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
                  {subject.description}
                </p>
              )}
            </div>

            {/* Unboxed Hairline Metrics */}
            <div className="flex items-center gap-7 sm:gap-9 shrink-0 pt-3 md:pt-0 border-t md:border-t-0 border-slate-200/70 dark:border-white/10">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Tổng câu</p>
                <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {stats.totalPublished}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Chính xác</p>
                <p className="font-mono text-2xl font-bold text-teal-600 dark:text-emerald-400 tabular-nums mt-0.5">
                  {stats.accuracyRate}%
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Cần ôn lại</p>
                <p className="font-mono text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
                  {stats.wrongPendingCount}
                </p>
              </div>
            </div>
          </div>

          {stats.weakTopicIds.length > 0 && (
            <div className="pt-4 border-t border-slate-200/70 dark:border-white/10 flex items-start gap-2.5 text-sm text-amber-800 dark:text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <div>
                <span className="font-semibold">Chủ đề cần lưu ý: </span>
                {stats.weakTopicIds
                  .map((tid) => subjectTopics.find((t) => t.id === tid)?.title)
                  .filter(Boolean)
                  .join(', ')}
              </div>
            </div>
          )}
        </section>

        {/* Banner tiếp tục bài làm dở */}
        {savedSession && savedSession.questionIds.length > 0 && savedSession.answeredLogs.length < savedSession.questionIds.length && (() => {
          const doneCount = savedSession.answeredLogs.length;
          const totalInSession = savedSession.questionIds.length;
          const pct = Math.round((doneCount / Math.max(1, totalInSession)) * 100);
          const currentDisplayNum =
            savedSession.displayNumbers?.[savedSession.currentIndex] ?? savedSession.currentIndex + 1;
          const poolLabel = savedSession.poolTotal ?? totalInSession;
          const hasRange = savedSession.rangeStart !== undefined || savedSession.rangeEnd !== undefined;

          return (
            <section
              aria-label="Bài làm đang dở"
              className="resume-halo p-5 sm:p-6 rounded-[26px] border border-blue-500/40 dark:border-cyan-400/40 bg-gradient-to-r from-blue-600/10 via-sky-500/8 to-teal-500/10 dark:from-blue-500/20 dark:via-cyan-500/12 dark:to-teal-500/15 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-xs font-bold text-blue-700 dark:text-cyan-300 tracking-wide">
                    Bạn có bài đang làm dở — đã tự động lưu
                  </p>
                  <h2 className="display-font text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                    Đang dừng ở câu {currentDisplayNum}/{poolLabel}
                    {hasRange ? ` (phiên ${savedSession.currentIndex + 1}/${totalInSession})` : ''}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 tabular-nums">
                    Đã trả lời {doneCount}/{totalInSession} câu ({pct}%) · Thời gian: {formatShortElapsed(savedSession.elapsedSec)}
                    {hasRange && ` · Khoảng chọn: ${savedSession.rangeStart ?? 1}–${savedSession.rangeEnd ?? poolLabel}`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onResumeSession?.(savedSession)}
                    className="min-h-[44px] px-5 py-2.5 rounded-2xl liquid-btn-primary text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap"
                  >
                    <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                    <span>Tiếp tục làm tiếp</span>
                  </button>
                  {onDiscardSavedSession && (
                    <button
                      type="button"
                      onClick={() => onDiscardSavedSession(subject.id)}
                      aria-label={`Bỏ bài làm dở môn ${subject.name}`}
                      className="min-h-[44px] px-3.5 py-2 rounded-2xl border border-slate-300/80 dark:border-white/15 bg-white/75 dark:bg-white/[0.06] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 dark:hover:bg-rose-950/40 dark:hover:text-rose-300 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Bỏ bài dở</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="h-2 rounded-full bg-white/80 dark:bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-blue-600 via-sky-500 to-teal-500 dark:from-blue-400 dark:to-cyan-300 progress-shimmer transition-all duration-300"
                  style={{ width: `${Math.max(4, pct)}%` }}
                />
              </div>
            </section>
          );
        })()}
      </div>

      {/* Practice Modes & Filter Controls */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h2 className="display-font text-xl font-bold text-slate-900 dark:text-white">
            Bắt đầu luyện tập
          </h2>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="min-h-[40px] px-3.5 py-1.5 rounded-xl liquid-glass border border-white/85 dark:border-white/10 flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={shuffleQuestions}
                onChange={(e) => setShuffleQuestions(e.target.checked)}
                className="w-4 h-4 rounded accent-blue-600"
              />
              <Shuffle className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              <span>Đảo thứ tự câu hỏi</span>
            </label>

            <label className="min-h-[40px] px-3.5 py-1.5 rounded-xl liquid-glass border border-white/85 dark:border-white/10 flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={shuffleOptions}
                onChange={(e) => setShuffleOptions(e.target.checked)}
                className="w-4 h-4 rounded accent-blue-600"
              />
              <span>Đảo thứ tự phương án trả lời</span>
            </label>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="p-4 sm:p-5 rounded-2xl liquid-glass border border-white/85 dark:border-white/10 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label htmlFor="doc-filter" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Lọc theo đề cương / tài liệu
              </label>
              <select
                id="doc-filter"
                value={selectedDocumentId}
                onChange={(e) => setSelectedDocumentId(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/85 dark:bg-slate-900/90 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="all">Tất cả đề cương ({subjectQuestions.length} câu)</option>
                {subjectDocs.map((d) => {
                  const count = subjectQuestions.filter((q) => q.documentId === d.id).length;
                  return (
                    <option key={d.id} value={d.id}>
                      {d.title} ({count} câu)
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label htmlFor="topic-filter" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Lọc theo chương / chủ đề
              </label>
              <select
                id="topic-filter"
                value={selectedTopicId}
                onChange={(e) => setSelectedTopicId(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/85 dark:bg-slate-900/90 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="all">Tất cả chuyên đề ({subjectQuestions.length} câu)</option>
                {subjectTopics.map((t) => {
                  const count = subjectQuestions.filter((q) => q.topicId === t.id).length;
                  return (
                    <option key={t.id} value={t.id}>
                      {t.title} ({count} câu)
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          {/* Dedicated Easy-to-Use Range Picker ("Từ câu → Đến câu") */}
          <div className="p-3.5 sm:p-4 rounded-xl bg-slate-100/70 dark:bg-white/[0.04] border border-slate-200/75 dark:border-white/10 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                  Chọn khoảng câu muốn làm (từ câu 1 đến {Math.max(1, preRangeQuestions.length)})
                </p>
                <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Số thứ tự chạy liên tục toàn bộ danh sách (không bị nhảy về 1 khi qua phần mới).
                </p>
              </div>
              {hasValidRange && (
                <button
                  type="button"
                  onClick={() => applyRange(undefined, undefined)}
                  className="self-start sm:self-center text-xs font-semibold text-blue-600 dark:text-cyan-400 hover:underline whitespace-nowrap"
                >
                  Đặt lại tất cả
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2 flex-1 min-w-[230px] max-w-md">
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={preRangeQuestions.length || undefined}
                  value={rangeStartInput}
                  onChange={(e) => setRangeStartInput(e.target.value)}
                  placeholder="Từ câu (VD: 1)"
                  aria-label="Từ câu số"
                  className="w-full h-11 px-3 rounded-xl border border-slate-200/90 dark:border-white/15 bg-white dark:bg-slate-900 text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 tabular-nums"
                />
                <span className="text-xs font-semibold text-slate-400 shrink-0">→</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={preRangeQuestions.length || undefined}
                  value={rangeEndInput}
                  onChange={(e) => setRangeEndInput(e.target.value)}
                  placeholder="Đến hết"
                  aria-label="Đến câu số"
                  className="w-full h-11 px-3 rounded-xl border border-slate-200/90 dark:border-white/15 bg-white dark:bg-slate-900 text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 tabular-nums"
                />
              </div>

              <button
                type="button"
                disabled={preRangeQuestions.length === 0}
                onClick={() => applyRange(parsedRangeStart ?? 1, preRangeQuestions.length)}
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-200/90 dark:border-white/15 bg-white dark:bg-slate-900 hover:border-blue-400 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap transition-colors"
              >
                Đến hết ({preRangeQuestions.length})
              </button>

              {firstUnansweredPos !== null && firstUnansweredPos > 1 && (
                <button
                  type="button"
                  onClick={() => applyRange(firstUnansweredPos, preRangeQuestions.length)}
                  className="min-h-[44px] px-3.5 rounded-xl bg-teal-600/12 border border-teal-500/35 text-xs font-semibold text-teal-800 dark:text-emerald-300 hover:bg-teal-600/20 whitespace-nowrap transition-colors"
                >
                  Từ câu chưa làm (#{firstUnansweredPos} → hết)
                </button>
              )}
            </div>

            {quickPresets.length > 0 && (
              <div className="space-y-2 pt-0.5">
                {quickPresets.some((p) => p.kind === 'section') && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">
                      Chọn theo phần:
                    </span>
                    {quickPresets
                      .filter((p) => p.kind === 'section')
                      .map((preset) => {
                        const active =
                          parsedRangeStart === preset.start && parsedRangeEnd === preset.end;
                        return (
                          <button
                            key={`sec-${preset.start}-${preset.end}`}
                            type="button"
                            onClick={() => applyRange(preset.start, preset.end)}
                            className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-xs font-semibold transition-all hover:-translate-y-0.5 active:scale-95 whitespace-nowrap ${
                              active
                                ? 'border-blue-600 bg-blue-600 text-white shadow-sm shadow-blue-600/25'
                                : 'border-slate-200/90 dark:border-white/15 bg-white/90 dark:bg-slate-900/80 text-slate-700 dark:text-slate-200 hover:border-blue-400'
                            }`}
                          >
                            {preset.label} ({preset.start}–{preset.end})
                          </button>
                        );
                      })}
                  </div>
                )}

                {quickPresets.some((p) => p.kind === 'chunk') && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">
                      Chọn nhanh:
                    </span>
                    {quickPresets
                      .filter((p) => p.kind === 'chunk')
                      .map((preset) => {
                        const active =
                          parsedRangeStart === preset.start && parsedRangeEnd === preset.end;
                        return (
                          <button
                            key={`chk-${preset.start}-${preset.end}`}
                            type="button"
                            onClick={() => applyRange(preset.start, preset.end)}
                            className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-semibold tabular-nums transition-all hover:-translate-y-0.5 active:scale-95 whitespace-nowrap ${
                              active
                                ? 'border-blue-600 bg-blue-600 text-white shadow-sm shadow-blue-600/25'
                                : 'border-slate-200/90 dark:border-white/15 bg-white/90 dark:bg-slate-900/80 text-slate-700 dark:text-slate-200 hover:border-blue-400'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                  </div>
                )}
              </div>
            )}

            {rangeBoundsError ? (
              <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                {rangeBoundsError}
              </p>
            ) : activeStartEntry && activeEndEntry && hasValidRange ? (
              <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                Sẽ làm{' '}
                <strong className="font-mono text-blue-700 dark:text-cyan-300 tabular-nums">
                  {filteredEntries.length} câu
                </strong>
                : bắt đầu ở{' '}
                <strong className="tabular-nums">câu {activeStartEntry.continuousPosition}</strong>
                {startDetail ? ` (${startDetail})` : ''} → kết thúc ở{' '}
                <strong className="tabular-nums">câu {activeEndEntry.continuousPosition}</strong>
                {endDetail ? ` (${endDetail})` : ''}.
              </p>
            ) : null}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-200/65 dark:bg-white/[0.06] rounded-xl overflow-x-auto">
                {[
                  { id: 'all', label: `Tất cả (${preTypeQuestions.length})` },
                  { id: 'multiple_choice', label: `ABCD (${countsByType.mc})` },
                  { id: 'true_false', label: `Đúng/Sai (${countsByType.tf})` },
                  { id: 'short_answer', label: `Trả lời ngắn (${countsByType.sa})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSelectedType(tab.id as 'all' | QuestionType)}
                    className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                      selectedType === tab.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setBookmarkedOnly((v) => !v)}
                aria-pressed={bookmarkedOnly}
                className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  bookmarkedOnly
                    ? 'border-amber-500/45 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'border-slate-200/80 dark:border-white/15 bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200'
                }`}
              >
                <Bookmark className={`w-3.5 h-3.5 ${bookmarkedOnly ? 'fill-current' : ''}`} aria-hidden="true" />
                <span>Đã đánh dấu ({subjectBookmarkedCount})</span>
              </button>

              {subjectBookmarkedCount > 0 && (
                <button
                  type="button"
                  onClick={() => launch('topic_focus', undefined, true)}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Ôn {subjectBookmarkedCount} câu đánh dấu</span>
                </button>
              )}
            </div>

            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Hiển thị{' '}
              <span className="font-mono font-bold text-blue-600 dark:text-cyan-400 tabular-nums">
                {filteredQuestions.length}
              </span>{' '}
              câu theo thứ tự đề cương gốc
              {(shuffleQuestions || shuffleOptions) && ' · Đang bật đảo thứ tự'}
            </p>
          </div>
        </div>

        {/* Mode Grid: Làm bài theo bộ lọc là chế độ chính mặc định */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
          <button
            type="button"
            disabled={filteredQuestions.length === 0}
            onClick={() => launch(selectedTopicId !== 'all' ? 'topic_focus' : 'full_outline')}
            className="text-left p-5 rounded-[24px] liquid-btn-primary disabled:opacity-45 disabled:cursor-not-allowed text-white space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <Layers className="w-5 h-5" aria-hidden="true" />
              <span className="font-mono text-xs font-semibold opacity-95 tabular-nums">
                Mặc định · {filteredQuestions.length} câu
              </span>
            </div>
            <h3 className="display-font text-lg font-bold">Làm bài theo bộ lọc</h3>
            <p className="text-xs text-blue-50/90 leading-relaxed">
              Ôn lần lượt đúng chuyên đề, đề cương và khoảng câu bạn đã chọn.
            </p>
          </button>

          <button
            type="button"
            disabled={subjectQuestions.length === 0}
            onClick={() => launch('smart_review')}
            className="text-left p-5 rounded-[24px] liquid-glass interactive-card border border-white/85 dark:border-white/10 hover:border-blue-400 dark:hover:border-cyan-400 disabled:opacity-45 disabled:cursor-not-allowed space-y-2.5"
          >
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
              <Sparkles className="w-5 h-5 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
              <span className="text-xs font-medium">Phụ</span>
            </div>
            <h3 className="display-font text-lg font-bold text-slate-900 dark:text-white">
              Ôn tập thông minh
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Tự động ưu tiên câu hay nhầm và câu chưa làm lên trước.
            </p>
          </button>

          <button
            type="button"
            disabled={subjectQuestions.length === 0}
            onClick={() => launch('exam_sim', 15)}
            className="text-left p-5 rounded-[24px] liquid-glass interactive-card border border-white/85 dark:border-white/10 hover:border-teal-400 dark:hover:border-emerald-400 disabled:opacity-45 disabled:cursor-not-allowed space-y-2.5"
          >
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
              <Clock className="w-5 h-5 text-teal-600 dark:text-emerald-400" aria-hidden="true" />
              <span className="font-mono text-xs font-semibold tabular-nums">15 phút</span>
            </div>
            <h3 className="display-font text-lg font-bold text-slate-900 dark:text-white">
              Kiểm tra mô phỏng
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Bấm giờ 15 phút và tổng kết điểm ngay khi nộp bài.
            </p>
          </button>

          <button
            type="button"
            disabled={stats.wrongPendingCount === 0}
            onClick={() => launch('wrong_only')}
            className="text-left p-5 rounded-[24px] liquid-glass interactive-card border border-white/85 dark:border-white/10 hover:border-amber-400 dark:hover:border-amber-400 disabled:opacity-45 disabled:cursor-not-allowed space-y-2.5"
          >
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
              <RotateCcw className="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span className="font-mono text-xs font-semibold tabular-nums">
                {stats.wrongPendingCount} câu
              </span>
            </div>
            <h3 className="display-font text-lg font-bold text-slate-900 dark:text-white">
              Làm lại câu sai
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Sửa dứt điểm những câu trả lời chưa đúng trước đó.
            </p>
          </button>
        </div>
      </section>

      {/* Documents */}
      <section className="space-y-3">
        <h2 className="display-font text-lg font-bold text-slate-900 dark:text-white">
          Tài liệu đề cương ({subjectDocs.length})
        </h2>

        {subjectDocs.length === 0 ? (
          <p className="py-4 text-sm text-slate-500 dark:text-slate-400 border-t border-slate-200/70 dark:border-white/10">
            Chưa có tệp đề cương nào được xuất bản cho môn này.
          </p>
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-white/10 rounded-[24px] liquid-glass border border-white/85 dark:border-white/10 overflow-hidden">
            {subjectDocs.map((doc) => (
              <div
                key={doc.id}
                className="p-4 sm:px-6 flex items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-cyan-950/60 flex items-center justify-center shrink-0">
                    <FileText className="w-5 h-5 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {doc.editionLabel} · {doc.fileName}
                    </p>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {doc.title}
                    </h3>
                    {doc.extractionSummary && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                        {doc.extractionSummary}
                      </p>
                    )}
                  </div>
                </div>

                {doc.fileUrl && (
                  <a
                    href={doc.fileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/60 dark:bg-white/[0.04] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/10 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span>Mở tệp</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Question Bank Preview */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h2 className="display-font text-lg font-bold text-slate-900 dark:text-white">
            Danh sách câu hỏi ({filteredQuestions.length})
          </h2>
          <div className="relative w-full sm:w-72">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <label htmlFor="subject-question-search" className="sr-only">
              Tìm câu hỏi trong môn {subject.name}
            </label>
            <input
              id="subject-question-search"
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Tìm câu hỏi trong môn này..."
              className="w-full h-10 pl-10 pr-3 rounded-xl liquid-glass border border-white/85 dark:border-white/10 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {filteredQuestions.length === 0 ? (
          <div className="p-8 rounded-2xl liquid-glass border border-white/85 dark:border-white/10 text-center space-y-2">
            <BookOpen className="w-8 h-8 text-slate-400 mx-auto" aria-hidden="true" />
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Chưa có câu hỏi nào khớp với bộ lọc hiện tại.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-white/10 rounded-[26px] liquid-glass border border-white/85 dark:border-white/10 overflow-hidden">
            {filteredEntries.slice(0, visibleCount).map(({ question: q, continuousPosition }) => {
              const typeLabel =
                q.type === 'multiple_choice'
                  ? 'Trắc nghiệm ABCD'
                  : q.type === 'true_false'
                  ? 'Đúng – Sai'
                  : 'Trả lời ngắn';
              const stat = progress.statsByQuestion[q.id];
              const posDetail = describeQuestionPosition(q, continuousPosition);
              const { body: cleanPromptBody } = stripLeadingQuestionPrefix(q.prompt);
              return (
                <div
                  key={q.id}
                  className="p-4 sm:px-6 flex items-start justify-between gap-4 hover:bg-white/40 dark:hover:bg-white/[0.03] transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className="font-bold text-blue-700 dark:text-cyan-300">
                        Câu {continuousPosition}
                      </span>
                      {posDetail ? ` (${posDetail})` : ''} · {typeLabel} · {q.sourcePage || 'Đề cương'}
                      {stat && (
                        <>
                          {' · '}
                          <span
                            className={
                              stat.lastResult === 'correct'
                                ? 'text-teal-600 dark:text-emerald-400 font-semibold'
                                : 'text-amber-600 dark:text-amber-400 font-semibold'
                            }
                          >
                            {stat.lastResult === 'correct' ? 'Đã làm đúng' : 'Cần ôn lại'}
                          </span>
                        </>
                      )}
                    </p>
                    <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                      {cleanPromptBody}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onToggleBookmark(q.id)}
                      aria-pressed={bookmarkedSet.has(q.id)}
                      aria-label={
                        bookmarkedSet.has(q.id)
                          ? `Bỏ đánh dấu câu ${continuousPosition}`
                          : `Đánh dấu câu ${continuousPosition}`
                      }
                      className={`min-h-[42px] min-w-[42px] rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
                        bookmarkedSet.has(q.id)
                          ? 'border-amber-500/45 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          : 'border-slate-200/80 dark:border-white/15 text-slate-500 dark:text-slate-300 hover:bg-amber-50 hover:text-amber-600 dark:hover:bg-white/10'
                      }`}
                    >
                      <Bookmark
                        className={`w-4 h-4 ${bookmarkedSet.has(q.id) ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        launch(
                          selectedTopicId !== 'all' ? 'topic_focus' : 'full_outline',
                          undefined,
                          undefined,
                          q.id
                        )
                      }
                      aria-label={`Bắt đầu làm từ câu ${continuousPosition}`}
                      title={`Làm từ câu ${continuousPosition}`}
                      className="min-h-[42px] min-w-[42px] rounded-xl border border-slate-200/80 dark:border-white/15 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-cyan-950/60 dark:hover:text-cyan-300 shrink-0 transition-colors"
                    >
                      <Play className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
            {filteredEntries.length > visibleCount && (
              <div className="p-4 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + 50)}
                  className="min-h-[42px] px-5 py-2 rounded-xl border border-slate-200/90 dark:border-white/15 bg-white/80 dark:bg-white/[0.06] text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/10 transition-colors"
                >
                  Xem thêm ({filteredEntries.length - visibleCount} câu còn lại)
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
