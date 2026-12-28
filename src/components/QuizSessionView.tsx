import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  CheckCircle2,
  Clock,
  Flag,
  LayoutGrid,
  NotebookPen,
  RotateCcw,
  X,
  XCircle,
} from 'lucide-react';
import type {
  OptionKey,
  PracticeMode,
  Question,
  SavedQuizQuestionState,
  SavedQuizSessionLog,
  StudentProgressState,
  Subject,
} from '../types/index';
import { evaluateShortAnswer, evaluateTrueFalse } from '../utils/quizLogic';
import {
  describeQuestionPosition,
  stripLeadingQuestionPrefix,
} from '../utils/sessionPersistence';
import { triggerCelebrationBurst } from '../utils/confetti';
import { studyAudio } from '../utils/audioEngine';
import { WrongAnswerModal } from './WrongAnswerModal';
import { ReportQuestionModal } from './ReportQuestionModal';

export interface QuizCheckpointPayload {
  currentIndex: number;
  elapsedSec: number;
  answerStates: Record<string, SavedQuizQuestionState>;
  answeredLogs: SavedQuizSessionLog[];
}

export interface SessionAnswerLog {
  question: Question;
  isCorrect: boolean;
  studentAnswerText: string;
  correctAnswerText: string;
}

interface QuizSessionViewProps {
  subject: Subject;
  mode: PracticeMode;
  questions: Question[];
  /** Vị trí liên tục 1-based trong danh sách gốc cho từng câu (VD: [200, 201, ..., 304]). */
  displayNumbers?: number[];
  poolTotal?: number;
  examMinutes?: number;
  initialIndex?: number;
  initialElapsedSec?: number;
  initialAnswerStates?: Record<string, SavedQuizQuestionState>;
  initialLogs?: SessionAnswerLog[];
  progress: StudentProgressState;
  profileKey?: string;
  deviceId?: string;
  soundEnabled: boolean;
  onRecordAnswer: (
    question: Question,
    isCorrect: boolean,
    studentAnswerText?: string,
    correctAnswerText?: string
  ) => void;
  onToggleBookmark: (questionId: string) => void;
  onSaveNote: (questionId: string, note: string) => void;
  onSaveCheckpoint?: (payload: QuizCheckpointPayload) => void;
  onDiscardSavedSession?: () => void;
  onFinishSession: (summary: {
    subjectId: string;
    subjectName: string;
    documentId?: string;
    mode: PracticeMode;
    totalQuestions: number;
    correctCount: number;
    durationSec: number;
  }) => void;
  onExit: () => void;
  onRetryWrongInSession: (wrongQuestions: Question[]) => void;
  onOpenNotebook?: () => void;
}

