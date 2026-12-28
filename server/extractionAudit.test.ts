import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditExtractionBatch,
  countIndependentSourceQuestions,
  crossVerifyDraftItems,
  deduplicateAndOrderDraftItems,
  extractDocumentAnswerKeyMap,
  parseQuestionsDeterministically,
  scanSourceQuestionInventory,
} from './extractionAudit';
import type { ExtractionDraftItem } from '../src/types/index';

test('scanSourceQuestionInventory detects black underlines and flags multiple marked options', () => {
  const source = `
--- Trang 1 ---
Câu 1: Chọn đáp án đúng?
A. Sai
[[GẠCH_CHÂN:B. Đúng]]
C. Sai
D. Sai

Câu 2: Câu bị đánh dấu trùng?
[[GẠCH_CHÂN:A. Một]]
[[CHỮ_ĐỎ:C. Hai]]
D. Bốn
  `;

  const inv = scanSourceQuestionInventory(source);
  assert.equal(inv.expectedSourceCount, 2);
  assert.deepEqual(inv.blocksByNumber.get(1)?.markedOptions, ['B']);
  assert.deepEqual(inv.blocksByNumber.get(2)?.markedOptions, ['A', 'C']);
});

test('crossVerifyDraftItems catches AI mismatch against document markings and blocks unanswered items', () => {
  const source = `
--- Trang 1 ---
Câu 1: Đáp án thật là B?
A. Sai
[[GẠCH_CHÂN:B. Đúng]]
C. Sai
D. Sai
Câu 2: Không có dấu đánh dấu nào?
A. Một
B. Hai
C. Ba
D. Bốn
  `;
  const { blocksByNumber } = scanSourceQuestionInventory(source);

  const rawDrafts: ExtractionDraftItem[] = [
    {
      tempId: 'd1',
      orderNumber: 1,
      type: 'multiple_choice',
      prompt: 'Câu 1: Đáp án thật là B?',
      options: [
        { key: 'A', text: 'Sai' },
        { key: 'B', text: 'Đúng' },
        { key: 'C', text: 'Sai' },
        { key: 'D', text: 'Sai' },
      ],
      correctOption: 'A', // AI mistakenly returned A even though B is underlined!
      reviewStatus: 'identified',
      needsReview: false,
    },
    {
      tempId: 'd2',
      orderNumber: 2,
      type: 'multiple_choice',
      prompt: 'Câu 2: Không có dấu đánh dấu nào?',
      options: [
        { key: 'A', text: 'Một' },
        { key: 'B', text: 'Hai' },
        { key: 'C', text: 'Ba' },
        { key: 'D', text: 'Bốn' },
      ],
      correctOption: null,
      reviewStatus: 'unanswered',
      needsReview: true,
    },
  ];

  const verified = crossVerifyDraftItems(rawDrafts, blocksByNumber);
  assert.equal(verified[0].reviewStatus, 'needs_review');
  assert.equal(verified[0].needsReview, true);
  assert.ok(verified[0].reviewReason?.includes('B'));
  assert.ok(verified[0].sourceExcerpt?.includes('[[GẠCH_CHÂN:B. Đúng]]'));

  assert.equal(verified[1].reviewStatus, 'unanswered');
  assert.equal(verified[1].needsReview, true);
});

test('deduplicateAndOrderDraftItems removes cross-page duplicates and auditExtractionBatch detects missing numbers & blocks publish', () => {
  const items: ExtractionDraftItem[] = [
    {
      tempId: '1',
      orderNumber: 1,
      type: 'multiple_choice',
      prompt: 'Câu 1: A?',
      options: [
        { key: 'A', text: '1' },
        { key: 'B', text: '2' },
        { key: 'C', text: '3' },
        { key: 'D', text: '4' },
      ],
      correctOption: 'A',
      reviewStatus: 'identified',
      needsReview: false,
    },
    {
      tempId: '1-dup',
      orderNumber: 1,
      type: 'multiple_choice',
      prompt: 'Câu 1: A?',
      options: [
        { key: 'A', text: '1' },
        { key: 'B', text: '2' },
        { key: 'C', text: '3' },
        { key: 'D', text: '4' },
      ],
      correctOption: 'A',
      reviewStatus: 'identified',
      needsReview: false,
    },
    {
      tempId: '3',
      orderNumber: 3,
      type: 'short_answer',
      prompt: 'Câu 3: Kết quả?',
      acceptedAnswers: [],
      reviewStatus: 'unanswered',
      needsReview: true,
    },
  ];

  const deduped = deduplicateAndOrderDraftItems(items);
  assert.equal(deduped.length, 2);

  const report = auditExtractionBatch(deduped, 3);
  assert.equal(report.extractedCount, 2);
  assert.deepEqual(report.missingNumbers, [2]);
  assert.equal(report.statusCounts.unanswered, 1);
  assert.equal(report.canPublish, false);
  assert.ok(report.blockingReasons.length >= 1);
});

