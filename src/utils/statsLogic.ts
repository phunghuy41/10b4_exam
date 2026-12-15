import type {
  AttemptLogEntry,
  PracticeSessionRecord,
  Question,
  StudentProgressState,
  Subject,
  Topic,
} from '../types/index';

export type StatsTimeRange = 'all' | 'today' | '7d' | '30d';

export interface SubjectAccuracyBreakdown {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  attempted: number;
  correct: number;
  wrong: number;
  accuracyRate: number;
}

export interface TopicMasterySummary {
  topicId: string;
  topicTitle: string;
  subjectName: string;
  attempted: number;
  correct: number;
  wrong: number;
  accuracyRate: number;
}

export interface PersonalStudyStats {
  totalAttempted: number;
  totalCorrect: number;
  totalWrong: number;
  accuracyRate: number;
  completedSetsCount: number;
  completedDocumentsCount: number;
  bySubject: SubjectAccuracyBreakdown[];
  strongTopics: TopicMasterySummary[];
  weakTopics: TopicMasterySummary[];
  filteredSessions: PracticeSessionRecord[];
}

export function isTimestampInRange(
  iso: string,
  range: StatsTimeRange,
  nowMs: number = Date.now()
): boolean {
  if (range === 'all') return true;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return false;

  if (range === 'today') {
    const d = new Date(nowMs);
    d.setHours(0, 0, 0, 0);
    return t >= d.getTime();
  }
  if (range === '7d') {
    return t >= nowMs - 7 * 86400_000;
  }
  return t >= nowMs - 30 * 86400_000;
}

