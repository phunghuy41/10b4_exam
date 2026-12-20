import type {
  AttemptLogEntry,
  Question,
  StudentProgressState,
  WrongQuestionRecord,
} from '../types/index';
import { computeNextReviewStats } from './quizLogic';

const MAX_ATTEMPT_LOG = 10000;

export function normalizeStudentProgress(raw: unknown): StudentProgressState {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawNotes =
    obj.notesByQuestion && typeof obj.notesByQuestion === 'object'
      ? ({ ...(obj.notesByQuestion as Record<string, unknown>) } as Record<string, unknown>)
      : {};
  delete rawNotes.__10b4_meta;

  const cleanNotes: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawNotes)) {
    if (typeof v === 'string') cleanNotes[k] = v;
  }

  const rawBookmarks = Array.isArray(obj.bookmarkedIds) ? obj.bookmarkedIds : [];
  const bookmarkedIds = Array.from(
    new Set(rawBookmarks.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
  );

  const rawWrong =
    obj.wrongRecords && typeof obj.wrongRecords === 'object'
      ? (obj.wrongRecords as Record<string, WrongQuestionRecord>)
      : {};

  const rawLog = Array.isArray(obj.attemptLog)
    ? (obj.attemptLog as AttemptLogEntry[]).filter(
        (e) =>
          e &&
          typeof e.questionId === 'string' &&
          typeof e.subjectId === 'string' &&
          typeof e.isCorrect === 'boolean' &&
          typeof e.at === 'string'
      )
    : [];

  return {
    studentName:
      typeof obj.studentName === 'string' && obj.studentName.trim()
        ? obj.studentName.trim().slice(0, 80)
        : 'Bạn lớp 10B4',
    statsByQuestion:
      obj.statsByQuestion && typeof obj.statsByQuestion === 'object'
        ? (obj.statsByQuestion as StudentProgressState['statsByQuestion'])
        : {},
    recentSessions: Array.isArray(obj.recentSessions)
      ? (obj.recentSessions as StudentProgressState['recentSessions'])
      : [],
    notesByQuestion: cleanNotes,
    bookmarkedIds,
    wrongRecords: rawWrong,
    attemptLog: rawLog.slice(0, MAX_ATTEMPT_LOG),
  };
}

export function toggleBookmarkInProgress(
  progress: StudentProgressState,
  questionId: string
): StudentProgressState {
  const current = progress.bookmarkedIds || [];
  const exists = current.includes(questionId);
  const nextIds = exists
    ? current.filter((id) => id !== questionId)
    : [questionId, ...current];
  return {
    ...progress,
    bookmarkedIds: nextIds,
  };
}

export function recordAnswerInProgress(
  progress: StudentProgressState,
  question: Question,
  isCorrect: boolean,
  selectedAnswerText?: string,
  correctAnswerText?: string,
  nowMs: number = Date.now()
): StudentProgressState {
  const prevStat = progress.statsByQuestion[question.id];
  const updatedStat = computeNextReviewStats(prevStat, question, isCorrect, nowMs);
  const nowIso = new Date(nowMs).toISOString();

  const nextWrongRecords: Record<string, WrongQuestionRecord> = {
    ...(progress.wrongRecords || {}),
  };

  if (!isCorrect) {
    nextWrongRecords[question.id] = {
      questionId: question.id,
      selectedAnswerText: (selectedAnswerText || '').trim() || 'Chưa chọn',
      correctAnswerText: (correctAnswerText || '').trim() || 'Xem đáp án chuẩn',
      wrongAt: nowIso,
      resolved: false,
    };
  } else if (nextWrongRecords[question.id]) {
    nextWrongRecords[question.id] = {
      ...nextWrongRecords[question.id],
      resolved: true,
    };
  }

  const logEntry: AttemptLogEntry = {
    questionId: question.id,
    subjectId: question.subjectId,
    topicId: question.topicId,
    documentId: question.documentId,
    isCorrect,
    at: nowIso,
  };

  const nextAttemptLog = [logEntry, ...(progress.attemptLog || [])].slice(0, MAX_ATTEMPT_LOG);

  return {
    ...progress,
    statsByQuestion: {
      ...progress.statsByQuestion,
      [question.id]: updatedStat,
    },
    wrongRecords: nextWrongRecords,
    attemptLog: nextAttemptLog,
  };
}

export function markWrongQuestionResolved(
  progress: StudentProgressState,
  questionId: string,
  nowMs: number = Date.now()
): StudentProgressState {
  const prevStat = progress.statsByQuestion[questionId];
  const nextStats = { ...progress.statsByQuestion };
  if (prevStat) {
    nextStats[questionId] = {
      ...prevStat,
      lastResult: 'correct',
      correctStreak: Math.max(1, prevStat.correctStreak),
      lastAttemptAt: new Date(nowMs).toISOString(),
    };
  }

  const nextWrongRecords = { ...(progress.wrongRecords || {}) };
  if (nextWrongRecords[questionId]) {
    nextWrongRecords[questionId] = {
      ...nextWrongRecords[questionId],
      resolved: true,
    };
  }

  return {
    ...progress,
    statsByQuestion: nextStats,
    wrongRecords: nextWrongRecords,
  };
}

export function clearPracticeHistory(
  progress: StudentProgressState
): StudentProgressState {
  return {
    ...progress,
    statsByQuestion: {},
    recentSessions: [],
    wrongRecords: {},
    attemptLog: [],
  };
}