test('extractDocumentAnswerKeyMap + parseQuestionsDeterministically proactively match partial underlines and bottom answer tables', () => {
  const docText = `
--- Trang 1 ---
Câu 1: Nguyên tố phổ biến nhất trong vỏ Trái Đất?
A. Sắt   B. Nhôm   C. [[GẠCH_CHÂN:Oxi]]   D. Silic

Câu 2: Thủ đô của Pháp là gì?
A. Lyon
B. Marseille
C. Paris
D. Nice

Câu 3: Số nghiệm của x^2 - 4 = 0 là?
Đáp án: 2

BẢNG ĐÁP ÁN
Câu | 1 | 2
Đáp án | C | C
  `;

  const keyMap = extractDocumentAnswerKeyMap(docText);
  assert.equal(keyMap.get(2)?.mcOption, 'C');

  const inv = scanSourceQuestionInventory(docText);
  assert.deepEqual(inv.blocksByNumber.get(1)?.markedOptions, ['C']);

  const parsed = parseQuestionsDeterministically(docText, 'Trang 1', inv.answerKeyByNumber);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].correctOption, 'C');
  assert.equal(parsed[0].reviewStatus, 'identified');
  assert.equal(parsed[1].correctOption, 'C');
  assert.equal(parsed[1].reviewStatus, 'identified');
  assert.deepEqual(parsed[2].acceptedAnswers, ['2']);
  assert.equal(parsed[2].reviewStatus, 'identified');
});

test('countIndependentSourceQuestions + auditExtractionBatch enforce count integrity and allow explicit admin override', () => {
  const lines: string[] = ['--- Trang 1 ---'];
  for (let i = 1; i <= 60; i++) {
    lines.push(`Câu ${i}: Nội dung câu hỏi số ${i}?`);
    lines.push('[[GẠCH_CHÂN:A. Đáp án A]]');
    lines.push('B. Sai B');
    lines.push('C. Sai C');
    lines.push('D. Sai D');
  }
  const source = lines.join('\n');
  const independent = countIndependentSourceQuestions(source);
  assert.equal(independent.count, 60);

  const inv = scanSourceQuestionInventory(source);
  assert.equal(inv.expectedSourceCount, 60);

  const parsed = parseQuestionsDeterministically(source, 'Trang 1', inv.answerKeyByNumber);
  assert.equal(parsed.length, 60);

  // Simulate missing 1 question (59 out of 60): must block publish by default
  const droppedOne = parsed.slice(0, 59);
  const blockedReport = auditExtractionBatch(droppedOne, inv.expectedSourceCount);
  assert.equal(blockedReport.expectedSourceCount, 60);
  assert.equal(blockedReport.extractedCount, 59);
  assert.equal(blockedReport.completeAnswersCount, 59);
  assert.equal(blockedReport.canPublish, false);
  assert.ok(blockedReport.blockingReasons.some((r) => r.includes('60')));

  // With explicit Admin override (all 59 resolved), publish is allowed
  const overriddenReport = auditExtractionBatch(droppedOne, inv.expectedSourceCount, {
    allowMissingOverride: true,
  });
  assert.equal(overriddenReport.canPublish, true);
});

test('108-question outline with tables, [Câu N], short prompt, and Bài N exercise extracts 108/108 without drops', () => {
  const lines: string[] = ['--- Trang 1 ---'];
  for (let i = 1; i <= 108; i++) {
    if (i === 7) {
      lines.push(`| NB | Câu 7 | Câu hỏi đặt trong cột bảng có mức độ ở cột đầu? |`);
      lines.push(`[[GẠCH_CHÂN:A. Đúng 7]] | B. Sai 7 | C. Sai 7b | D. Sai 7c`);
      continue;
    }
    if (i === 8) {
      lines.push(`[Câu 8] Câu hỏi bọc dấu ngoặc vuông đầu dòng?`);
      lines.push(`A. Sai 8`);
      lines.push(`[[CHỮ_ĐỎ:B. Đúng 8]]`);
      lines.push(`C. Sai 8c`);
      lines.push(`D. Sai 8d`);
      continue;
    }
    if (i === 12) {
      lines.push(`Bài 12. Nội dung câu bài tập đánh nhãn Bài nhưng có A B C D đi kèm?`);
      lines.push(`A. Sai 12`);
      lines.push(`B. Sai 12b`);
      lines.push(`[[GẠCH_CHÂN:C. Đúng 12]]`);
      lines.push(`D. Sai 12d`);
      continue;
    }
    if (i === 48) {
      // Short prompt (< 6 chars after marker), e.g., short math expression
      lines.push(`Câu 48: x=?`);
      lines.push(`Đáp án: 5`);
      continue;
    }
    lines.push(`Câu ${i}: Nội dung câu hỏi số ${i} trong đề cương 10B4?`);
    lines.push(`[[GẠCH_CHÂN:A. Đáp án ${i}A]]`);
    lines.push(`B. Sai ${i}B`);
    lines.push(`C. Sai ${i}C`);
    lines.push(`D. Sai ${i}D`);
    if (i === 54) {
      lines.push('--- Trang 2 ---');
    }
  }

  const text = lines.join('\n');
  const inv = scanSourceQuestionInventory(text);
  const raw = parseQuestionsDeterministically(text, 'Trang 1', inv.answerKeyByNumber, '108.docx');
  const verified = crossVerifyDraftItems(raw, inv.blocksByScopedKey, inv.answerKeyByScopedKey, '108.docx');
  const deduped = deduplicateAndOrderDraftItems(verified);
  const report = auditExtractionBatch(deduped, inv.expectedSourceCount);

  assert.equal(inv.expectedSourceCount, 108);
  assert.equal(deduped.length, 108);
  assert.equal(report.completeAnswersCount, 108);
  assert.equal(report.canPublish, true);
});


