import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Bookmark,
  BookOpen,
  Clock,
  Compass,
  FileText,
  Headphones,
  Moon,
  Pause,
  Play,
  Search,
  Settings2,
  ShieldCheck,
  SkipForward,
  Sun,
  Trash2,
} from 'lucide-react';
import type {
  MusicTrack,
  PracticeMode,
  Question,
  SavedQuizSession,
  StudentProgressState,
  StudyDocument,
  Subject,
  Topic,
} from '../types/index';
import { computeSubjectProgress } from '../utils/quizLogic';
import {
  formatDigitalClock,
  formatVietnameseDate,
  getDayPeriod,
  getTimeGreeting,
  type DayPeriod,
} from '../utils/clockGreeting';

interface HomeDashboardProps {
  subjects: Subject[];
  topics: Topic[];
  documents: StudyDocument[];
  questions: Question[];
  progress: StudentProgressState;
  savedSession?: SavedQuizSession | null;
  savedSessions?: Record<string, SavedQuizSession>;
  theme: 'light' | 'dark';
  subjectsOnly?: boolean;
  currentTrack: MusicTrack | null;
  isPlayingMusic: boolean;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenMusic: () => void;
  onOpenNotebook: () => void;
  onOpenBookmarks: () => void;
  onOpenStats: () => void;
  onOpenAdmin: () => void;
  onTogglePlayMusic: () => void;
  onNextTrack: () => void;
  onSelectSubject: (subjectId: string) => void;
  onQuickStartPractice: (subjectId: string, mode: PracticeMode) => void;
  onResumeSession?: (session: SavedQuizSession) => void;
  onDiscardSavedSession?: (subjectId: string) => void;
}

const PERIOD_ACCENT: Record<DayPeriod, string> = {
  morning: 'text-sky-700 dark:text-cyan-300',
  noon: 'text-amber-700 dark:text-amber-300',
  afternoon: 'text-blue-700 dark:text-sky-300',
  evening: 'text-indigo-700 dark:text-indigo-300',
};

const SUBJECT_GRADIENT_GLOW: Record<string, string> = {
  blue: 'from-blue-600/12 via-sky-500/4 to-transparent dark:from-blue-500/18 dark:via-cyan-500/5',
  cyan: 'from-cyan-600/12 via-teal-500/4 to-transparent dark:from-cyan-400/18 dark:via-teal-500/5',
  emerald: 'from-emerald-600/12 via-teal-500/4 to-transparent dark:from-emerald-400/18 dark:via-teal-500/5',
  amber: 'from-amber-500/12 via-orange-500/4 to-transparent dark:from-amber-400/18 dark:via-orange-500/5',
  indigo: 'from-indigo-600/12 via-blue-500/4 to-transparent dark:from-indigo-400/18 dark:via-blue-500/5',
  slate: 'from-slate-600/12 via-slate-500/4 to-transparent dark:from-slate-400/15 dark:via-slate-500/5',
  rose: 'from-rose-600/12 via-pink-500/4 to-transparent dark:from-rose-400/18 dark:via-pink-500/5',
};

const SUBJECT_BAR: Record<string, string> = {
  blue: 'bg-gradient-to-r from-blue-600 to-cyan-500 dark:from-blue-400 dark:to-cyan-300',
  cyan: 'bg-gradient-to-r from-cyan-600 to-teal-500 dark:from-cyan-400 dark:to-teal-300',
  emerald: 'bg-gradient-to-r from-emerald-600 to-teal-500 dark:from-emerald-400 dark:to-teal-300',
  amber: 'bg-gradient-to-r from-amber-500 to-orange-500 dark:from-amber-400 dark:to-orange-300',
  indigo: 'bg-gradient-to-r from-indigo-600 to-blue-500 dark:from-indigo-400 dark:to-blue-300',
  slate: 'bg-gradient-to-r from-slate-600 to-slate-500 dark:from-slate-400 dark:to-slate-300',
  rose: 'bg-gradient-to-r from-rose-600 to-pink-500 dark:from-rose-400 dark:to-pink-300',
};

const SUBJECT_CODE_COLOR: Record<string, string> = {
  blue: 'text-blue-600 dark:text-cyan-300',
  cyan: 'text-cyan-700 dark:text-cyan-300',
  emerald: 'text-emerald-700 dark:text-emerald-300',
  amber: 'text-amber-700 dark:text-amber-300',
  indigo: 'text-indigo-700 dark:text-indigo-300',
  slate: 'text-slate-700 dark:text-slate-300',
  rose: 'text-rose-700 dark:text-rose-300',
};

