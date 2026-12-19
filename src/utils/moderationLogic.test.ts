import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyDraftModeration, summarizeDraftModeration } from './moderationLogic';
import type { ExtractionDraftItem, ExtractionIntegrityReport } from '../types/index';

function baseItem(overrides: Partial<ExtractionDraftItem> = {}): ExtractionDraftItem {
  return {
    tempId: 'tmp-1',
    orderNumber: 1,
    type: 'multiple_choice',
    prompt: 'Câu 1: Đơn vị cơ bản của sự sống là gì?',
    options: [
      { key: 'A', text: 'Nguyên tử' },
      { key: 'B', text: 'Tế bào' },
      { key: 'C', text: 'Phân tử' },
      { key: 'D', text: 'Mô' },
    ],
    correctOption: 'B',
    reviewStatus: 'identified',
    needsReview: false,
    ...overrides,
  };
}

test('classifyDraftModeration distinguishes all 6 Vietnamese moderation statuses', () => {
  const verified = classifyDraftModeration(baseItem());
  assert.equal(verified.category, 'verified');
  assert.equal(verified.label, 'Đã xác minh');

  const needsCheck = classifyDraftModeration(
    baseItem({
      tempId: 'tmp-2',
      reviewStatus: 'needs_review',
      needsReview: true,
      issueCategory: 'conflict',
      suspectedConflictReason: 'Có 2 phương án A và B đều được gạch chân.',
    })
  );
  assert.equal(needsCheck.category, 'needs_check');
  assert.equal(needsCheck.label, 'Cần kiểm tra');

  const missingAnswer = classifyDraftModeration(
    baseItem({
      tempId: 'tmp-3',
      type: 'true_false',
      options: undefined,
      correctOption: undefined,
      reviewStatus: 'unanswered',
      needsReview: true,
      statements: [
        { key: 'a', text: 'Ý a', isTrue: true },
        { key: 'b', text: 'Ý b', isTrue: null },
      ],
    })
  );
  assert.equal(missingAnswer.category, 'missing_answer');
  assert.equal(missingAnswer.label, 'Thiếu đáp án');

  const missingContent = classifyDraftModeration(
    baseItem({
      tempId: 'tmp-4',
      options: [
        { key: 'A', text: 'Một' },
        { key: 'B', text: '' },
      ],
      issueCategory: 'missing_options',
      reviewStatus: 'needs_review',
      needsReview: true,
    })
  );
  assert.equal(missingContent.category, 'missing_content');
  assert.equal(missingContent.label, 'Thiếu nội dung');

  const reportWithDuplicate = {
    duplicateRiskItems: [
      {
        tempId: 'tmp-5',
        orderNumber: 5,
        duplicateOfTempId: 'tmp-1',
        reason: 'Nội dung trùng với Câu 1',
      },
    ],
  } as ExtractionIntegrityReport;

  const duplicate = classifyDraftModeration(
    baseItem({ tempId: 'tmp-5', orderNumber: 5 }),
    reportWithDuplicate
  );
  assert.equal(duplicate.category, 'duplicate_question');
  assert.equal(duplicate.label, 'Trùng câu hỏi');

  const unidentified = classifyDraftModeration(
    baseItem({
      tempId: 'tmp-6',
      correctOption: null,
      reviewStatus: 'unanswered',
      needsReview: true,
      answerSource: 'none',
    })
  );
  assert.equal(unidentified.category, 'unidentified_answer');
  assert.equal(unidentified.label, 'Chưa xác định được đáp án');
});

test('summarizeDraftModeration totals match item list count', () => {
  const items: ExtractionDraftItem[] = [
    baseItem({ tempId: '1' }),
    baseItem({ tempId: '2', reviewStatus: 'confirmed', confirmedBy: 'Admin' }),
    baseItem({ tempId: '3', reviewStatus: 'needs_review', needsReview: true, issueCategory: 'conflict' }),
    baseItem({ tempId: '4', correctOption: null, reviewStatus: 'unanswered', needsReview: true }),
    baseItem({ tempId: '5', prompt: 'Câu 5:   ', reviewStatus: 'needs_review', needsReview: true }),
  ];

  const summary = summarizeDraftModeration(items);
  assert.equal(summary.verified, 2);
  assert.equal(summary.needs_check, 1);
  assert.equal(summary.unidentified_answer, 1);
  assert.equal(summary.missing_content, 1);
  assert.equal(
    summary.verified +
      summary.needs_check +
      summary.missing_answer +
      summary.missing_content +
      summary.duplicate_question +
      summary.unidentified_answer,
    5
  );
});
