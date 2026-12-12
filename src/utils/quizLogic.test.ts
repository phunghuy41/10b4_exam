import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNextReviewStats,
  computeSubjectProgress,
  evaluateShortAnswer,
  evaluateTrueFalse,
  normalizeShortAnswer,
  selectSmartReviewQueue,
  shuffleMultipleChoiceOptions,
} from './quizLogic';
import type { Question, QuestionAttemptStats } from '../types/index';

test('normalizeShortAnswer handles spacing, comma decimals, and Vietnamese prefixes', () => {
  assert.equal(normalizeShortAnswer('  Đáp án:  12,5  '), '12.5');
  assert.equal(normalizeShortAnswer('  X =   3,25 '), 'x = 3.25');
});

test('evaluateShortAnswer supports equivalents and numeric tolerance', () => {
  assert.equal(evaluateShortAnswer('12,5', ['12.5']), true);
  assert.equal(evaluateShortAnswer('x = 3.14', ['3.14159'], 0.01), true);
  assert.equal(evaluateShortAnswer('3/2', ['1.5'], 0.001), true);
  assert.equal(evaluateShortAnswer('99', ['1.5'], 0.01), false);
});

test('evaluateTrueFalse scores all 4 statements accurately', () => {
  const statements = [
    { key: 'a' as const, text: 'S1', isTrue: true },
    { key: 'b' as const, text: 'S2', isTrue: false },
    { key: 'c' as const, text: 'S3', isTrue: true },
    { key: 'd' as const, text: 'S4', isTrue: false },
  ];
  const perfect = evaluateTrueFalse({ a: true, b: false, c: true, d: false }, statements);
  assert.equal(perfect.allCorrect, true);
  assert.equal(perfect.correctCount, 4);

  const partial = evaluateTrueFalse({ a: true, b: true, c: true, d: false }, statements);
  assert.equal(partial.allCorrect, false);
  assert.equal(partial.correctCount, 3);
});

test('shuffleMultipleChoiceOptions preserves the correct option text mapping', () => {
  const q: Question = {
    id: 'q1',
    subjectId: 's1',
    type: 'multiple_choice',
    prompt: '2 + 2 = ?',
    options: [
      { key: 'A', text: '3' },
      { key: 'B', text: '4' },
      { key: 'C', text: '5' },
      { key: 'D', text: '6' },
    ],
    correctOption: 'B',
    teacherOriginalAnswer: 'B',
    explanation: {
      officialAnswerNote: 'Đáp án chuẩn theo tài liệu giáo viên: B. 4.',
      correctAnswerSummary: 'B. 4',
      recognitionCue: 'Dấu hiệu gốc: B có dấu gạch chân ("B. 4"). Đối chiếu phương án "B. 4".',
      keywords: ['2', '4'],
      commonMistake: 'Nhầm phép cộng.',
      curriculumReference: 'Toán 10',
    },
    needsReview: false,
    published: true,
    createdAt: '',
    updatedAt: '',
  };

  let idx = 0;
  const detRng = () => {
    const seq = [0.2, 0.8, 0.1, 0.5];
    return seq[idx++ % seq.length];
  };
  const shuffled = shuffleMultipleChoiceOptions(q, detRng);
  const matched = shuffled.options?.find((o) => o.key === shuffled.correctOption);
  assert.equal(matched?.text, '4');
  assert.equal(shuffled.explanation?.correctAnswerSummary, `${shuffled.correctOption}. 4`);
  assert.ok(shuffled.explanation?.officialAnswerNote?.includes(`${shuffled.correctOption}. 4`));
});

test('selectSmartReviewQueue prioritizes recently wrong questions over mastered ones', () => {
  const now = Date.UTC(2026, 11, 11, 10, 0, 0);
  const qWrong: Question = {
    id: 'q-wrong',
    subjectId: 's1',
    type: 'multiple_choice',
    prompt: 'Wrong one',
    needsReview: false,
    published: true,
    createdAt: '',
    updatedAt: '',
  };
  const qMastered: Question = {
    id: 'q-mastered',
    subjectId: 's1',
    type: 'multiple_choice',
    prompt: 'Mastered one',
    needsReview: false,
    published: true,
    createdAt: '',
    updatedAt: '',
  };
  const qNew: Question = {
    id: 'q-new',
    subjectId: 's1',
    type: 'multiple_choice',
    prompt: 'Unseen one',
    needsReview: false,
    published: true,
    createdAt: '',
    updatedAt: '',
  };

  const stats: Record<string, QuestionAttemptStats> = {
    'q-wrong': computeNextReviewStats(undefined, qWrong, false, now - 5000),
    'q-mastered': computeNextReviewStats(
      computeNextReviewStats(undefined, qMastered, true, now - 100000),
      qMastered,
      true,
      now - 50000
    ),
  };

  const queue = selectSmartReviewQueue([qMastered, qNew, qWrong], stats, 3, now);
  assert.equal(queue[0].id, 'q-wrong');
  assert.equal(queue[1].id, 'q-new');
  assert.equal(queue[2].id, 'q-mastered');

  const progress = computeSubjectProgress('s1', [qMastered, qNew, qWrong], stats);
  assert.equal(progress.totalPublished, 3);
  assert.equal(progress.wrongPendingCount, 1);
  assert.equal(progress.masteredCount, 1);
});