export function HomeDashboard({
  subjects,
  topics,
  documents,
  questions,
  progress,
  savedSession,
  savedSessions,
  theme,
  subjectsOnly = false,
  currentTrack,
  isPlayingMusic,
  onToggleTheme,
  onOpenSettings,
  onOpenMusic,
  onOpenNotebook,
  onOpenBookmarks,
  onOpenStats,
  onOpenAdmin,
  onTogglePlayMusic,
  onNextTrack,
  onSelectSubject,
  onQuickStartPractice,
  onResumeSession,
  onDiscardSavedSession,
}: HomeDashboardProps) {
  const [now, setNow] = useState<Date>(() => new Date());
  const [searchQuery, setSearchQuery] = useState('');
  const [contentTab, setContentTab] = useState<'subjects' | 'documents'>('subjects');
  const contentSectionRef = useRef<HTMLElement | null>(null);

  // Real-time device clock (updates every second with zero simulated offset)
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const clock = useMemo(() => formatDigitalClock(now), [now]);
  const vietnameseDate = useMemo(() => formatVietnameseDate(now), [now]);
  const dayPeriod = useMemo(() => getDayPeriod(now), [now]);
  const greeting = useMemo(() => getTimeGreeting(now), [now]);

  const publishedQuestions = useMemo(
    () => questions.filter((q) => q.published),
    [questions]
  );

  const publishedDocs = useMemo(
    () => documents.filter((d) => d.status === 'published'),
    [documents]
  );

  const overallStats = useMemo(() => {
    let attempted = 0;
    let mastered = 0;
    let wrongPending = 0;

    for (const q of publishedQuestions) {
      const st = progress.statsByQuestion[q.id];
      if (!st) continue;
      attempted += 1;
      if (st.lastResult === 'wrong') wrongPending += 1;
      if (st.correctStreak >= 2 || (st.lastResult === 'correct' && st.wrongCount === 0)) {
        mastered += 1;
      }
    }

    const masteryPct =
      publishedQuestions.length > 0
        ? Math.round((mastered / publishedQuestions.length) * 100)
        : 0;

    return {
      totalQuestions: publishedQuestions.length,
      attempted,
      mastered,
      wrongPending,
      masteryPct,
    };
  }, [publishedQuestions, progress.statsByQuestion]);

  const smartRecommendation = useMemo(() => {
    if (subjects.length === 0 || publishedQuestions.length === 0) return null;

    let bestSubject: Subject | null = null;
    let bestMode: PracticeMode = 'full_outline';
    let reason = '';
    let priorityScore = -1;

    for (const sub of subjects) {
      const stat = computeSubjectProgress(sub.id, questions, progress.statsByQuestion);
      if (stat.totalPublished === 0) continue;

      if (stat.wrongPendingCount > 0) {
        const score = 100 + stat.wrongPendingCount * 10;
        if (score > priorityScore) {
          priorityScore = score;
          bestSubject = sub;
          bestMode = 'wrong_only';
          reason = `Có ${stat.wrongPendingCount} câu trong môn ${sub.name} cần ôn lại để nắm chắc trước giờ kiểm tra.`;
        }
      } else if (stat.attemptedCount < stat.totalPublished) {
        const score = 60 + (stat.totalPublished - stat.attemptedCount);
        if (score > priorityScore) {
          priorityScore = score;
          bestSubject = sub;
          bestMode = 'full_outline';
          reason = `Luyện lần lượt theo đề cương gốc — còn ${stat.totalPublished - stat.attemptedCount} câu chưa làm trong môn ${sub.name}.`;
        }
      } else if (priorityScore < 10) {
        priorityScore = 10;
        bestSubject = sub;
        bestMode = 'exam_sim';
        reason = `Bạn đã luyện hết câu hỏi của ${sub.name}. Hãy thử bấm giờ kiểm tra nhanh ngay.`;
      }
    }

    return bestSubject ? { subject: bestSubject, mode: bestMode, reason } : null;
  }, [subjects, questions, publishedQuestions.length, progress.statsByQuestion]);

  const unfinishedSavedSessions = useMemo(() => {
    const map: Record<string, SavedQuizSession> = {};
    if (savedSessions) {
      for (const [subId, s] of Object.entries(savedSessions)) {
        if (s && s.questionIds.length > 0 && s.answeredLogs.length < s.questionIds.length) {
          map[subId] = s;
        }
      }
    }
    if (
      savedSession &&
      savedSession.questionIds.length > 0 &&
      savedSession.answeredLogs.length < savedSession.questionIds.length &&
      !map[savedSession.subjectId]
    ) {
      map[savedSession.subjectId] = savedSession;
    }
    const list = Object.values(map).sort((a, b) =>
      (b.updatedAt || '').localeCompare(a.updatedAt || '')
    );
    return { map, list };
  }, [savedSessions, savedSession]);

  const hasSingleSavedSession = unfinishedSavedSessions.list.length === 1;
  const hasMultipleSavedSessions = unfinishedSavedSessions.list.length >= 2;
  const singleSavedSession = hasSingleSavedSession ? unfinishedSavedSessions.list[0] : null;

  const formatElapsedShort = (sec: number): string => {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}p ${String(r).padStart(2, '0')}s`;
  };

  const renderSavedSessionContent = (item: SavedQuizSession, compactForGrid = false) => {
    const done = item.answeredLogs.length;
    const total = item.questionIds.length;
    const pct = Math.round((done / Math.max(1, total)) * 100);
    const curNum = item.displayNumbers?.[item.currentIndex] ?? item.currentIndex + 1;
    const poolLabel = item.poolTotal ?? total;
    const isSubRange = item.poolTotal !== undefined && item.poolTotal > total;
    const rangeLabel =
      item.rangeStart || item.rangeEnd
        ? `Khoảng ${item.rangeStart ?? 1}–${item.rangeEnd ?? poolLabel}`
        : null;

    return (
      <div className="relative h-full flex flex-col justify-between gap-4">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-blue-700 dark:text-cyan-300 tracking-wide">
              <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Đang làm dở · Tự động lưu</span>
            </span>
            <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
              {done}/{total} câu ({pct}%) · {formatElapsedShort(item.elapsedSec)}
            </span>
          </div>

          <h2
            className={`display-font font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.18] ${
              compactForGrid
                ? 'text-xl sm:text-2xl xl:text-[26px]'
                : 'text-2xl sm:text-3xl lg:text-[32px]'
            }`}
          >
            Tiếp tục làm {item.subjectName}
          </h2>
          <p className="text-sm sm:text-[15px] text-slate-700 dark:text-slate-200 leading-relaxed max-w-xl">
            Đang dừng ở{' '}
            <strong className="font-bold text-blue-700 dark:text-cyan-300 tabular-nums">
              câu {curNum}/{poolLabel}
            </strong>
            {isSubRange && (
              <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                {' '}
                (phiên {item.currentIndex + 1}/{total})
              </span>
            )}
            {rangeLabel && (
              <span className="text-slate-500 dark:text-slate-400"> · {rangeLabel}</span>
            )}
            . Bấm nút bên dưới để làm tiếp ngay đúng chỗ này.
          </p>
        </div>

        <div className="space-y-3.5">
          <div className="h-2.5 rounded-full bg-blue-100/90 dark:bg-white/10 overflow-hidden">
            <motion.div
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
              className="h-full origin-left rounded-full bg-gradient-to-r from-blue-600 via-sky-500 to-teal-500 progress-shimmer"
              style={{ width: `${Math.max(4, pct)}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onResumeSession?.(item)}
              className={`group rounded-2xl liquid-btn-primary text-white font-bold inline-flex items-center gap-2 whitespace-nowrap ${
                compactForGrid
                  ? 'min-h-[48px] px-5 py-2.5 text-sm sm:text-[15px]'
                  : 'min-h-[50px] px-6 py-2.5 text-sm sm:text-base'
              }`}
            >
              <Play
                className="w-4 h-4 fill-current shrink-0 transition-transform duration-200 group-hover:scale-110"
                aria-hidden="true"
              />
              <span>Tiếp tục làm từ câu {curNum}</span>
              <ArrowRight
                className="w-4 h-4 shrink-0 transition-transform duration-200 group-hover:translate-x-1"
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              onClick={() => onSelectSubject(item.subjectId)}
              className={`rounded-2xl border border-slate-300/85 dark:border-white/15 bg-white/80 dark:bg-white/[0.06] text-slate-800 dark:text-slate-100 hover:bg-white dark:hover:bg-white/10 font-semibold transition-colors whitespace-nowrap ${
                compactForGrid
                  ? 'min-h-[48px] px-3.5 py-2.5 text-xs sm:text-sm'
                  : 'min-h-[50px] px-4 py-2.5 text-sm'
              }`}
            >
              Chọn khoảng khác
            </button>
            {onDiscardSavedSession && (
              <button
                type="button"
                onClick={() => onDiscardSavedSession(item.subjectId)}
                aria-label={`Bỏ bài làm dở môn ${item.subjectName}`}
                className="min-h-[44px] px-2.5 py-2 rounded-xl text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-300 hover:bg-rose-50/70 dark:hover:bg-rose-500/10 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Bỏ bài dở</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;

    const matchedSubjects = subjects
      .filter(
        (sub) =>
          sub.name.toLowerCase().includes(q) ||
          sub.code.toLowerCase().includes(q)
      )
      .slice(0, 4);

    const matchedQuestions = publishedQuestions
      .filter(
        (item) =>
          item.prompt.toLowerCase().includes(q) ||
          item.sourceDocName?.toLowerCase().includes(q)
      )
      .slice(0, 6);

    const matchedDocs = publishedDocs
      .filter(
        (doc) =>
          doc.title.toLowerCase().includes(q) ||
          doc.fileName.toLowerCase().includes(q)
      )
      .slice(0, 4);

    return { matchedSubjects, matchedQuestions, matchedDocs };
  }, [searchQuery, subjects, publishedQuestions, publishedDocs]);

  const jumpToContent = (tab: 'subjects' | 'documents') => {
    setContentTab(tab);
    window.setTimeout(() => {
      contentSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  // SVG Ring Metrics
  const ringRadius = 26;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset =
    ringCircumference - (overallStats.masteryPct / 100) * ringCircumference;

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* =================================================================== */}
      {/* 1. KHU VỰC ĐẦU TRANG: ĐỒNG HỒ THỜI GIAN THỰC + NGÀY + CHÀO + THEME */}
      {/* =================================================================== */}
      {!subjectsOnly ? (
        <motion.header
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
          className="rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 p-5 sm:p-7"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 lg:gap-6">
            {/* Left: Dynamic Time-of-Day Greeting + Student Name */}
            <div className="space-y-1.5 min-w-0">
              <p className={`text-xs sm:text-sm font-semibold tracking-wide ${PERIOD_ACCENT[dayPeriod]}`}>
                {vietnameseDate}
              </p>
              <h1 className="display-font text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-tight break-words">
                {greeting}, {progress.studentName}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Bảng điều khiển ôn tập lớp 10B4 · Trường THPT Hòn Gai
              </p>
            </div>

            {/* Right: Live Real-Time Clock + Prominent Theme Toggle & Personal Settings */}
            <div className="flex flex-wrap items-center justify-between lg:justify-end gap-3 sm:gap-5 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-200/70 dark:border-white/10 shrink-0">
              <div className="text-left lg:text-right">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Giờ thiết bị trực tiếp
                </p>
                <div
                  data-testid="live-clock"
                  aria-live="off"
                  className="display-font font-mono text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white tabular-nums leading-none mt-1"
                >
                  {clock.hours}:{clock.minutes}
                  <span className="text-blue-600 dark:text-cyan-400">:{clock.seconds}</span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onToggleTheme}
                  data-testid="home-theme-toggle"
                  aria-label={theme === 'dark' ? 'Chuyển sang chế độ Sáng' : 'Chuyển sang chế độ Tối'}
                  className="min-h-[44px] px-3.5 py-2 rounded-2xl border border-slate-200/90 dark:border-white/15 bg-white/75 dark:bg-white/[0.06] text-slate-800 dark:text-slate-100 hover:bg-white dark:hover:bg-white/10 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                >
                  {theme === 'dark' ? (
                    <>
                      <Sun className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
                      <span>Chế độ Sáng</span>
                    </>
                  ) : (
                    <>
                      <Moon className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
                      <span>Chế độ Tối</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={onOpenSettings}
                  aria-label="Đổi tên và cài đặt cá nhân"
                  className="min-h-[44px] px-3.5 py-2 rounded-2xl border border-slate-200/90 dark:border-white/15 bg-white/75 dark:bg-white/[0.06] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/10 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Settings2 className="w-4 h-4 text-blue-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">Cài đặt</span>
                </button>
              </div>
            </div>
          </div>
        </motion.header>
      ) : (
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-blue-600 dark:text-cyan-400 tracking-wide">
              Lớp 10B4 · Trường THPT Hòn Gai
            </p>
            <h1 className="display-font text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              Khám phá môn học ({subjects.length})
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Chuyển sang chế độ Sáng' : 'Chuyển sang chế độ Tối'}
              className="min-h-[42px] px-3.5 py-2 rounded-xl liquid-glass border border-white/85 dark:border-white/10 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-2 hover:bg-white dark:hover:bg-slate-900 transition-colors"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4 text-blue-600" aria-hidden="true" />
              )}
              <span>{theme === 'dark' ? 'Sáng' : 'Tối'}</span>
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="min-h-[42px] px-3.5 py-2 rounded-xl liquid-glass border border-white/85 dark:border-white/10 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-2 hover:bg-white dark:hover:bg-slate-900 transition-colors"
            >
              <Settings2 className="w-4 h-4 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
              <span>Cài đặt</span>
            </button>
          </div>
        </header>
      )}

      {/* =================================================================== */}
      {/* 1.5. NHIỀU BÀI ĐANG LÀM DỞ: HIỂN THỊ MỖI MÔN MỘT KHỐI LỚN NỔI BẬT */}
      {/* =================================================================== */}
      {!subjectsOnly && hasMultipleSavedSessions && (
        <section
          aria-label="Các bài đang làm dở"
          className="space-y-3 sm:space-y-4"
        >
          <div className="flex items-center justify-between gap-2 px-1">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white tracking-tight inline-flex items-center gap-2">
              <Clock className="w-4 h-4 text-blue-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
              <span>
                Các bài đang làm dở · Tự động lưu ({unfinishedSavedSessions.list.length} môn)
              </span>
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
            {unfinishedSavedSessions.list.map((item, idx) => {
              const isOddLast =
                unfinishedSavedSessions.list.length % 2 === 1 &&
                idx === unfinishedSavedSessions.list.length - 1;
              return (
                <motion.article
                  key={item.subjectId}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.34, delay: Math.min(idx * 0.05, 0.2), ease: [0.16, 1, 0.3, 1] }}
                  className={`resume-halo rounded-[28px] liquid-glass border border-blue-400/55 dark:border-cyan-400/45 bg-gradient-to-br from-blue-50/92 via-white/86 to-cyan-50/78 dark:from-blue-950/48 dark:via-slate-900/78 dark:to-cyan-950/32 p-5 sm:p-7 flex flex-col justify-between relative overflow-hidden ${
                    isOddLast ? 'lg:col-span-2' : ''
                  }`}
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-20 -right-16 w-72 h-72 rounded-full blur-2xl bg-gradient-to-br from-blue-500/25 via-cyan-400/18 to-transparent"
                  />
                  {renderSavedSessionContent(item, !isOddLast)}
                </motion.article>
              );
            })}
          </div>
        </section>
      )}

      {/* =================================================================== */}
      {/* 2. KHU VỰC CHỨC NĂNG CHÍNH: BENTO COMMAND STAGE (KHÔNG ẢNH NỀN LỚN) */}
      {/* =================================================================== */}
      {!subjectsOnly && (
        <section
          aria-label="Khu vực chức năng chính"
          className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch"
        >
          {/* Left Panel (7 cols): Practice Launchpad + 4 Quick Navigation Controls */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.36, delay: 0.04, ease: [0.16, 1, 0.3, 1] }}
            className={`lg:col-span-7 rounded-[28px] liquid-glass border p-5 sm:p-7 flex flex-col justify-between gap-6 relative overflow-hidden ${
              singleSavedSession
                ? 'resume-halo border-blue-400/55 dark:border-cyan-400/45 bg-gradient-to-br from-blue-50/92 via-white/86 to-cyan-50/78 dark:from-blue-950/48 dark:via-slate-900/78 dark:to-cyan-950/32'
                : 'border-white/85 dark:border-white/10'
            }`}
          >
            {/* Subtle Ambient Mesh Corner (Zero large hero photo) */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute -top-20 -right-16 w-72 h-72 rounded-full blur-2xl ${
                singleSavedSession
                  ? 'bg-gradient-to-br from-blue-500/25 via-cyan-400/18 to-transparent'
                  : 'bg-gradient-to-br from-blue-500/15 via-cyan-400/10 to-transparent'
              }`}
            />

            {singleSavedSession ? (
              renderSavedSessionContent(singleSavedSession)
            ) : (
              <div className="relative space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-teal-700 dark:text-cyan-300 tracking-wide">
                    {smartRecommendation
                      ? 'Bắt đầu ôn tập ngay'
                      : subjects.length > 0
                      ? 'Luyện tập theo đề cương'
                      : 'Trung tâm điều khiển học tập'}
                  </span>
                  {progress.recentSessions?.[0] && (
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      Gần nhất: {progress.recentSessions[0].subjectName} (
                      {progress.recentSessions[0].correctCount}/{progress.recentSessions[0].totalQuestions})
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  <h2 className="display-font text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.16]">
                    {smartRecommendation
                      ? `Tiếp tục cùng môn ${smartRecommendation.subject.name}`
                      : subjects.length > 0
                      ? `Đã sẵn sàng ${subjects.length} môn học cho lớp 10B4`
                      : 'Sẵn sàng đón đề cương đầu tiên của lớp 10B4'}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                    {smartRecommendation
                      ? smartRecommendation.reason
                      : subjects.length > 0
                      ? 'Chọn nhanh một môn học bên dưới hoặc mở danh mục đề cương chính thức để luyện tập.'
                      : 'Quản trị viên có thể tải lên đề cương Word, PDF hoặc ảnh để lớp bắt đầu ôn tập ngay tại đây.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  {smartRecommendation ? (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          onQuickStartPractice(
                            smartRecommendation.subject.id,
                            smartRecommendation.mode
                          )
                        }
                        className="min-h-[46px] px-5 py-2.5 rounded-2xl liquid-btn-primary text-white text-sm font-semibold inline-flex items-center gap-2 transition-all active:scale-[0.98] whitespace-nowrap"
                      >
                        <span>Bắt đầu ôn tập ngay</span>
                        <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectSubject(smartRecommendation.subject.id)}
                        className="min-h-[46px] px-4 py-2.5 rounded-2xl border border-slate-300/80 dark:border-white/15 bg-white/60 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/10 text-sm font-semibold transition-colors whitespace-nowrap"
                      >
                        Mở môn {smartRecommendation.subject.name}
                      </button>
                    </>
                  ) : subjects.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => onSelectSubject(subjects[0].id)}
                      className="min-h-[46px] px-5 py-2.5 rounded-2xl liquid-btn-primary text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap"
                    >
                      <span>Bắt đầu ôn tập · {subjects[0].name}</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={onOpenAdmin}
                        className="min-h-[46px] px-5 py-2.5 rounded-2xl liquid-btn-primary text-white text-sm font-semibold inline-flex items-center gap-2 transition-all active:scale-[0.98] whitespace-nowrap"
                      >
                        <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                        <span>Quản trị viên thêm môn học</span>
                      </button>
                      <button
                        type="button"
                        onClick={onOpenMusic}
                        className="min-h-[46px] px-4 py-2.5 rounded-2xl border border-slate-300/80 dark:border-white/15 bg-white/60 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/10 text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                      >
                        <Headphones className="w-4 h-4 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
                        <span>Nghe nhạc chill</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Hairline Quick Command Dock (No nested cards) */}
            <div className="relative pt-4 border-t border-slate-200/70 dark:border-white/10 grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => jumpToContent('subjects')}
                className="min-h-[54px] px-2.5 py-2.5 rounded-2xl text-left hover:bg-white/75 dark:hover:bg-white/[0.06] transition-colors flex items-start gap-2"
              >
                <Compass className="w-4 h-4 text-blue-600 dark:text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-slate-900 dark:text-white leading-tight">
                    Môn & đề cương
                  </span>
                  <span className="block text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                    {subjects.length} môn · {publishedDocs.length} đề
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenNotebook}
                className="min-h-[54px] px-2.5 py-2.5 rounded-2xl text-left hover:bg-white/75 dark:hover:bg-white/[0.06] transition-colors flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-slate-900 dark:text-white leading-tight">
                    Sổ câu sai
                  </span>
                  <span className="block text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                    {overallStats.wrongPending} cần ôn
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenBookmarks}
                className="min-h-[54px] px-2.5 py-2.5 rounded-2xl text-left hover:bg-white/75 dark:hover:bg-white/[0.06] transition-colors flex items-start gap-2"
              >
                <Bookmark className="w-4 h-4 text-teal-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-slate-900 dark:text-white leading-tight">
                    Câu đã đánh dấu
                  </span>
                  <span className="block text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                    {(progress.bookmarkedIds || []).length} câu lưu
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenStats}
                className="min-h-[54px] px-2.5 py-2.5 rounded-2xl text-left hover:bg-white/75 dark:hover:bg-white/[0.06] transition-colors flex items-start gap-2"
              >
                <BarChart3 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-slate-900 dark:text-white leading-tight">
                    Thống kê học tập
                  </span>
                  <span className="block text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                    {overallStats.attempted} đã làm
                  </span>
                </span>
              </button>
            </div>
          </motion.div>

          {/* Right Panel (5 cols): Learning Progress + Inline Music Studio */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.36, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-5 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 p-5 sm:p-6 flex flex-col justify-between gap-5"
          >
            {/* Top Half: Tiến độ học tập */}
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="display-font text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                  Tiến độ học tập
                </h2>
                <button
                  type="button"
                  onClick={onOpenStats}
                  className="font-mono text-xs font-semibold text-blue-600 dark:text-cyan-400 hover:underline inline-flex items-center gap-1 tabular-nums"
                >
                  <span>{overallStats.attempted}/{overallStats.totalQuestions} đã làm</span>
                  <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>

              <div className="flex items-center gap-4 sm:gap-5">
                {/* Circular Mastery Ring */}
                <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
                  <svg className="w-16 h-16 -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
                    <circle
                      cx="32"
                      cy="32"
                      r={ringRadius}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="5"
                      className="text-slate-200/80 dark:text-white/10"
                    />
                    <motion.circle
                      cx="32"
                      cy="32"
                      r={ringRadius}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="5"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      initial={{ strokeDashoffset: ringCircumference }}
                      animate={{ strokeDashoffset: ringOffset }}
                      transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
                      className="text-blue-600 dark:text-cyan-400"
                    />
                  </svg>
                  <span className="absolute font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums">
                    {overallStats.masteryPct}%
                  </span>
                </div>

                {/* 3 Crisp Tabular Metrics */}
                <div className="flex-1 grid grid-cols-3 gap-2">
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Câu hỏi</p>
                    <p className="font-mono text-lg sm:text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                      {overallStats.totalQuestions}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Đã vững</p>
                    <p className="font-mono text-lg sm:text-xl font-bold text-teal-600 dark:text-emerald-400 tabular-nums">
                      {overallStats.mastered}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Cần ôn</p>
                    <p className="font-mono text-lg sm:text-xl font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                      {overallStats.wrongPending}
                    </p>
                  </div>
                </div>
              </div>

              {/* Per-subject Live Progress Strip (fills desktop/tablet panel with real utility) */}
              {subjects.length > 0 && (
                <div className="pt-3 border-t border-slate-200/60 dark:border-white/10 space-y-2.5">
                  {subjects.slice(0, 4).map((sub) => {
                    const st = computeSubjectProgress(sub.id, questions, progress.statsByQuestion);
                    const pct =
                      st.totalPublished > 0
                        ? Math.round((st.attemptedCount / st.totalPublished) * 100)
                        : 0;
                    const savedSub = unfinishedSavedSessions.map[sub.id] || null;
                    const curSubNum = savedSub
                      ? savedSub.displayNumbers?.[savedSub.currentIndex] ?? savedSub.currentIndex + 1
                      : 0;
                    const poolSubTotal = savedSub
                      ? savedSub.poolTotal ?? savedSub.questionIds.length
                      : st.totalPublished;
                    return (
                      <button
                        key={`mini-${sub.id}`}
                        type="button"
                        onClick={() =>
                          savedSub ? onResumeSession?.(savedSub) : onSelectSubject(sub.id)
                        }
                        className="group w-full text-left space-y-1.5 rounded-xl px-2 py-1.5 -mx-2 hover:bg-white/70 dark:hover:bg-white/[0.06] transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-800 dark:text-slate-100 truncate group-hover:text-blue-700 dark:group-hover:text-cyan-300 transition-colors">
                            {sub.name}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                            {savedSub
                              ? `dở câu ${curSubNum}/${poolSubTotal}`
                              : `${st.attemptedCount}/${st.totalPublished}`}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-200/75 dark:bg-white/10 overflow-hidden">
                          <motion.div
                            initial={{ scaleX: 0 }}
                            animate={{ scaleX: 1 }}
                            transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
                            className={`h-full origin-left rounded-full ${
                              SUBJECT_BAR[sub.accentColor] || SUBJECT_BAR.blue
                            } ${savedSub ? 'progress-shimmer' : ''}`}
                            style={{ width: `${Math.max(pct, savedSub ? 4 : 0)}%` }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Bottom Half: Inline Trình phát nhạc (Hairline divided, no nested card) */}
            <div className="pt-4 border-t border-slate-200/70 dark:border-white/10 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Headphones className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
                  <span>Trình phát nhạc</span>
                  {isPlayingMusic && (
                    <span className="inline-flex items-end gap-[2px] h-3 ml-1" aria-hidden="true">
                      <span className="w-[2.5px] h-full rounded-full bg-blue-600 dark:bg-cyan-400 eq-bar" />
                      <span className="w-[2.5px] h-full rounded-full bg-teal-500 dark:bg-emerald-400 eq-bar eq-bar-delay-1" />
                      <span className="w-[2.5px] h-full rounded-full bg-sky-500 dark:bg-cyan-300 eq-bar eq-bar-delay-2" />
                    </span>
                  )}
                </p>
                <button
                  type="button"
                  onClick={onOpenMusic}
                  className="text-xs font-semibold text-blue-600 dark:text-cyan-400 hover:underline inline-flex items-center gap-1"
                >
                  <span>Mở Studio</span>
                  <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {currentTrack?.coverUrl ? (
                    <img
                      src={currentTrack.coverUrl}
                      alt={currentTrack.title}
                      className={`w-11 h-11 rounded-xl object-cover shrink-0 border border-white/70 dark:border-white/10 transition-transform duration-300 ${
                        isPlayingMusic ? 'scale-[1.04] shadow-md shadow-blue-500/20' : ''
                      }`}
                    />
                  ) : (
                    <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-blue-600/20 to-teal-500/20 flex items-center justify-center shrink-0">
                      <Headphones className="w-5 h-5 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {currentTrack?.title || 'Chưa có bài nhạc'}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {isPlayingMusic
                        ? 'Đang phát · ' + (currentTrack?.artist || '10B4 Chill Studio')
                        : currentTrack?.artist || 'Bấm phát để nghe nhạc học bài'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={onTogglePlayMusic}
                    disabled={!currentTrack}
                    aria-label={isPlayingMusic ? 'Tạm dừng nhạc' : 'Phát nhạc học tập'}
                    className="min-h-[42px] min-w-[42px] rounded-xl liquid-btn-primary text-white flex items-center justify-center disabled:opacity-45"
                  >
                    {isPlayingMusic ? (
                      <Pause className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Play className="w-4 h-4 ml-0.5" aria-hidden="true" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onNextTrack}
                    disabled={!currentTrack}
                    aria-label="Chuyển bài tiếp theo"
                    className="min-h-[42px] min-w-[42px] rounded-xl border border-slate-200/90 dark:border-white/15 bg-white/70 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/10 hover:scale-105 active:scale-95 flex items-center justify-center disabled:opacity-45 transition-all"
                  >
                    <SkipForward className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        </section>
      )}

      {/* =================================================================== */}
      {/* TÌM KIẾM NHANH (LUÔN SẴN SÀNG CHO MÔN HỌC, CÂU HỎI & ĐỀ CƯƠNG)    */}
      {/* =================================================================== */}
      <section aria-label="Tìm kiếm câu hỏi, môn học và tài liệu" className="space-y-3">
        <div className="relative">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="global-search" className="sr-only">
            Tìm kiếm môn học, câu hỏi hoặc tài liệu đề cương
          </label>
          <input
            id="global-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm kiếm nhanh môn học, câu hỏi hoặc tên đề cương..."
            className="w-full h-12 pl-11 pr-4 rounded-2xl liquid-glass border border-white/85 dark:border-white/10 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
          />
        </div>

        {searchResults && (
          <div className="p-4 sm:p-5 rounded-2xl liquid-glass border border-white/85 dark:border-white/10 space-y-3">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>
                Tìm thấy {searchResults.matchedSubjects.length} môn ·{' '}
                {searchResults.matchedQuestions.length} câu hỏi ·{' '}
                {searchResults.matchedDocs.length} tài liệu
              </span>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-blue-600 dark:text-cyan-400 font-semibold hover:underline"
              >
                Đóng
              </button>
            </div>

            {searchResults.matchedSubjects.length === 0 &&
            searchResults.matchedQuestions.length === 0 &&
            searchResults.matchedDocs.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Không tìm thấy kết quả phù hợp trong dữ liệu đã đăng tải.
              </p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-white/10">
                {searchResults.matchedSubjects.map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => onSelectSubject(sub.id)}
                    className="w-full text-left py-3 px-1 hover:bg-white/40 dark:hover:bg-white/[0.03] transition-colors flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-mono text-blue-600 dark:text-cyan-400">
                        Môn học · {sub.code}
                      </p>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {sub.name}
                      </p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                  </button>
                ))}
                {searchResults.matchedQuestions.map((q) => {
                  const sub = subjects.find((s) => s.id === q.subjectId);
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => onSelectSubject(q.subjectId)}
                      className="w-full text-left py-3 px-1 hover:bg-white/40 dark:hover:bg-white/[0.03] transition-colors flex items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {sub?.name} · {q.sourcePage || 'Đề cương'}
                        </p>
                        <p className="text-sm text-slate-900 dark:text-slate-100 line-clamp-2">
                          {q.prompt}
                        </p>
                      </div>
                      <ArrowRight className="w-4 h-4 text-slate-400 shrink-0 mt-1" aria-hidden="true" />
                    </button>
                  );
                })}
                {searchResults.matchedDocs.map((doc) => {
                  const sub = subjects.find((s) => s.id === doc.subjectId);
                  return (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => onSelectSubject(doc.subjectId)}
                      className="w-full text-left py-3 px-1 hover:bg-white/40 dark:hover:bg-white/[0.03] transition-colors flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Tài liệu · {sub?.name}
                        </p>
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {doc.title}
                        </p>
                      </div>
                      <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* =================================================================== */}
      {/* 3. KHU VỰC NỘI DUNG: CHỈ HIỂN THỊ DỮ LIỆU THẬT DO QUẢN TRỊ ĐĂNG     */}
      {/* =================================================================== */}
      <section ref={contentSectionRef} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Chuyển đổi nội dung học tập"
            className="inline-flex items-center p-1 rounded-2xl glass-surface border border-white/80 dark:border-white/10 gap-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={contentTab === 'subjects'}
              onClick={() => setContentTab('subjects')}
              className={`min-h-[40px] px-4 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap ${
                contentTab === 'subjects'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Môn học ({subjects.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={contentTab === 'documents'}
              onClick={() => setContentTab('documents')}
              className={`min-h-[40px] px-4 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap ${
                contentTab === 'documents'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Đề cương & Tài liệu ({publishedDocs.length})
            </button>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400 hidden sm:block">
            Chỉ hiển thị môn học và đề cương chính thức đã được Quản trị viên đăng tải
          </p>
        </div>

        {/* SUBJECTS CONTENT */}
        {contentTab === 'subjects' ? (
          subjects.length === 0 ? (
            <div className="p-6 sm:p-10 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 text-center space-y-5">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-blue-600/15 to-teal-500/15 border border-blue-500/20 dark:border-cyan-400/20 flex items-center justify-center">
                <BookOpen className="w-7 h-7 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
              </div>

              <div className="space-y-2 max-w-lg mx-auto">
                <h2 className="display-font text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                  Chưa có môn học hoặc đề cương nào được đăng tải
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Không gian học tập hiện đang trống và hoàn toàn sạch dữ liệu mẫu. Khi giáo viên hoặc quản trị viên tạo môn học và xuất bản đề cương, toàn bộ câu hỏi sẽ tự động hiện lên tại đây.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={onOpenAdmin}
                  className="min-h-[46px] px-5 py-2.5 rounded-2xl liquid-btn-primary text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  <span>Vào khu vực Quản trị viên</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenMusic}
                  className="min-h-[46px] px-5 py-2.5 rounded-2xl border border-slate-300/80 dark:border-white/15 bg-white/70 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/10 text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <Headphones className="w-4 h-4 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
                  <span>Nghe nhạc tập trung</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
              {subjects.map((sub, subIdx) => {
                const stat = computeSubjectProgress(sub.id, questions, progress.statsByQuestion);
                const docCount = publishedDocs.filter((d) => d.subjectId === sub.id).length;
                const topicCount = topics.filter((t) => t.subjectId === sub.id).length;
                const masteryPct =
                  stat.totalPublished > 0
                    ? Math.round((stat.masteredCount / stat.totalPublished) * 100)
                    : 0;
                const tonalWash =
                  SUBJECT_GRADIENT_GLOW[sub.accentColor] || SUBJECT_GRADIENT_GLOW.blue;
                const subjectSaved = unfinishedSavedSessions.map[sub.id] || null;
                const savedCurNum = subjectSaved
                  ? subjectSaved.displayNumbers?.[subjectSaved.currentIndex] ??
                    subjectSaved.currentIndex + 1
                  : 0;
                const savedPoolTotal = subjectSaved
                  ? subjectSaved.poolTotal ?? subjectSaved.questionIds.length
                  : 0;

                return (
                  <motion.article
                    key={sub.id}
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: 0.34,
                      delay: Math.min(subIdx * 0.055, 0.25),
                      ease: [0.16, 1, 0.3, 1],
                    }}
                    className={`group relative rounded-[26px] liquid-glass interactive-card border overflow-hidden flex flex-col justify-between gap-5 p-5 sm:p-6 ${
                      subjectSaved
                        ? 'border-blue-400/55 dark:border-cyan-400/45'
                        : 'border-white/85 dark:border-white/10'
                    }`}
                  >
                    <div
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b ${tonalWash} transition-opacity duration-300 group-hover:opacity-100 opacity-85`}
                    />

                    <div className="relative space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span
                          className={`font-mono font-bold tracking-wide ${
                            SUBJECT_CODE_COLOR[sub.accentColor] || SUBJECT_CODE_COLOR.blue
                          }`}
                        >
                          {sub.code}
                        </span>
                        <span className="tabular-nums">
                          {stat.totalPublished} câu · {docCount} tài liệu
                        </span>
                      </div>

                      <h3 className="display-font text-xl sm:text-[22px] font-bold text-slate-900 dark:text-white leading-snug">
                        {sub.name}
                      </h3>

                      {sub.description ? (
                        <p className="text-sm text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                          {sub.description}
                        </p>
                      ) : topicCount > 0 ? (
                        <p className="text-sm text-slate-500 dark:text-slate-400">
                          {topicCount} chuyên đề đã phân loại
                        </p>
                      ) : null}
                    </div>

                    <div className="relative space-y-3 pt-4 border-t border-slate-200/70 dark:border-white/10">
                      {stat.totalPublished > 0 && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                            <span>Mức độ nắm vững</span>
                            <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                              {masteryPct}%
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
                            <motion.div
                              initial={{ scaleX: 0 }}
                              animate={{ scaleX: 1 }}
                              transition={{ duration: 0.6, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
                              className={`h-full origin-left rounded-full ${
                                SUBJECT_BAR[sub.accentColor] || SUBJECT_BAR.blue
                              }`}
                              style={{ width: `${masteryPct}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {subjectSaved ? (
                        <p className="text-xs font-semibold text-blue-700 dark:text-cyan-300 flex items-center gap-1.5 tabular-nums">
                          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            Đang dừng ở câu {savedCurNum}/{savedPoolTotal} ({subjectSaved.answeredLogs.length}/{subjectSaved.questionIds.length} đã làm)
                          </span>
                        </p>
                      ) : stat.wrongPendingCount > 0 ? (
                        <p className="text-xs font-medium text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{stat.wrongPendingCount} câu cần ôn lại</span>
                        </p>
                      ) : null}

                      <div className="flex items-center gap-2 pt-1">
                        {subjectSaved ? (
                          <>
                            <button
                              type="button"
                              onClick={() => onResumeSession?.(subjectSaved)}
                              className="flex-1 min-h-[44px] px-4 py-2 rounded-xl liquid-btn-primary text-white text-sm font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                            >
                              <Play className="w-3.5 h-3.5 fill-current shrink-0" aria-hidden="true" />
                              <span>Làm tiếp câu {savedCurNum}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onSelectSubject(sub.id)}
                              className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300/80 dark:border-white/15 bg-white/75 dark:bg-white/[0.06] text-slate-800 dark:text-slate-100 hover:bg-white dark:hover:bg-white/10 text-sm font-semibold inline-flex items-center gap-1 transition-all active:scale-95 whitespace-nowrap shrink-0"
                            >
                              <span>Mở môn</span>
                              <ArrowUpRight className="w-3.5 h-3.5 opacity-75" aria-hidden="true" />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => onSelectSubject(sub.id)}
                              className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-100 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-all active:scale-95 whitespace-nowrap"
                            >
                              <span>Mở môn học</span>
                              <ArrowUpRight className="w-3.5 h-3.5 opacity-75" aria-hidden="true" />
                            </button>
                            {stat.totalPublished > 0 && (
                              <button
                                type="button"
                                onClick={() => onQuickStartPractice(sub.id, 'full_outline')}
                                className="min-h-[44px] px-4 py-2 rounded-xl border border-blue-200/90 dark:border-cyan-400/30 bg-blue-50/70 dark:bg-cyan-400/10 text-blue-700 dark:text-cyan-300 hover:bg-blue-100/80 dark:hover:bg-cyan-400/20 text-sm font-semibold transition-all active:scale-95 whitespace-nowrap shrink-0"
                              >
                                Luyện ngay
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </motion.article>
                );
              })}
            </div>
          )
        ) : /* DOCUMENTS CONTENT */ publishedDocs.length === 0 ? (
          <div className="p-6 sm:p-10 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 text-center space-y-4">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-gradient-to-br from-teal-500/15 to-blue-600/15 border border-teal-500/20 flex items-center justify-center">
              <FileText className="w-6 h-6 text-teal-600 dark:text-emerald-400" aria-hidden="true" />
            </div>
            <div className="space-y-1.5 max-w-md mx-auto">
              <h2 className="display-font text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                Chưa có đề cương hoặc tài liệu nào được xuất bản
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Các bộ đề cương PDF, Word hoặc hình ảnh do Quản trị viên rà soát và công bố sẽ xuất hiện đầy đủ tại đây.
              </p>
            </div>
          </div>
        ) : (
          <div className="rounded-[26px] liquid-glass border border-white/85 dark:border-white/10 divide-y divide-slate-200/70 dark:divide-white/10 overflow-hidden">
            {publishedDocs.map((doc) => {
              const sub = subjects.find((s) => s.id === doc.subjectId);
              const qCount = publishedQuestions.filter((q) => q.documentId === doc.id).length;
              return (
                <div
                  key={doc.id}
                  className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/40 dark:hover:bg-white/[0.03] transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs font-mono text-blue-600 dark:text-cyan-400">
                      {sub?.name || 'Môn học'} · {doc.editionLabel || 'Đề cương ôn tập'}
                    </p>
                    <h3 className="display-font text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                      {doc.title}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      Tệp gốc: {doc.fileName}
                      {qCount > 0 ? ` · ${qCount} câu hỏi` : ''}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onSelectSubject(doc.subjectId)}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-100 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <span>Mở môn học</span>
                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
