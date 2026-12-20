import test from 'node:test';
import assert from 'node:assert/strict';
import type { Question, SavedQuizSession } from '../types/index';
import {
  buildQuickRangePresets,
  describeQuestionPosition,
  getFirstUnansweredPosition,
  getMostRecentSavedSession,
  rehydrateSavedQuizSession,
  removeSavedQuizSession,
  stripLeadingQuestionPrefix,
  upsertSavedQuizSession,
} from './sessionPersistence';

function makeQuestion(id: string, overrides: Partial<Question> = {}): Question {
  return {
    id,
    subjectId: 'sub-su',
    documentId: 'doc-su',
    type: 'multiple_choice',
    prompt: `Câu ${id}: Nội dung câu hỏi ${id}`,
    options: [
      { key: 'A', text: 'Đáp án A' },
      { key: 'B', text: 'Đáp án B' },
      { key: 'C', text: 'Đáp án C' },
      { key: 'D', text: 'Đáp án D' },
    ],
    correctOption: 'A',
    needsReview: false,
    published: true,
    createdAt: '2026-12-15T00:00:00Z',
    updatedAt: '2026-12-15T00:00:00Z',
    ...overrides,
  };
}

test('stripLeadingQuestionPrefix separates original Câu N cleanly without losing question body', () => {
  const res = stripLeadingQuestionPrefix('Câu 85: [TH] Một trong những điểm nổi bật của tư tưởng Hy Lạp cổ đại là');
  assert.equal(res.originalLabelNumber, 85);
  assert.equal(res.body, '[TH] Một trong những điểm nổi bật của tư tưởng Hy Lạp cổ đại là');

  const noPrefix = stripLeadingQuestionPrefix('Nội dung không có nhãn câu ở đầu');
  assert.equal(noPrefix.originalLabelNumber, null);
  assert.equal(noPrefix.body, 'Nội dung không có nhãn câu ở đầu');
});

test('describeQuestionPosition clearly explains mismatched section/orderNumber vs continuous position', () => {
  const q = makeQuestion('q-200', {
    sectionIndex: 2,
    orderNumber: 85,
    prompt: 'Câu 85: [TH] Tư tưởng Hy Lạp cổ đại là?',
  });
  assert.equal(describeQuestionPosition(q, 200), 'Phần 2 · Đề gốc: Câu 85');

  const qSame = makeQuestion('q-5', {
    sectionIndex: 1,
    orderNumber: 5,
    prompt: 'Câu 5: Câu hỏi bình thường?',
  });
  assert.equal(describeQuestionPosition(qSame, 5), '');
});

test('buildQuickRangePresets builds section presets for multi-section docs and 50-item chunks', () => {
  const pool: Question[] = [];
  for (let i = 1; i <= 115; i++) {
    pool.push(makeQuestion(`s1-${i}`, { sectionIndex: 1, orderNumber: i }));
  }
  for (let i = 1; i <= 109; i++) {
    pool.push(makeQuestion(`s2-${i}`, { sectionIndex: 2, orderNumber: i }));
  }
  for (let i = 1; i <= 80; i++) {
    pool.push(makeQuestion(`s3-${i}`, { sectionIndex: 3, orderNumber: i }));
  }

  const presets = buildQuickRangePresets(pool, 50);
  const sections = presets.filter((p) => p.kind === 'section');
  const chunks = presets.filter((p) => p.kind === 'chunk');

  assert.equal(sections.length, 3);
  assert.deepEqual(
    sections.map((s) => [s.start, s.end]),
    [
      [1, 115],
      [116, 224],
      [225, 304],
    ]
  );
  assert.equal(chunks.length, 7);
  assert.equal(chunks[0].start, 1);
  assert.equal(chunks[0].end, 50);
  assert.equal(chunks[6].start, 301);
  assert.equal(chunks[6].end, 304);
});