function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function QuizSessionView({
  subject,
  mode,
  questions,
  displayNumbers,
  poolTotal,
  examMinutes,
  initialIndex = 0,
  initialElapsedSec = 0,
  initialAnswerStates,
  initialLogs,
  progress,
  profileKey,
  deviceId,
  soundEnabled,
  onRecordAnswer,
  onToggleBookmark,
  onSaveNote,
  onSaveCheckpoint,
  onFinishSession,
  onExit,
  onRetryWrongInSession,
  onOpenNotebook,
}: QuizSessionViewProps) {
  const safeInitialIndex = Math.max(0, Math.min(initialIndex, Math.max(0, questions.length - 1)));
  const initialQuestion = questions[safeInitialIndex];
  const initialSnap = initialQuestion ? initialAnswerStates?.[initialQuestion.id] : undefined;

  const [currentIndex, setCurrentIndex] = useState(safeInitialIndex);
  const [elapsedSec, setElapsedSec] = useState(Math.max(0, Math.floor(initialElapsedSec)));

  const [selectedOption, setSelectedOption] = useState<OptionKey | null>(
    initialSnap?.selectedOption ?? null
  );
  const [tfSelections, setTfSelections] = useState<
    Partial<Record<'a' | 'b' | 'c' | 'd', boolean>>
  >(initialSnap?.tfSelections ?? {});
  const [shortInput, setShortInput] = useState(initialSnap?.shortInput ?? '');

  const [checkedResult, setCheckedResult] = useState<{
    isCorrect: boolean;
    studentAnswerText: string;
    correctAnswerText: string;
  } | null>(initialSnap?.checkedResult ?? null);
  const [showWrongModal, setShowWrongModal] = useState(false);

  const [showNoteBox, setShowNoteBox] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const [showNavigator, setShowNavigator] = useState(false);

  const [logs, setLogs] = useState<SessionAnswerLog[]>(initialLogs ?? []);
  const [answerStates, setAnswerStates] = useState<Record<string, SavedQuizQuestionState>>(
    initialAnswerStates ?? {}
  );
  const recordedIdsRef = useRef<Set<string>>(
    new Set((initialLogs ?? []).map((l) => l.question.id))
  );
  const [sessionFinished, setSessionFinished] = useState(false);
  const discardedRef = useRef(false);
  const finishedRef = useRef(false);

  const safeCurrentIndex = Math.max(0, Math.min(currentIndex, Math.max(0, questions.length - 1)));
  const currentQuestion = questions[safeCurrentIndex];
  const currentDisplayNumber = displayNumbers?.[safeCurrentIndex] ?? safeCurrentIndex + 1;
  const totalDisplayDenominator = poolTotal ?? questions.length;
  const isSubRange =
    Boolean(displayNumbers && poolTotal && poolTotal > questions.length);
  const isExamMode = mode === 'exam_sim' && Boolean(examMinutes);
  const totalExamSeconds = (examMinutes ?? 15) * 60;
  const remainingSeconds = Math.max(0, totalExamSeconds - elapsedSec);

  const latestCheckpointRef = useRef<QuizCheckpointPayload>({
    currentIndex: safeInitialIndex,
    elapsedSec: Math.max(0, Math.floor(initialElapsedSec)),
    answerStates: initialAnswerStates ?? {},
    answeredLogs: (initialLogs ?? []).map((l) => ({
      questionId: l.question.id,
      isCorrect: l.isCorrect,
      studentAnswerText: l.studentAnswerText,
      correctAnswerText: l.correctAnswerText,
    })),
  });
  const onSaveCheckpointRef = useRef(onSaveCheckpoint);
  onSaveCheckpointRef.current = onSaveCheckpoint;

  const hasMeaningfulCheckpoint = useCallback((cp: QuizCheckpointPayload): boolean => {
    if (cp.answeredLogs.length > 0 || cp.currentIndex > 0 || cp.elapsedSec >= 5) {
      return true;
    }
    return Object.values(cp.answerStates).some(
      (st) =>
        Boolean(st.selectedOption) ||
        Object.keys(st.tfSelections || {}).length > 0 ||
        (st.shortInput || '').trim().length > 0 ||
        Boolean(st.checkedResult)
    );
  }, []);

  const flushCheckpointNow = useCallback((override?: Partial<QuizCheckpointPayload>) => {
    if (finishedRef.current || discardedRef.current || !onSaveCheckpointRef.current) return;
    if (questions.length === 0) return;
    const merged: QuizCheckpointPayload = {
      ...latestCheckpointRef.current,
      ...override,
    };
    latestCheckpointRef.current = merged;
    onSaveCheckpointRef.current(merged);
  }, [questions.length]);

  // Đồng bộ snapshot mới nhất (kể cả câu đang chọn/gõ dở) vào ref để auto-save chính xác
  useEffect(() => {
    const mergedStates = currentQuestion
      ? {
          ...answerStates,
          [currentQuestion.id]: {
            selectedOption,
            tfSelections,
            shortInput,
            checkedResult,
          },
        }
      : answerStates;

    latestCheckpointRef.current = {
      currentIndex,
      elapsedSec,
      answerStates: mergedStates,
      answeredLogs: logs.map((l) => ({
        questionId: l.question.id,
        isCorrect: l.isCorrect,
        studentAnswerText: l.studentAnswerText,
        correctAnswerText: l.correctAnswerText,
      })),
    };
  }, [currentIndex, elapsedSec, answerStates, logs, currentQuestion, selectedOption, tfSelections, shortInput, checkedResult]);

  // Auto-save âm thầm ngay khi trả lời, chọn/gõ đáp án nháp, hoặc chuyển câu
  useEffect(() => {
    if (sessionFinished || discardedRef.current) return;
    if (hasMeaningfulCheckpoint(latestCheckpointRef.current)) {
      flushCheckpointNow();
    }
  }, [
    currentIndex,
    logs.length,
    selectedOption,
    tfSelections,
    shortInput,
    checkedResult,
    sessionFinished,
    hasMeaningfulCheckpoint,
    flushCheckpointNow,
  ]);

  useEffect(() => {
    if (sessionFinished) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [sessionFinished]);

  useEffect(() => {
    if (sessionFinished || discardedRef.current) return;
    if (
      elapsedSec > 0 &&
      elapsedSec % 5 === 0 &&
      hasMeaningfulCheckpoint({ ...latestCheckpointRef.current, elapsedSec })
    ) {
      flushCheckpointNow({ elapsedSec });
    }
  }, [elapsedSec, sessionFinished, hasMeaningfulCheckpoint, flushCheckpointNow]);

  // Auto-save khi chuyển tab, thu nhỏ app, bị văng, tải lại trang hoặc bấm thanh điều hướng
  useEffect(() => {
    const handleFlushEvent = () => {
      if (hasMeaningfulCheckpoint(latestCheckpointRef.current)) {
        flushCheckpointNow();
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') handleFlushEvent();
    };
    window.addEventListener('pagehide', handleFlushEvent);
    window.addEventListener('beforeunload', handleFlushEvent);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pagehide', handleFlushEvent);
      window.removeEventListener('beforeunload', handleFlushEvent);
      document.removeEventListener('visibilitychange', handleVisibility);
      handleFlushEvent();
    };
  }, [hasMeaningfulCheckpoint, flushCheckpointNow]);

  useEffect(() => {
    if (isExamMode && remainingSeconds === 0 && !sessionFinished) {
      finishNow(logs);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isExamMode, remainingSeconds, sessionFinished]);

  useEffect(() => {
    if (currentQuestion) {
      setNoteDraft(progress.notesByQuestion[currentQuestion.id] || '');
    }
    setReportNotice(null);
  }, [currentQuestion, progress.notesByQuestion]);

  const navigateToIndex = (nextIdx: number) => {
    if (nextIdx < 0 || nextIdx >= questions.length) return;
    let nextStates = answerStates;
    if (currentQuestion) {
      nextStates = {
        ...answerStates,
        [currentQuestion.id]: {
          selectedOption,
          tfSelections,
          shortInput,
          checkedResult,
        },
      };
      setAnswerStates(nextStates);
    }
    const targetQ = questions[nextIdx];
    const saved = targetQ ? nextStates[targetQ.id] : undefined;
    setSelectedOption(saved?.selectedOption ?? null);
    setTfSelections(saved?.tfSelections ?? {});
    setShortInput(saved?.shortInput ?? '');
    setCheckedResult(saved?.checkedResult ?? null);
    setShowWrongModal(false);
    setShowNavigator(false);
    setCurrentIndex(nextIdx);
    flushCheckpointNow({ currentIndex: nextIdx, answerStates: nextStates });
  };

  const finishNow = (finalLogs: SessionAnswerLog[]) => {
    const correctCount = finalLogs.filter((l) => l.isCorrect).length;
    const uniqueDocIds = Array.from(
      new Set(questions.map((q) => q.documentId).filter((id): id is string => Boolean(id)))
    );
    finishedRef.current = true;
    setSessionFinished(true);
    onFinishSession({
      subjectId: subject.id,
      subjectName: subject.name,
      documentId: uniqueDocIds.length === 1 ? uniqueDocIds[0] : undefined,
      mode,
      totalQuestions: questions.length,
      correctCount,
      durationSec: elapsedSec,
    });
  };

  const formatCorrectAnswer = (q: Question): string => {
    if (q.type === 'multiple_choice') {
      const opt = q.options?.find((o) => o.key === q.correctOption);
      return opt ? `${opt.key}. ${opt.text}` : String(q.correctOption ?? 'Chưa rõ');
    }
    if (q.type === 'true_false') {
      return (q.statements || [])
        .map((s) => `${s.key}) ${s.isTrue ? 'Đúng' : s.isTrue === false ? 'Sai' : '?'}`)
        .join(' · ');
    }
    return (q.acceptedAnswers || []).join(' hoặc ');
  };

  const submitAnswer = (overrideOption?: OptionKey) => {
    if (!currentQuestion || checkedResult) return;

    let isCorrect = false;
    let studentAnswerText = '';
    const correctAnswerText = formatCorrectAnswer(currentQuestion);

    if (currentQuestion.type === 'multiple_choice') {
      const chosen = overrideOption ?? selectedOption;
      if (!chosen) return;
      setSelectedOption(chosen);
      const opt = currentQuestion.options?.find((o) => o.key === chosen);
      studentAnswerText = opt ? `${opt.key}. ${opt.text}` : chosen;
      isCorrect = chosen === currentQuestion.correctOption;
    } else if (currentQuestion.type === 'true_false') {
      const statements = currentQuestion.statements || [];
      const evalRes = evaluateTrueFalse(tfSelections, statements);
      isCorrect = evalRes.allCorrect;
      studentAnswerText = statements
        .map((s) => {
          const v = tfSelections[s.key];
          return `${s.key}) ${v === true ? 'Đúng' : v === false ? 'Sai' : 'Chưa chọn'}`;
        })
        .join(' · ');
    } else {
      studentAnswerText = shortInput.trim();
      if (!studentAnswerText) return;
      isCorrect = evaluateShortAnswer(
        studentAnswerText,
        currentQuestion.acceptedAnswers || [],
        currentQuestion.numericTolerance ?? 0.01
      );
    }

    const result = { isCorrect, studentAnswerText, correctAnswerText };
    setCheckedResult(result);

    const chosenOption =
      currentQuestion.type === 'multiple_choice'
        ? overrideOption ?? selectedOption
        : selectedOption;
    const nextStates: Record<string, SavedQuizQuestionState> = {
      ...answerStates,
      [currentQuestion.id]: {
        selectedOption: chosenOption,
        tfSelections,
        shortInput,
        checkedResult: result,
      },
    };
    setAnswerStates(nextStates);

    let nextLogs = logs;
    if (!recordedIdsRef.current.has(currentQuestion.id)) {
      recordedIdsRef.current.add(currentQuestion.id);
      onRecordAnswer(currentQuestion, isCorrect, studentAnswerText, correctAnswerText);
      nextLogs = [...logs, { question: currentQuestion, ...result }];
      setLogs(nextLogs);
    }

    flushCheckpointNow({
      answerStates: nextStates,
      answeredLogs: nextLogs.map((l) => ({
        questionId: l.question.id,
        isCorrect: l.isCorrect,
        studentAnswerText: l.studentAnswerText,
        correctAnswerText: l.correctAnswerText,
      })),
    });

    if (isCorrect) {
      triggerCelebrationBurst();
      studyAudio.playCorrectChime(soundEnabled);
    } else {
      studyAudio.playGentleHintTone(soundEnabled);
      setShowWrongModal(true);
    }
  };

  const handlePrev = () => {
    if (isExamMode || currentIndex <= 0) return;
    navigateToIndex(currentIndex - 1);
  };

  const handleNext = () => {
    if (currentIndex + 1 >= questions.length) {
      finishNow(logs);
      return;
    }
    navigateToIndex(currentIndex + 1);
  };

  const wrongQuestionsInSession = useMemo(
    () => logs.filter((l) => !l.isCorrect).map((l) => l.question),
    [logs]
  );

  // Hooks MUST always execute before any early return (prevents React Error #310 on finish)
  const logByQuestionId = useMemo(() => {
    const map = new Map<string, SessionAnswerLog>();
    for (const l of logs) map.set(l.question.id, l);
    return map;
  }, [logs]);

  const bookmarkedSet = useMemo(
    () => new Set(progress.bookmarkedIds || []),
    [progress.bookmarkedIds]
  );

  if (questions.length === 0) {
    return (
      <div className="max-w-xl mx-auto p-8 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 text-center space-y-4">
        <p className="text-base font-semibold text-slate-900 dark:text-white">
          Không có câu hỏi nào phù hợp trong chế độ này.
        </p>
        <button
          type="button"
          onClick={onExit}
          className="min-h-[44px] px-5 py-2.5 rounded-2xl liquid-btn-primary text-white text-sm font-semibold"
        >
          Quay lại môn học
        </button>
      </div>
    );
  }

  // ============================================================================
  // SESSION SUMMARY WITH SVG ACCURACY RING
  // ============================================================================
  if (sessionFinished) {
    const wrongLogs = logs.filter((l) => !l.isCorrect);
    const correctCount = logs.length - wrongLogs.length;
    const wrongCount = wrongLogs.length;
    const unansweredCount = Math.max(0, questions.length - logs.length);
    const accuracy = logs.length > 0 ? Math.round((correctCount / logs.length) * 100) : 0;
    const score10 =
      questions.length > 0 ? ((correctCount / questions.length) * 10).toFixed(1) : '0.0';
    const radius = 34;
    const circumference = 2 * Math.PI * radius;
    const strokeOffset = circumference - (accuracy / 100) * circumference;

    return (
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="max-w-3xl mx-auto space-y-6 pb-24 md:pb-10"
      >
        <div className="p-5 sm:p-9 rounded-[28px] sm:rounded-[32px] liquid-glass border border-white/85 dark:border-white/10 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-blue-600 dark:text-cyan-400">
                Hoàn thành phiên ôn tập · {subject.name}
              </p>
              <h1 className="display-font text-2xl sm:text-4xl font-extrabold text-slate-900 dark:text-white">
                {accuracy >= 80
                  ? `Tuyệt vời, ${progress.studentName}!`
                  : accuracy >= 50
                  ? `Làm tốt lắm, ${progress.studentName}!`
                  : `Cố gắng lên nhé, ${progress.studentName}!`}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {wrongCount === 0 && unansweredCount === 0
                  ? 'Bạn đã làm đúng toàn bộ phiên này! Tiếp tục phát huy nhé.'
                  : wrongCount > 0
                  ? `Bạn có ${wrongCount} câu chưa đúng — đã tự động lưu vào Sổ câu sai để ôn lại dễ dàng.`
                  : `Bạn đã trả lời ${logs.length}/${questions.length} câu trong ${formatTimer(elapsedSec)}.`}
              </p>
            </div>

            {/* SVG Accuracy Gauge */}
            <div className="relative w-24 h-24 shrink-0 self-start sm:self-center">
              <svg viewBox="0 0 84 84" className="w-full h-full -rotate-90" aria-hidden="true">
                <circle
                  cx="42"
                  cy="42"
                  r={radius}
                  strokeWidth="7"
                  fill="none"
                  className="stroke-slate-200 dark:stroke-white/10"
                />
                <circle
                  cx="42"
                  cy="42"
                  r={radius}
                  strokeWidth="7"
                  fill="none"
                  strokeDasharray={circumference}
                  strokeDashoffset={strokeOffset}
                  strokeLinecap="round"
                  className={
                    accuracy >= 70
                      ? 'stroke-teal-500 dark:stroke-emerald-400 transition-all duration-700'
                      : 'stroke-blue-600 dark:stroke-cyan-400 transition-all duration-700'
                  }
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="font-mono text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                  {accuracy}%
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 py-4 border-y border-slate-200/70 dark:border-white/10">
            <div className="p-3 rounded-2xl bg-teal-500/[0.07] dark:bg-emerald-500/[0.09] border border-teal-500/15 dark:border-emerald-400/15">
              <p className="text-xs text-slate-600 dark:text-slate-300">Số câu đúng</p>
              <p className="font-mono text-2xl font-bold text-teal-600 dark:text-emerald-400 tabular-nums mt-0.5">
                {correctCount}
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-rose-500/[0.07] dark:bg-rose-500/[0.1] border border-rose-500/15 dark:border-rose-400/15">
              <p className="text-xs text-slate-600 dark:text-slate-300">Số câu sai</p>
              <p className="font-mono text-2xl font-bold text-rose-600 dark:text-rose-400 tabular-nums mt-0.5">
                {wrongCount}
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-slate-500/[0.06] dark:bg-white/[0.05] border border-slate-200/70 dark:border-white/10">
              <p className="text-xs text-slate-600 dark:text-slate-300">Chưa làm</p>
              <p className="font-mono text-2xl font-bold text-slate-700 dark:text-slate-200 tabular-nums mt-0.5">
                {unansweredCount}
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-blue-500/[0.07] dark:bg-cyan-500/[0.09] border border-blue-500/15 dark:border-cyan-400/15">
              <p className="text-xs text-slate-600 dark:text-slate-300">Điểm /10</p>
              <p className="font-mono text-2xl font-bold text-blue-700 dark:text-cyan-300 tabular-nums mt-0.5">
                {score10}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span>
              Đã trả lời <strong className="text-slate-900 dark:text-white">{logs.length}/{questions.length}</strong> câu
            </span>
            <span className="inline-flex items-center gap-1.5 font-mono">
              <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
              Thời gian: <strong className="text-slate-900 dark:text-white">{formatTimer(elapsedSec)}</strong>
            </span>
          </div>

          {wrongLogs.length > 0 && (
            <div className="space-y-3">
              <h2 className="display-font text-base font-bold text-slate-900 dark:text-white">
                Các câu cần xem lại ({wrongLogs.length})
              </h2>
              <div className="divide-y divide-slate-200/70 dark:divide-white/10">
                {wrongLogs.map((item, idx) => {
                  const explanationText =
                    item.question.explanation?.correctAnswerSummary ||
                    item.question.explanation?.recognitionCue;
                  return (
                    <div
                      key={`${item.question.id}-${idx}`}
                      className="py-3.5 space-y-1.5 text-sm"
                    >
                      <p className="font-medium text-slate-900 dark:text-white leading-snug">
                        {item.question.prompt}
                      </p>
                      <p className="text-xs text-rose-700 dark:text-rose-400">
                        Bạn chọn: {item.studentAnswerText}
                      </p>
                      <p className="text-xs font-semibold text-teal-700 dark:text-emerald-400">
                        Đáp án đúng: {item.correctAnswerText}
                      </p>
                      {explanationText && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-100/80 dark:bg-white/[0.04] rounded-xl p-2.5 mt-1">
                          {explanationText}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-2">
            {wrongQuestionsInSession.length > 0 && (
              <button
                type="button"
                onClick={() => onRetryWrongInSession(wrongQuestionsInSession)}
                className="min-h-[46px] px-5 py-2.5 rounded-2xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span>Làm lại {wrongQuestionsInSession.length} câu vừa sai</span>
              </button>
            )}
            {onOpenNotebook && wrongQuestionsInSession.length > 0 && (
              <button
                type="button"
                onClick={onOpenNotebook}
                className="min-h-[46px] px-5 py-2.5 rounded-2xl border border-slate-200 dark:border-white/15 bg-white/80 dark:bg-white/[0.06] hover:bg-white dark:hover:bg-white/10 text-slate-800 dark:text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
              >
                <NotebookPen className="w-4 h-4" aria-hidden="true" />
                <span>Mở Sổ câu sai</span>
              </button>
            )}
            <button
              type="button"
              onClick={onExit}
              className="min-h-[46px] px-5 py-2.5 rounded-2xl liquid-btn-primary text-white text-sm font-semibold"
            >
              Quay lại môn {subject.name}
            </button>
          </div>
        </div>
      </motion.div>
    );
  }

  if (!currentQuestion) {
    return (
      <div className="max-w-xl mx-auto p-8 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 text-center space-y-4">
        <p className="text-base font-semibold text-slate-900 dark:text-white">
          Không tìm thấy nội dung câu hỏi hiện tại. Vui lòng quay lại môn học.
        </p>
        <button
          type="button"
          onClick={onExit}
          className="min-h-[44px] px-5 py-2.5 rounded-2xl liquid-btn-primary text-white text-sm font-semibold"
        >
          Quay lại môn học
        </button>
      </div>
    );
  }

  // ============================================================================
  // DISTRACTION-FREE QUESTION FOCUS STAGE
  // ============================================================================
  const handleRequestExit = () => {
    const mergedStates = currentQuestion
      ? {
          ...answerStates,
          [currentQuestion.id]: {
            selectedOption,
            tfSelections,
            shortInput,
            checkedResult,
          },
        }
      : answerStates;
    const snapshot: QuizCheckpointPayload = {
      currentIndex,
      elapsedSec,
      answerStates: mergedStates,
      answeredLogs: logs.map((l) => ({
        questionId: l.question.id,
        isCorrect: l.isCorrect,
        studentAnswerText: l.studentAnswerText,
        correctAnswerText: l.correctAnswerText,
      })),
    };
    if (hasMeaningfulCheckpoint(snapshot)) {
      flushCheckpointNow(snapshot);
    }
    onExit();
  };

  const progressPct = Math.round((logs.length / Math.max(1, questions.length)) * 100);
  const typeLabel =
    currentQuestion.type === 'multiple_choice'
      ? 'Trắc nghiệm ABCD'
      : currentQuestion.type === 'true_false'
      ? 'Trắc nghiệm Đúng – Sai'
      : 'Trả lời ngắn';
  const positionDetail = describeQuestionPosition(currentQuestion, currentDisplayNumber);
  const { body: cleanPromptBody } = stripLeadingQuestionPrefix(currentQuestion.prompt);

  const jumpToNextUnanswered = () => {
    const after = questions.findIndex(
      (q, idx) => idx > currentIndex && !logByQuestionId.has(q.id)
    );
    const target = after >= 0 ? after : questions.findIndex((q) => !logByQuestionId.has(q.id));
    if (target >= 0) navigateToIndex(target);
  };

  return (
    <div className="max-w-3xl mx-auto space-y-4 sm:space-y-5 pb-24 md:pb-10">
      {/* Top Quiz Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <button
          type="button"
          onClick={handleRequestExit}
          className="min-h-[40px] px-3 -ml-2 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-white/10 inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Thoát</span>
        </button>

        <div className="flex items-center gap-2 sm:gap-3 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
          <div className="text-right leading-tight">
            <span>
              Câu {currentDisplayNumber}/{totalDisplayDenominator}
            </span>
            {isSubRange && (
              <span className="hidden sm:inline text-[11px] font-medium text-slate-500 dark:text-slate-400 ml-1.5">
                (phiên {currentIndex + 1}/{questions.length})
              </span>
            )}
          </div>

          {!isExamMode && (
            <button
              type="button"
              onClick={() => setShowNavigator(true)}
              className="min-h-[36px] px-2.5 py-1 rounded-xl border border-slate-200/90 dark:border-white/15 bg-white/75 dark:bg-white/[0.06] hover:border-blue-400 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <LayoutGrid className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
              <span>Bảng câu</span>
            </button>
          )}

          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
          <span className="inline-flex items-center gap-1.5 font-mono">
            <Clock className="w-4 h-4 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
            <span>{isExamMode ? formatTimer(remainingSeconds) : formatTimer(elapsedSec)}</span>
          </span>
        </div>
      </div>

      {/* Slim Gradient Progress Track */}
      <div className="h-1.5 rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
        <div
          className="h-full bg-gradient-to-r from-blue-600 to-teal-500 dark:from-blue-400 dark:to-cyan-300 transition-all duration-300"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {reportNotice && (
        <div className="p-3 rounded-2xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-xs font-medium text-teal-800 dark:text-teal-300">
          {reportNotice}
        </div>
      )}

      {/* Question Stage */}
      <AnimatePresence mode="wait">
        <motion.div
          key={currentQuestion.id}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          className="p-5 sm:p-8 rounded-[30px] liquid-glass border border-white/85 dark:border-white/10 space-y-6"
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-slate-200/60 dark:border-white/10">
              <p className="text-xs font-semibold text-blue-600 dark:text-cyan-400">
                {subject.name}
                {positionDetail ? ` · ${positionDetail}` : currentQuestion.sectionTitle ? ` · ${currentQuestion.sectionTitle}` : ''} ·{' '}
                {typeLabel} · {currentQuestion.sourcePage || 'Đề cương'}
              </p>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onToggleBookmark(currentQuestion.id)}
                  aria-pressed={(progress.bookmarkedIds || []).includes(currentQuestion.id)}
                  aria-label={
                    (progress.bookmarkedIds || []).includes(currentQuestion.id)
                      ? 'Bỏ đánh dấu câu hỏi này'
                      : 'Đánh dấu câu hỏi để xem lại'
                  }
                  className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    (progress.bookmarkedIds || []).includes(currentQuestion.id)
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      : 'border-slate-200/80 dark:border-white/15 bg-white/70 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/10'
                  }`}
                >
                  <Bookmark
                    className={`w-4 h-4 shrink-0 ${
                      (progress.bookmarkedIds || []).includes(currentQuestion.id)
                        ? 'fill-current'
                        : ''
                    }`}
                    aria-hidden="true"
                  />
                  <span>
                    {(progress.bookmarkedIds || []).includes(currentQuestion.id)
                      ? 'Đã đánh dấu'
                      : 'Đánh dấu'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowReportModal(true)}
                  aria-label="Báo cáo câu hỏi này với quản trị viên"
                  className="min-h-[38px] px-3 py-1.5 rounded-xl border border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/15 text-xs font-semibold text-rose-700 dark:text-rose-300 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Flag className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Báo lỗi</span>
                </button>
              </div>
            </div>

            {currentQuestion.sharedContext && (
              <div className="p-3.5 sm:p-4 rounded-2xl bg-blue-500/[0.06] dark:bg-cyan-500/[0.08] border border-blue-500/20 dark:border-cyan-400/20 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                <p className="font-bold text-blue-700 dark:text-cyan-300 text-xs mb-1">
                  Ngữ cảnh / Dữ kiện chung
                </p>
                <p>{currentQuestion.sharedContext}</p>
              </div>
            )}

            <h2 className="display-font text-lg sm:text-[22px] font-bold text-slate-900 dark:text-white leading-snug">
              <span className="text-blue-700 dark:text-cyan-300 tabular-nums mr-1.5">
                Câu {currentDisplayNumber}:
              </span>
              {cleanPromptBody}
            </h2>
          </div>

          {/* MULTIPLE CHOICE */}
          {currentQuestion.type === 'multiple_choice' && (
            <div className="space-y-3">
              {(currentQuestion.options || []).map((opt) => {
                const isSelected = selectedOption === opt.key;
                const isCorrectKey = currentQuestion.correctOption === opt.key;

                let styleClass =
                  'border-slate-200/80 dark:border-white/10 bg-white/75 dark:bg-white/[0.04] hover:border-blue-500 dark:hover:border-cyan-400 hover:bg-white dark:hover:bg-white/[0.08]';
                let badgeClass =
                  'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-200';

                if (checkedResult) {
                  if (isCorrectKey) {
                    styleClass =
                      'border-teal-500 bg-teal-50/90 dark:bg-emerald-950/45 text-teal-950 dark:text-emerald-100';
                    badgeClass = 'bg-teal-600 text-white';
                  } else if (isSelected && !isCorrectKey) {
                    styleClass =
                      'border-rose-400 bg-rose-50/90 dark:bg-rose-950/45 text-rose-950 dark:text-rose-100';
                    badgeClass = 'bg-rose-600 text-white';
                  }
                } else if (isSelected) {
                  styleClass =
                    'border-blue-600 bg-blue-50/90 dark:bg-blue-950/45 ring-2 ring-blue-600/20';
                  badgeClass = 'bg-blue-600 text-white';
                }

                return (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={Boolean(checkedResult)}
                    onClick={() => submitAnswer(opt.key)}
                    className={`group w-full min-h-[56px] p-4 rounded-2xl border text-left flex items-start gap-3.5 transition-all duration-200 ${
                      !checkedResult ? 'hover:-translate-y-0.5 hover:shadow-md hover:shadow-blue-500/10 active:translate-y-0 active:scale-[0.988]' : ''
                    } ${styleClass}`}
                  >
                    <span
                      className={`font-mono w-7 h-7 rounded-xl text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 transition-transform duration-200 ${
                        !checkedResult ? 'group-hover:scale-110' : ''
                      } ${badgeClass}`}
                    >
                      {opt.key}
                    </span>
                    <span className="text-sm sm:text-base leading-relaxed flex-1">
                      {opt.text}
                    </span>
                    {checkedResult && isCorrectKey && (
                      <CheckCircle2
                        className="w-5 h-5 text-teal-600 dark:text-emerald-400 shrink-0 mt-0.5"
                        aria-label="Đáp án đúng"
                      />
                    )}
                    {checkedResult && isSelected && !isCorrectKey && (
                      <XCircle
                        className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5"
                        aria-label="Lựa chọn chưa đúng"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* TRUE / FALSE */}
          {currentQuestion.type === 'true_false' && (
            <div className="space-y-3">
              {(currentQuestion.statements || []).map((st) => {
                const userChoice = tfSelections[st.key];
                return (
                  <div
                    key={st.key}
                    className="p-4 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/70 dark:bg-white/[0.03] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-2.5 text-sm sm:text-base text-slate-900 dark:text-slate-100">
                      <span className="font-mono font-bold text-blue-600 dark:text-cyan-400 shrink-0">
                        {st.key})
                      </span>
                      <span>{st.text}</span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {[
                        { val: true, label: 'Đúng' },
                        { val: false, label: 'Sai' },
                      ].map((btn) => {
                        const active = userChoice === btn.val;
                        let btnStyle =
                          'border-slate-200 dark:border-white/15 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200';
                        if (checkedResult) {
                          if (st.isTrue === btn.val) {
                            btnStyle = 'border-teal-500 bg-teal-600 text-white';
                          } else if (active && st.isTrue !== btn.val) {
                            btnStyle = 'border-rose-500 bg-rose-600 text-white';
                          }
                        } else if (active) {
                          btnStyle = 'border-blue-600 bg-blue-600 text-white';
                        }

                        return (
                          <button
                            key={String(btn.val)}
                            type="button"
                            disabled={Boolean(checkedResult)}
                            onClick={() =>
                              setTfSelections((prev) => ({ ...prev, [st.key]: btn.val }))
                            }
                            className={`min-h-[44px] min-w-[78px] px-4 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${btnStyle}`}
                          >
                            {btn.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {!checkedResult && (
                <button
                  type="button"
                  disabled={
                    (currentQuestion.statements || []).some(
                      (s) => tfSelections[s.key] === undefined
                    )
                  }
                  onClick={() => submitAnswer()}
                  className="w-full min-h-[50px] rounded-2xl liquid-btn-primary disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold transition-all"
                >
                  Kiểm tra 4 nhận định
                </button>
              )}
            </div>
          )}

          {/* SHORT ANSWER */}
          {currentQuestion.type === 'short_answer' && (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="short-answer-input"
                  className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                >
                  Nhập đáp án ngắn của bạn (hỗ trợ dấu chấm hoặc dấu phẩy thập phân)
                </label>
                <input
                  id="short-answer-input"
                  type="text"
                  disabled={Boolean(checkedResult)}
                  value={shortInput}
                  onChange={(e) => setShortInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && submitAnswer()}
                  placeholder="Nhập câu trả lời..."
                  className="w-full h-12 px-4 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-slate-950 text-base text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              {!checkedResult && (
                <button
                  type="button"
                  disabled={!shortInput.trim()}
                  onClick={() => submitAnswer()}
                  className="w-full min-h-[50px] rounded-2xl liquid-btn-primary disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold transition-all"
                >
                  Kiểm tra đáp án
                </button>
              )}
            </div>
          )}

          {/* Result Banner */}
          {checkedResult && (
            <div
              className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                checkedResult.isCorrect
                  ? 'border-teal-200 dark:border-emerald-800 bg-teal-50/85 dark:bg-emerald-950/40'
                  : 'border-amber-200 dark:border-amber-800 bg-amber-50/85 dark:bg-amber-950/40'
              }`}
            >
              <div className="flex items-start gap-2.5 text-sm">
                {checkedResult.isCorrect ? (
                  <CheckCircle2
                    className="w-5 h-5 text-teal-600 dark:text-emerald-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                ) : (
                  <XCircle
                    className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                )}
                <div>
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {checkedResult.isCorrect
                      ? 'Chính xác!'
                      : `Đáp án đúng: ${checkedResult.correctAnswerText}`}
                  </p>
                  {!checkedResult.isCorrect && (
                    <button
                      type="button"
                      onClick={() => setShowWrongModal(true)}
                      className="text-xs font-semibold text-blue-700 dark:text-cyan-400 hover:underline mt-0.5"
                    >
                      Xem lại bảng giải thích chi tiết
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!isExamMode && currentIndex > 0 && (
                  <button
                    type="button"
                    onClick={handlePrev}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300/90 dark:border-white/20 bg-white/80 dark:bg-white/[0.06] text-slate-800 dark:text-slate-100 hover:bg-white dark:hover:bg-white/10 text-sm font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                    <span>Câu trước</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleNext}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-100 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                >
                  <span>
                    {currentIndex + 1 >= questions.length ? 'Xem tổng kết' : 'Câu tiếp theo'}
                  </span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {!checkedResult && !isExamMode && currentIndex > 0 && (
            <div className="flex justify-start">
              <button
                type="button"
                onClick={handlePrev}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200/90 dark:border-white/15 bg-white/70 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/10 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Câu trước</span>
              </button>
            </div>
          )}

          {/* Source & Personal Note */}
          <div className="pt-3 border-t border-slate-200/70 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              Nguồn: {currentQuestion.sourceDocName || 'Đề cương 10B4'} ·{' '}
              {currentQuestion.sourcePage || 'Trang 1'}
            </span>

            <button
              type="button"
              onClick={() => setShowNoteBox((v) => !v)}
              className="min-h-[36px] px-2.5 rounded-xl hover:bg-white/80 dark:hover:bg-white/10 inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-semibold"
            >
              <NotebookPen className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{showNoteBox ? 'Ẩn ghi chú' : 'Ghi chú câu này'}</span>
            </button>
          </div>

          {showNoteBox && (
            <div className="space-y-2 pt-1">
              <textarea
                rows={2}
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Ghi lại công thức hoặc mẹo nhỏ của bạn..."
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="button"
                onClick={() => {
                  onSaveNote(currentQuestion.id, noteDraft);
                  setShowNoteBox(false);
                }}
                className="min-h-[38px] px-4 py-1.5 rounded-xl liquid-btn-primary text-white text-xs font-semibold"
              >
                Lưu ghi chú
              </button>
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      {showWrongModal && checkedResult && !checkedResult.isCorrect && (
        <WrongAnswerModal
          question={currentQuestion}
          studentAnswerText={checkedResult.studentAnswerText}
          correctAnswerText={checkedResult.correctAnswerText}
          onContinue={() => {
            setShowWrongModal(false);
            handleNext();
          }}
        />
      )}

      {showReportModal && (
        <ReportQuestionModal
          question={currentQuestion}
          defaultReporterName={progress.studentName}
          profileKey={profileKey}
          deviceId={deviceId}
          onClose={() => setShowReportModal(false)}
          onSubmitted={() => {
            setShowReportModal(false);
            setReportNotice('Đã gửi báo cáo câu hỏi tới Quản trị viên 10B4. Cảm ơn bạn!');
          }}
        />
      )}

      {/* Bảng nhảy nhanh tới bất kỳ câu nào trong phiên */}
      {showNavigator && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Bảng chọn nhanh câu hỏi"
          className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowNavigator(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[82vh] flex flex-col rounded-[28px] liquid-glass bg-white/95 dark:bg-slate-900/95 border border-white/80 dark:border-white/15 p-5 sm:p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="display-font text-lg font-bold text-slate-900 dark:text-white">
                  Bảng câu hỏi ({logs.length}/{questions.length} đã làm)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Bấm vào số câu để chuyển ngay — tiến độ luôn được tự động lưu.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNavigator(false)}
                aria-label="Đóng bảng câu hỏi"
                className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-white/15 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-slate-600 dark:text-slate-300">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded bg-teal-600 inline-block" aria-hidden="true" />
                  Đúng
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded bg-rose-500 inline-block" aria-hidden="true" />
                  Sai
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded border-2 border-blue-600 inline-block" aria-hidden="true" />
                  Đang mở
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded bg-slate-200 dark:bg-white/15 inline-block" aria-hidden="true" />
                  Chưa làm
                </span>
              </div>

              {logs.length < questions.length && (
                <button
                  type="button"
                  onClick={jumpToNextUnanswered}
                  className="min-h-[32px] px-3 rounded-lg bg-blue-600/12 text-blue-700 dark:text-cyan-300 text-xs font-semibold hover:bg-blue-600/20"
                >
                  Tới câu chưa làm
                </button>
              )}
            </div>

            <div className="overflow-y-auto pr-1 grid grid-cols-5 sm:grid-cols-8 gap-2">
              {questions.map((q, idx) => {
                const labelNum = displayNumbers?.[idx] ?? idx + 1;
                const logEntry = logByQuestionId.get(q.id);
                const isCurrent = idx === currentIndex;
                const isBookmarked = bookmarkedSet.has(q.id);
                let cellStyle =
                  'bg-slate-100 dark:bg-white/[0.07] text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-white/10 hover:border-blue-400';
                if (logEntry) {
                  cellStyle = logEntry.isCorrect
                    ? 'bg-teal-600 text-white border-teal-600'
                    : 'bg-rose-500 text-white border-rose-500';
                }
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => navigateToIndex(idx)}
                    className={`relative min-h-[40px] rounded-xl border font-mono text-xs font-bold tabular-nums transition-transform active:scale-95 ${cellStyle} ${
                      isCurrent ? 'ring-2 ring-blue-600 ring-offset-2 dark:ring-offset-slate-900' : ''
                    }`}
                  >
                    {labelNum}
                    {isBookmarked && (
                      <span
                        className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-400"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
