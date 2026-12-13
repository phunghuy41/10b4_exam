import test from 'node:test';
import assert from 'node:assert/strict';
import {
  shuffleMultipleChoiceOptions,
  sortQuestionsOriginalOrder,
} from './quizLogic';
import type { Question } from '../types/index';

function makeQuestion(
  id: string,
  opts: Partial<Question> = {}
): Question {
  return {
    id,
    subjectId: 'sub-1',
    type: 'multiple_choice',
    prompt: `Câu hỏi ${id}`,
    options: [
      { key: 'A', text: 'Phương án 1' },
      { key: 'B', text: 'Phương án 2' },
      { key: 'C', text: 'Phương án 3' },
      { key: 'D', text: 'Phương án 4' },
    ],
    correctOption: 'B',
    needsReview: false,
    published: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...opts,
  };
}

test('sortQuestionsOriginalOrder keeps deterministic outline order by sectionIndex, sortIndex, and orderNumber without mutating input', () => {
  const input = [
    makeQuestion('q-s2-1', { sectionIndex: 2, sortIndex: 2, orderNumber: 1 }),
    makeQuestion('q-s1-2', { sectionIndex: 1, sortIndex: 1, orderNumber: 2 }),
    makeQuestion('q-s1-1', { sectionIndex: 1, sortIndex: 0, orderNumber: 1 }),
    makeQuestion('q-s2-2', { sectionIndex: 2, sortIndex: 3, orderNumber: 2 }),
  ];

  const sorted = sortQuestionsOriginalOrder(input);
  assert.deepEqual(
    sorted.map((q) => q.id),
    ['q-s1-1', 'q-s1-2', 'q-s2-1', 'q-s2-2']
  );
  // Input array must remain untouched
  assert.deepEqual(
    input.map((q) => q.id),
    ['q-s2-1', 'q-s1-2', 'q-s1-1', 'q-s2-2']
  );
  // Options stay in exact original order unless shuffleMultipleChoiceOptions is explicitly called
  assert.deepEqual(
    sorted[0].options?.map((o) => o.key),
    ['A', 'B', 'C', 'D']
  );
  assert.equal(sorted[0].correctOption, 'B');
});

test('shuffleMultipleChoiceOptions remaps correctOption accurately only when explicitly invoked', () => {
  const orig = makeQuestion('q-opt', { correctOption: 'B' });
  const shuffled = shuffleMultipleChoiceOptions(orig, () => 0.1);
  const newCorrectOpt = shuffled.options?.find((o) => o.key === shuffled.correctOption);
  assert.equal(newCorrectOpt?.text, 'Phương án 2');
  // Original question object remains unmutated
  assert.equal(orig.correctOption, 'B');
});

test('sortQuestionsOriginalOrder keeps separate documents grouped sequentially without interleaving Câu 1s', () => {
  const interleaved = [
    makeQuestion('q-b7-0', { documentId: 'doc-b7', orderNumber: 1, createdAt: '2026-12-12T12:17:00Z' }),
    makeQuestion('q-b6-0', { documentId: 'doc-b6', orderNumber: 1, createdAt: '2026-12-12T12:16:00Z' }),
    makeQuestion('q-b7-1', { documentId: 'doc-b7', orderNumber: 2, createdAt: '2026-12-12T12:17:00Z' }),
    makeQuestion('q-b6-1', { documentId: 'doc-b6', orderNumber: 2, createdAt: '2026-12-12T12:16:00Z' }),
  ];

  const sorted = sortQuestionsOriginalOrder(interleaved);
  assert.deepEqual(
    sorted.map((q) => q.id),
    ['q-b6-0', 'q-b6-1', 'q-b7-0', 'q-b7-1']
  );
});
