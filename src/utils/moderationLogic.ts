import type {
  ExtractionDraftItem,
  ExtractionIntegrityReport,
  QuestionModerationCategory,
} from '../types/index';

export interface ModerationStatusMeta {
  category: QuestionModerationCategory;
  label: string;
  detail: string;
  tone: string;
}

export const MODERATION_STATUS_META: Record<
  QuestionModerationCategory,
  { label: string; tone: string }
> = {
  verified: {
    label: 'Đã xác minh',
    tone: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/25',
  },
  needs_check: {
    label: 'Cần kiểm tra',
    tone: 'text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/30',
  },
  missing_answer: {
    label: 'Thiếu đáp án',
    tone: 'text-orange-700 dark:text-orange-300 bg-orange-500/10 border-orange-500/30',
  },
  missing_content: {
    label: 'Thiếu nội dung',
    tone: 'text-rose-700 dark:text-rose-300 bg-rose-500/10 border-rose-500/30',
  },
  duplicate_question: {
    label: 'Trùng câu hỏi',
    tone: 'text-purple-700 dark:text-purple-300 bg-purple-500/10 border-purple-500/30',
  },
  unidentified_answer: {
    label: 'Chưa xác định được đáp án',
    tone: 'text-rose-700 dark:text-rose-300 bg-rose-500/10 border-rose-500/30',
  },
};

function stripLeadingPrefix(prompt: string): string {
  return (prompt || '')
    .replace(/^(?:Câu(?:\s+số)?|Bài|Question|Q)\s*\.?\s*\d+\s*[:.)\-]?\s*/i, '')
    .trim();
}

export function classifyDraftModeration(
  item: ExtractionDraftItem,
  report?: ExtractionIntegrityReport | null
): ModerationStatusMeta {
  const duplicateEntry = report?.duplicateRiskItems?.find(
    (d) => d.tempId === item.tempId
  );
  if (
    item.issueCategory === 'duplicate_risk' ||
    Boolean(duplicateEntry)
  ) {
    return {
      category: 'duplicate_question',
      ...MODERATION_STATUS_META.duplicate_question,
      detail: duplicateEntry?.reason || item.reviewReason || 'Câu hỏi có nội dung trùng lặp.',
    };
  }

  const strippedPrompt = stripLeadingPrefix(item.prompt);
  const hasMissingOrBrokenPrompt =
    !item.prompt.trim() ||
    strippedPrompt.length < 2 ||
    /[\uFFFD]/.test(item.prompt);

  const hasMissingMcOptions =
    item.type === 'multiple_choice' &&
    (!item.options ||
      item.options.filter((o) => o.text.trim().length > 0).length < 2 ||
      item.options.some((o) => !o.text.trim()));

  const hasMissingTfStatements =
    item.type === 'true_false' &&
    (!item.statements ||
      item.statements.length < 2 ||
      item.statements.some((s) => !s.text.trim()));

  if (
    item.issueCategory === 'missing_content' ||
    item.issueCategory === 'missing_options' ||
    item.issueCategory === 'ocr_error' ||
    hasMissingOrBrokenPrompt ||
    hasMissingMcOptions ||
    hasMissingTfStatements
  ) {
    const detail = hasMissingMcOptions
      ? 'Thiếu phương án lựa chọn hoặc phương án bị trống.'
      : hasMissingTfStatements
      ? 'Thiếu nhận định Đúng/Sai.'
      : item.reviewReason || 'Nội dung câu hỏi chưa đầy đủ hoặc có lỗi ký tự.';
    return {
      category: 'missing_content',
      ...MODERATION_STATUS_META.missing_content,
      detail,
    };
  }

  if (item.reviewStatus === 'needs_review' || item.issueCategory === 'conflict') {
    return {
      category: 'needs_check',
      ...MODERATION_STATUS_META.needs_check,
      detail:
        item.suspectedConflictReason ||
        item.reviewReason ||
        'Phát hiện mâu thuẫn dấu đáp án hoặc cần quản trị viên rà soát.',
    };
  }

  const isPartialTrueFalseAnswer =
    item.type === 'true_false' &&
    Boolean(item.statements?.some((s) => s.isTrue !== null)) &&
    Boolean(item.statements?.some((s) => s.isTrue === null));

  const missingMcKey =
    item.type === 'multiple_choice' && !item.correctOption;
  const missingTfKey =
    item.type === 'true_false' &&
    (!item.statements || item.statements.some((s) => s.isTrue === null));
  const missingSaKey =
    item.type === 'short_answer' &&
    (!item.acceptedAnswers || item.acceptedAnswers.length === 0);

  if (
    item.reviewStatus === 'unanswered' ||
    missingMcKey ||
    missingTfKey ||
    missingSaKey ||
    (item.answerOrigin === 'ai_proposed' && !item.confirmedBy)
  ) {
    if (item.aiProposedAnswer && !item.confirmedBy) {
      return {
        category: 'needs_check',
        ...MODERATION_STATUS_META.needs_check,
        detail: `AI gợi ý tham khảo (${item.aiProposedAnswer}) — quản trị viên cần xác nhận trước khi xuất bản.`,
      };
    }
    if (isPartialTrueFalseAnswer || (item.answerSource && item.answerSource !== 'none')) {
      return {
        category: 'missing_answer',
        ...MODERATION_STATUS_META.missing_answer,
        detail:
          item.reviewReason ||
          'Thiếu đáp án đầy đủ cho tất cả ý/câu hỏi.',
      };
    }
    return {
      category: 'unidentified_answer',
      ...MODERATION_STATUS_META.unidentified_answer,
      detail:
        item.reviewReason ||
        'Chưa tìm thấy đáp án đúng từ tài liệu gốc.',
    };
  }

  if (item.reviewStatus === 'confirmed' || item.reviewStatus === 'published' || item.reviewStatus === 'identified') {
    return {
      category: 'verified',
      ...MODERATION_STATUS_META.verified,
      detail:
        item.reviewStatus === 'confirmed'
          ? `Đã duyệt${item.confirmedBy ? ` bởi ${item.confirmedBy}` : ''}`
          : item.markingEvidence || 'Đã đối chiếu đầy đủ nội dung và đáp án.',
    };
  }

  return {
    category: 'needs_check',
    ...MODERATION_STATUS_META.needs_check,
    detail: item.reviewReason || 'Cần kiểm tra trước khi xuất bản.',
  };
}

export function summarizeDraftModeration(
  items: ExtractionDraftItem[],
  report?: ExtractionIntegrityReport | null
): Record<QuestionModerationCategory, number> {
  const counts: Record<QuestionModerationCategory, number> = {
    verified: 0,
    needs_check: 0,
    missing_answer: 0,
    missing_content: 0,
    duplicate_question: 0,
    unidentified_answer: 0,
  };
  for (const item of items) {
    const res = classifyDraftModeration(item, report);
    counts[res.category] += 1;
  }
  return counts;
}
