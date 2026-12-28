import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearPracticeHistory,
  markWrongQuestionResolved,
  normalizeStudentProgress,
  recordAnswerInProgress,
  toggleBookmarkInProgress,
} from './progressHelpers';
import { computePersonalStudyStats } from './statsLogic';
import type { Question, Subject, Topic } from '../types/index';

const SUBJECTS: Subject[] = [
  {
    id: 'sub-sinh',
    name: 'Sinh học',
    code: 'SINH',
    description: '',
    accentColor: 'emerald',
    orderIndex: 1,
    createdAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 'sub-dia',
    name: 'Địa lí',
    code: 'DIA',
    description: '',
    accentColor: 'blue',
    orderIndex: 2,
    createdAt: '2026-12-01T00:00:00Z',
  },
];

const TOPICS: Topic[] = [
  { id: 'top-tb', subjectId: 'sub-sinh', title: 'Tế bào học', orderIndex: 1, createdAt: '2026-12-01T00:00:00Z' },
  { id: 'top-vs', subjectId: 'sub-sinh', title: 'Vi sinh vật', orderIndex: 2, createdAt: '2026-12-01T00:00:00Z' },
  { id: 'top-kh', subjectId: 'sub-dia', title: 'Khí hậu', orderIndex: 1, createdAt: '2026-12-01T00:00:00Z' },
];

const QUESTIONS: Question[] = [
  {
    id: 'q1',
    subjectId: 'sub-sinh',
    topicId: 'top-tb',
    documentId: 'doc-sinh-1',
    type: 'multiple_choice',
    prompt: 'Đơn vị cơ bản của sự sống?',
    options: [
      { key: 'A', text: 'Nguyên tử' },
      { key: 'B', text: 'Tế bào' },
    ],
    correctOption: 'B',
    needsReview: false,
    published: true,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 'q2',
    subjectId: 'sub-sinh',
    topicId: 'top-vs',
    documentId: 'doc-sinh-1',
    type: 'multiple_choice',
    prompt: 'Vi khuẩn thuộc giới nào?',
    options: [
      { key: 'A', text: 'Khởi sinh' },
      { key: 'B', text: 'Thực vật' },
    ],
    correctOption: 'A',
    needsReview: false,
    published: true,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 'q3',
    subjectId: 'sub-dia',
    topicId: 'top-kh',
    documentId: 'doc-dia-1',
    type: 'multiple_choice',
    prompt: 'Tầng khí quyển sát mặt đất?',
    options: [
      { key: 'A', text: 'Đối lưu' },
      { key: 'B', text: 'Bình lưu' },
    ],
    correctOption: 'A',
    needsReview: false,
    published: true,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  },
];

test('progressHelpers manages bookmarks, wrong answer deduplication, resolve, and clear', () => {
  let progress = normalizeStudentProgress({
    studentName: 'Minh Anh',
    notesByQuestion: { q1: 'Nhớ xem lại', __10b4_meta: '{"ignored":true}' },
  });
  assert.equal('__10b4_meta' in progress.notesByQuestion, false);

  // Bookmark & unbookmark
  progress = toggleBookmarkInProgress(progress, 'q1');
  progress = toggleBookmarkInProgress(progress, 'q2');
  assert.deepEqual(progress.bookmarkedIds, ['q2', 'q1']);
  progress = toggleBookmarkInProgress(progress, 'q1');
  assert.deepEqual(progress.bookmarkedIds, ['q2']);

  // Record wrong answer (with selected vs correct text)
  const now = new Date('2026-12-12T10:00:00Z').getTime();
  progress = recordAnswerInProgress(progress, QUESTIONS[1], false, 'B. Thực vật', 'A. Khởi sinh', now);
  progress = recordAnswerInProgress(progress, QUESTIONS[1], false, 'B. Thực vật (lần 2)', 'A. Khởi sinh', now + 1000);
  assert.equal(Object.keys(progress.wrongRecords || {}).length, 1);
  assert.equal(progress.wrongRecords?.q2.selectedAnswerText, 'B. Thực vật (lần 2)');
  assert.equal(progress.wrongRecords?.q2.correctAnswerText, 'A. Khởi sinh');
  assert.equal(progress.wrongRecords?.q2.resolved, false);

  // Manual mark resolved preserves wrong history count while clearing active wrong flag
  progress = markWrongQuestionResolved(progress, 'q2', now + 2000);
  assert.equal(progress.wrongRecords?.q2.resolved, true);
  assert.equal(progress.statsByQuestion.q2.lastResult, 'correct');

  // Clear practice history preserves studentName & bookmarks
  const cleared = clearPracticeHistory(progress);
  assert.equal(cleared.studentName, 'Minh Anh');
  assert.deepEqual(cleared.bookmarkedIds, ['q2']);
  assert.deepEqual(cleared.statsByQuestion, {});
  assert.deepEqual(cleared.wrongRecords, {});
  assert.deepEqual(cleared.attemptLog, []);
  assert.deepEqual(cleared.recentSessions, []);
});