export function computePersonalStudyStats(params: {
  progress: StudentProgressState;
  subjects: Subject[];
  topics: Topic[];
  questions: Question[];
  subjectIdFilter?: string;
  timeRange?: StatsTimeRange;
  nowMs?: number;
}): PersonalStudyStats {
  const {
    progress,
    subjects,
    topics,
    questions,
    subjectIdFilter = 'all',
    timeRange = 'all',
    nowMs = Date.now(),
  } = params;

  const publishedQuestions = questions.filter((q) => q.published);
  const questionById = new Map(publishedQuestions.map((q) => [q.id, q]));

  // Use granular attemptLog when available; otherwise fall back cleanly to statsByQuestion
  const rawLogs: AttemptLogEntry[] =
    progress.attemptLog && progress.attemptLog.length > 0
      ? progress.attemptLog
      : Object.values(progress.statsByQuestion).flatMap((st) => {
          const entries: AttemptLogEntry[] = [];
          const q = questionById.get(st.questionId);
          const wrongCount = Math.min(st.attempts, Math.max(0, st.wrongCount));
          const correctCount = Math.max(0, st.attempts - wrongCount);
          for (let i = 0; i < correctCount; i++) {
            entries.push({
              questionId: st.questionId,
              subjectId: st.subjectId,
              topicId: st.topicId || q?.topicId,
              documentId: q?.documentId,
              isCorrect: true,
              at: st.lastAttemptAt,
            });
          }
          for (let i = 0; i < wrongCount; i++) {
            entries.push({
              questionId: st.questionId,
              subjectId: st.subjectId,
              topicId: st.topicId || q?.topicId,
              documentId: q?.documentId,
              isCorrect: false,
              at: st.lastAttemptAt,
            });
          }
          return entries;
        });

  const scopedLogs = rawLogs.filter((entry) => {
    if (subjectIdFilter !== 'all' && entry.subjectId !== subjectIdFilter) return false;
    return isTimestampInRange(entry.at, timeRange, nowMs);
  });

  const filteredSessions = (progress.recentSessions || []).filter((s) => {
    if (subjectIdFilter !== 'all' && s.subjectId !== subjectIdFilter) return false;
    return isTimestampInRange(s.completedAt, timeRange, nowMs);
  });

  const totalAttempted = scopedLogs.length;
  const totalCorrect = scopedLogs.filter((l) => l.isCorrect).length;
  const totalWrong = totalAttempted - totalCorrect;
  const accuracyRate =
    totalAttempted > 0 ? Math.round((totalCorrect / totalAttempted) * 100) : 0;

  // Count completed documents (where every published question in that document has been attempted at least once in scope)
  const attemptedQIds = new Set(scopedLogs.map((l) => l.questionId));
  const docsQuestions = new Map<string, string[]>();
  for (const q of publishedQuestions) {
    if (subjectIdFilter !== 'all' && q.subjectId !== subjectIdFilter) continue;
    if (!q.documentId) continue;
    const arr = docsQuestions.get(q.documentId) || [];
    arr.push(q.id);
    docsQuestions.set(q.documentId, arr);
  }
  let completedDocumentsCount = 0;
  for (const qIds of docsQuestions.values()) {
    if (qIds.length > 0 && qIds.every((id) => attemptedQIds.has(id))) {
      completedDocumentsCount += 1;
    }
  }

  // Per-subject breakdown
  const subjectMap = new Map<string, { attempted: number; correct: number; wrong: number }>();
  for (const entry of scopedLogs) {
    const cur = subjectMap.get(entry.subjectId) || { attempted: 0, correct: 0, wrong: 0 };
    cur.attempted += 1;
    if (entry.isCorrect) cur.correct += 1;
    else cur.wrong += 1;
    subjectMap.set(entry.subjectId, cur);
  }

  const bySubject: SubjectAccuracyBreakdown[] = subjects
    .filter((s) => subjectIdFilter === 'all' || s.id === subjectIdFilter)
    .map((sub) => {
      const m = subjectMap.get(sub.id) || { attempted: 0, correct: 0, wrong: 0 };
      return {
        subjectId: sub.id,
        subjectName: sub.name,
        subjectCode: sub.code,
        attempted: m.attempted,
        correct: m.correct,
        wrong: m.wrong,
        accuracyRate: m.attempted > 0 ? Math.round((m.correct / m.attempted) * 100) : 0,
      };
    })
    .filter((row) => row.attempted > 0);

  // Topic strength / weakness breakdown
  const topicMap = new Map<string, { attempted: number; correct: number; wrong: number }>();
  for (const entry of scopedLogs) {
    const q = questionById.get(entry.questionId);
    const tid = entry.topicId || q?.topicId;
    if (!tid) continue;
    const cur = topicMap.get(tid) || { attempted: 0, correct: 0, wrong: 0 };
    cur.attempted += 1;
    if (entry.isCorrect) cur.correct += 1;
    else cur.wrong += 1;
    topicMap.set(tid, cur);
  }

  const topicSummaries: TopicMasterySummary[] = [];
  for (const [topicId, m] of topicMap.entries()) {
    const topic = topics.find((t) => t.id === topicId);
    if (!topic) continue;
    const sub = subjects.find((s) => s.id === topic.subjectId);
    const acc = Math.round((m.correct / Math.max(1, m.attempted)) * 100);
    topicSummaries.push({
      topicId,
      topicTitle: topic.title,
      subjectName: sub?.name || 'Môn học',
      attempted: m.attempted,
      correct: m.correct,
      wrong: m.wrong,
      accuracyRate: acc,
    });
  }

  const strongTopics = topicSummaries
    .filter((t) => t.accuracyRate >= 75 && t.attempted >= 1)
    .sort((a, b) => b.accuracyRate - a.accuracyRate || b.attempted - a.attempted);

  const weakTopics = topicSummaries
    .filter((t) => t.wrong > 0 && t.accuracyRate < 75)
    .sort((a, b) => a.accuracyRate - b.accuracyRate || b.wrong - a.wrong);

  return {
    totalAttempted,
    totalCorrect,
    totalWrong,
    accuracyRate,
    completedSetsCount: filteredSessions.length,
    completedDocumentsCount,
    bySubject,
    strongTopics,
    weakTopics,
    filteredSessions,
  };
}