test('rehydrateSavedQuizSession restores exact currentIndex, displayNumbers, answerStates, and drops deleted questions gracefully', () => {
  const liveQuestions = [
    makeQuestion('q-200', { orderNumber: 85, sectionIndex: 2 }),
    makeQuestion('q-201', { orderNumber: 86, sectionIndex: 2 }),
    makeQuestion('q-203', { orderNumber: 88, sectionIndex: 2 }),
  ];

  const saved: SavedQuizSession = {
    id: 'save-1',
    subjectId: 'sub-su',
    subjectName: 'Lịch sử',
    mode: 'full_outline',
    rangeStart: 200,
    rangeEnd: 203,
    poolTotal: 304,
    questionIds: ['q-200', 'q-201', 'q-deleted', 'q-203'],
    displayNumbers: [200, 201, 202, 203],
    currentIndex: 3,
    elapsedSec: 145,
    answerStates: {
      'q-200': {
        selectedOption: 'A',
        tfSelections: {},
        shortInput: '',
        checkedResult: {
          isCorrect: true,
          studentAnswerText: 'A. Đáp án A',
          correctAnswerText: 'A. Đáp án A',
        },
      },
    },
    answeredLogs: [
      {
        questionId: 'q-200',
        isCorrect: true,
        studentAnswerText: 'A. Đáp án A',
        correctAnswerText: 'A. Đáp án A',
      },
    ],
    updatedAt: '2026-12-19T12:00:00Z',
  };

  const rehydrated = rehydrateSavedQuizSession(saved, liveQuestions);
  assert.ok(rehydrated);
  assert.equal(rehydrated.questions.length, 3);
  assert.deepEqual(rehydrated.displayNumbers, [200, 201, 203]);
  assert.equal(rehydrated.currentIndex, 2); // remapped from index 3 ('q-203') after 'q-deleted' removed
  assert.equal(rehydrated.elapsedSec, 145);
  assert.equal(rehydrated.answeredLogs.length, 1);
  assert.equal(rehydrated.answeredLogs[0].question.id, 'q-200');
  assert.equal(rehydrated.answerStates['q-200']?.selectedOption, 'A');
});

test('upsertSavedQuizSession, getMostRecentSavedSession, and removeSavedQuizSession keep most recent unfinished session', () => {
  let map = upsertSavedQuizSession(
    {},
    {
      id: 's1',
      subjectId: 'sub-su',
      subjectName: 'Lịch sử',
      mode: 'full_outline',
      questionIds: ['q1', 'q2'],
      currentIndex: 1,
      elapsedSec: 20,
      answerStates: {},
      answeredLogs: [
        { questionId: 'q1', isCorrect: true, studentAnswerText: 'A', correctAnswerText: 'A' },
      ],
      updatedAt: '2026-12-19T10:00:00Z',
    }
  );
  map = upsertSavedQuizSession(map, {
    id: 's2',
    subjectId: 'sub-dia',
    subjectName: 'Địa lí',
    mode: 'full_outline',
    questionIds: ['d1'],
    currentIndex: 0,
    elapsedSec: 15,
    answerStates: {},
    answeredLogs: [
      { questionId: 'd1', isCorrect: true, studentAnswerText: 'B', correctAnswerText: 'B' },
    ],
    updatedAt: '2026-12-19T11:00:00Z',
  });

  // 'sub-dia' already answered all 1/1 questions so 'sub-su' should be picked as unfinished
  assert.equal(getMostRecentSavedSession(map)?.subjectId, 'sub-su');

  const cleared = removeSavedQuizSession(map, 'sub-su');
  assert.equal(getMostRecentSavedSession(cleared), null);
});

test('getFirstUnansweredPosition returns the first 1-based unanswered index', () => {
  const pool = [makeQuestion('a'), makeQuestion('b'), makeQuestion('c')];
  assert.equal(
    getFirstUnansweredPosition(pool, {
      a: { attempts: 1 },
      b: { attempts: 2 },
    }),
    3
  );
  assert.equal(
    getFirstUnansweredPosition(pool, {
      a: { attempts: 1 },
      b: { attempts: 1 },
      c: { attempts: 1 },
    }),
    null
  );
});