test('computePersonalStudyStats aggregates real accuracy, completed docs, strong/weak topics and filters', () => {
  const now = new Date('2026-12-12T12:00:00Z').getTime();
  let progress = normalizeStudentProgress({ studentName: 'Học sinh Test' });

  // Today: q1 correct twice (strong), q2 wrong (weak), q3 10 days ago (excluded from today/7d)
  progress = recordAnswerInProgress(progress, QUESTIONS[0], true, 'B. Tế bào', 'B. Tế bào', now - 1000);
  progress = recordAnswerInProgress(progress, QUESTIONS[0], true, 'B. Tế bào', 'B. Tế bào', now - 500);
  progress = recordAnswerInProgress(progress, QUESTIONS[1], false, 'B. Thực vật', 'A. Khởi sinh', now - 200);
  progress = recordAnswerInProgress(
    progress,
    QUESTIONS[2],
    true,
    'A. Đối lưu',
    'A. Đối lưu',
    now - 10 * 86400_000
  );
  progress.recentSessions = [
    {
      id: 'sess-1',
      subjectId: 'sub-sinh',
      subjectName: 'Sinh học',
      documentId: 'doc-sinh-1',
      mode: 'full_outline',
      totalQuestions: 2,
      correctCount: 1,
      durationSec: 45,
      completedAt: new Date(now - 100).toISOString(),
    },
    {
      id: 'sess-2',
      subjectId: 'sub-dia',
      subjectName: 'Địa lí',
      documentId: 'doc-dia-1',
      mode: 'exam_sim',
      totalQuestions: 1,
      correctCount: 1,
      durationSec: 30,
      completedAt: new Date(now - 10 * 86400_000).toISOString(),
    },
  ];

  // All time
  const allStats = computePersonalStudyStats({
    progress,
    subjects: SUBJECTS,
    topics: TOPICS,
    questions: QUESTIONS,
    subjectIdFilter: 'all',
    timeRange: 'all',
    nowMs: now,
  });
  assert.equal(allStats.totalAttempted, 4);
  assert.equal(allStats.totalCorrect, 3);
  assert.equal(allStats.totalWrong, 1);
  assert.equal(allStats.accuracyRate, 75);
  assert.equal(allStats.completedSetsCount, 2);
  assert.equal(allStats.completedDocumentsCount, 2);
  assert.equal(allStats.bySubject.length, 2);
  assert.equal(allStats.strongTopics[0].topicId, 'top-tb');
  assert.equal(allStats.weakTopics[0].topicId, 'top-vs');

  // Filter today + sub-sinh excludes 10-day-old Dia attempt
  const todaySinh = computePersonalStudyStats({
    progress,
    subjects: SUBJECTS,
    topics: TOPICS,
    questions: QUESTIONS,
    subjectIdFilter: 'sub-sinh',
    timeRange: 'today',
    nowMs: now,
  });
  assert.equal(todaySinh.totalAttempted, 3);
  assert.equal(todaySinh.totalCorrect, 2);
  assert.equal(todaySinh.totalWrong, 1);
  assert.equal(todaySinh.completedSetsCount, 1);
  assert.equal(todaySinh.completedDocumentsCount, 1);

  // Empty progress returns zeroes cleanly
  const emptyStats = computePersonalStudyStats({
    progress: normalizeStudentProgress(null),
    subjects: SUBJECTS,
    topics: TOPICS,
    questions: QUESTIONS,
    nowMs: now,
  });
  assert.equal(emptyStats.totalAttempted, 0);
  assert.equal(emptyStats.accuracyRate, 0);
  assert.equal(emptyStats.bySubject.length, 0);
});
