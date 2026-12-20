import { GoogleGenAI, Type } from '@google/genai';
import type { ExtractionDraftItem, OptionKey, QuestionExplanation } from '../src/types/index';
import {
  splitPdfChunkIntoSinglePages,
  type PdfChunk,
  type TextChunk,
} from './docParser.ts';
import {
  extractLeadingQuestionNumber,
  normalizeShortAnswerCandidates,
  parseQuestionsDeterministically,
  type DiscoveredAnswerEntry,
} from './extractionAudit.ts';
import {
  assertFreeTierModelOnly,
  buildBudgetStatusSnapshot,
  canConsumeAiCall,
  FREE_TIER_MODEL,
  isQuotaOrRateError,
} from './aiBudget.ts';
import { getAiBudgetPersistedState, saveAiBudgetPersistedState } from './store.ts';
import type { AiBudgetStatus } from '../src/types/index';

const recentAiCallTimestamps: number[] = [];

export function isGeminiKeyConfigured(): boolean {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

export function getAiBudgetStatus(): AiBudgetStatus {
  const now = new Date();
  const windowStart = now.getTime() - 60_000;
  while (recentAiCallTimestamps.length > 0 && recentAiCallTimestamps[0] < windowStart) {
    recentAiCallTimestamps.shift();
  }
  return buildBudgetStatusSnapshot({
    state: getAiBudgetPersistedState(),
    recentCallTimestamps: recentAiCallTimestamps,
    geminiConfigured: isGeminiKeyConfigured(),
    now,
  });
}

export function recordZeroCostLocalOperation(count = 1): void {
  saveAiBudgetPersistedState((prev) => ({
    ...prev,
    zeroCostLocalOpsToday: prev.zeroCostLocalOpsToday + count,
  }));
}

export function recordCachedExplanationHit(): void {
  saveAiBudgetPersistedState((prev) => ({
    ...prev,
    cachedHitsToday: prev.cachedHitsToday + 1,
  }));
}

async function runGuardedFreeTierGemini<T>(fn: (ai: GoogleGenAI, model: string) => Promise<T>): Promise<T> {
  const now = new Date();
  const windowStart = now.getTime() - 60_000;
  while (recentAiCallTimestamps.length > 0 && recentAiCallTimestamps[0] < windowStart) {
    recentAiCallTimestamps.shift();
  }

  const check = canConsumeAiCall({
    state: getAiBudgetPersistedState(),
    recentCallTimestamps: recentAiCallTimestamps,
    geminiConfigured: isGeminiKeyConfigured(),
    now,
  });
  if (!check.allowed) {
    throw new Error(check.reason || 'Chức năng AI đang tạm dừng để bảo vệ hạn mức Free Tier.');
  }

  const ai = getRequiredGeminiClient();
  const model = assertFreeTierModelOnly(FREE_TIER_MODEL);

  recentAiCallTimestamps.push(Date.now());
  saveAiBudgetPersistedState((prev) => ({
    ...prev,
    callsToday: prev.callsToday + 1,
  }));

  try {
    return await fn(ai, model);
  } catch (err) {
    if (isQuotaOrRateError(err)) {
      // Hết hạn mức hoặc chạm giới hạn tốc độ Free Tier -> tự động tạm dừng, KHÔNG retry vòng lặp
      const cooldownUntil = new Date(Date.now() + 15 * 60_000).toISOString();
      saveAiBudgetPersistedState((prev) => ({
        ...prev,
        quotaExhausted: true,
        quotaPausedReason:
          'Gemini API Free Tier đã hết lượt miễn phí tạm thời (429). AI được tự động tạm nghỉ 15 phút để tránh lỗi và bảo đảm chi phí 0 đồng.',
        quotaCooldownUntil: cooldownUntil,
        lastErrorAt: new Date().toISOString(),
      }));
      throw new Error(
        'Hạn mức Gemini API Free Tier đã tạm hết. Hệ thống tự tạm dừng AI và tiếp tục giữ chi phí 0đ.'
      );
    }
    throw err;
  }
}

function getOptionalGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getRequiredGeminiClient(): GoogleGenAI {
  const client = getOptionalGeminiClient();
  if (!client) {
    throw new Error(
      'Chưa cấu hình GEMINI_API_KEY ở máy chủ. Hệ thống đang chạy chế độ 0 đồng không gọi AI.'
    );
  }
  return client;
}

const EXTRACTION_SYSTEM_INSTRUCTION = `Bạn là chuyên gia số hóa đề cương chính thức của giáo viên (Lớp 10B4 - Trường THPT Hòn Gai).

NGUYÊN TẮC BẤT DI BẤT DỊCH (SAI MỘT CÂU LÀ HỌC SINH HỌC SAI KIẾN THỨC):
1. CHÍNH XÁC NGUYÊN VĂN 100%:
   - Giữ NGUYÊN VĂN từng chữ, số liệu, đơn vị, công thức, ký hiệu, dấu câu, bảng biểu và số thứ tự câu (orderNumber) như trong tài liệu gốc.
   - TUYỆT ĐỐI KHÔNG tự ý viết lại theo lời văn AI, KHÔNG rút gọn, KHÔNG bỏ qua câu dài hay câu khó đọc, KHÔNG tự thêm phương án, KHÔNG gộp hay tách câu trái với bản gốc.
2. NHẬN DIỆN ĐÁP ÁN ĐÚNG – LINH HOẠT NHƯNG CHÍNH XÁC TUYỆT ĐỐI:
   - Chủ động tìm đáp án từ MỌI dấu hiệu hợp lệ của giáo viên trong tài liệu:
     * Nét gạch chân ĐEN hoặc ĐỎ dưới chữ cái (A/B/C/D) hoặc dưới nội dung phương án ([[GẠCH_CHÂN:...]], [[GẠCH_CHÂN_ĐỎ:...]], hoặc đường gạch dưới trong PDF/Ảnh).
     * Chữ tô màu ĐỎ ([[CHỮ_ĐỎ:...]] hoặc màu đỏ trong PDF/Ảnh).
     * Ký hiệu đánh dấu cạnh phương án (*A., ✓ B., [Đúng]) hoặc ghi chú "Đáp án: ...", hoặc bảng đáp án cuối tài liệu nếu được đính kèm gợi ý.
   - TUYỆT ĐỐI KHÔNG nhầm lẫn:
     * KHÔNG coi chữ IN ĐẬM thông thường là đáp án đúng!
     * KHÔNG coi đường kẻ bảng, khung viền, hay khoảng trống điền từ (______) là nét gạch chân đáp án!
     * KHÔNG coi màu tô nền ô bảng (background fill) là chữ màu đỏ!
     * KHÔNG mặc định chọn A khi không có dấu hiệu!
     * KHÔNG dùng kiến thức AI để tự sửa đáp án giáo viên đã đánh dấu!
   - Chỉ khi hoàn toàn không thấy bất kỳ dấu hiệu nào -> đặt "needsReview": true, "correctOption": null.
3. PHÂN LOẠI CHÍNH XÁC 3 DẠNG:
   - "multiple_choice": Trắc nghiệm chọn 1 phương án A, B, C, D.
   - "true_false": Trắc nghiệm Đúng - Sai có các nhận định a, b, c, d.
   - "short_answer": Trả lời ngắn / điền số / tính kết quả.
4. TRANG NGUỒN & ĐỐI CHIẾU:
   - Ghi chính xác "orderNumber" và "sourcePage", kèm "markingEvidence" trung thực.`;

const EXTRACTION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summary: {
      type: Type.STRING,
      description: 'Tóm tắt ngắn số lượng câu đã trích xuất trong phần này.',
    },
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          orderNumber: {
            type: Type.INTEGER,
            nullable: true,
          },
          type: {
            type: Type.STRING,
            description: 'multiple_choice, true_false, hoặc short_answer',
          },
          prompt: {
            type: Type.STRING,
          },
          options: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                key: { type: Type.STRING },
                text: { type: Type.STRING },
              },
              required: ['key', 'text'],
            },
          },
          correctOption: {
            type: Type.STRING,
            nullable: true,
          },
          statements: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                key: { type: Type.STRING },
                text: { type: Type.STRING },
                isTrue: { type: Type.BOOLEAN, nullable: true },
              },
              required: ['key', 'text'],
            },
          },
          acceptedAnswers: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          numericTolerance: {
            type: Type.NUMBER,
            nullable: true,
          },
          sourcePage: {
            type: Type.STRING,
          },
          sourceExcerpt: {
            type: Type.STRING,
            nullable: true,
          },
          markingEvidence: {
            type: Type.STRING,
          },
          needsReview: {
            type: Type.BOOLEAN,
          },
          reviewReason: {
            type: Type.STRING,
            nullable: true,
          },
        },
        required: ['type', 'prompt', 'needsReview', 'markingEvidence'],
      },
    },
  },
  required: ['summary', 'questions'],
};

/**
 * Tự động phục hồi & phân tích JSON kể cả khi AI trả về markdown fence hoặc bị cắt ngang cuối mảng.
 */
export function safeParseJsonQuestions(rawText: string): Array<Record<string, unknown>> {
  let cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  // Thử parse trực tiếp
  try {
    const parsed = JSON.parse(cleaned) as { questions?: unknown } | unknown[];
    if (Array.isArray(parsed)) return parsed as Array<Record<string, unknown>>;
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.questions)) {
      return parsed.questions as Array<Record<string, unknown>>;
    }
  } catch {
    // Tiếp tục thử sửa lỗi JSON nhẹ
  }

  // Thử trích phần {...} hoặc [...]
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const sliced = cleaned.slice(firstBrace, lastBrace + 1).replace(/,\s*([}\]])/g, '$1');
    try {
      const parsed = JSON.parse(sliced) as { questions?: unknown };
      if (parsed && Array.isArray(parsed.questions)) {
        return parsed.questions as Array<Record<string, unknown>>;
      }
    } catch {
      // Thử cứu các object câu hỏi hoàn chỉnh trong trường hợp phản hồi bị cắt giữa chừng
    }
  }

  // Cứu từng object hoàn chỉnh trong mảng "questions": [ ... ]
  const qArrStart = cleaned.indexOf('"questions"');
  const arrBracket = cleaned.indexOf('[', qArrStart >= 0 ? qArrStart : 0);
  if (arrBracket >= 0) {
    const body = cleaned.slice(arrBracket + 1);
    const recovered: Array<Record<string, unknown>> = [];
    let depth = 0;
    let inString = false;
    let escaped = false;
    let objStart = -1;

    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\' && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;

      if (ch === '{') {
        if (depth === 0) objStart = i;
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0 && objStart >= 0) {
          const objSlice = body.slice(objStart, i + 1);
          try {
            const obj = JSON.parse(objSlice) as Record<string, unknown>;
            if (obj && typeof obj.prompt === 'string') {
              recovered.push(obj);
            }
          } catch {
            // Bỏ qua mảnh lỗi
          }
          objStart = -1;
        }
      }
    }

    if (recovered.length > 0) {
      return recovered;
    }
  }

  return [];
}

async function withRetry<T>(fn: () => Promise<T>, retries = 1): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isAuthOrBudgetErr =
        /GEMINI_API_KEY|API_KEY_INVALID|PERMISSION_DENIED|Free Tier|tạm dừng AI|tạm nghỉ|ngưỡng an toàn|429|RESOURCE_EXHAUSTED/i.test(
          msg
        );
      if (isAuthOrBudgetErr || attempt === retries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
    }
  }
  throw lastErr;
}

const ALL_OPTION_KEYS: OptionKey[] = ['A', 'B', 'C', 'D', 'E', 'F'];

function mapRawQuestionsToDrafts(
  rawQuestions: Array<Record<string, unknown>>,
  chunkIndex: number,
  defaultPageLabel: string
): ExtractionDraftItem[] {
  return rawQuestions.map((q, idx) => {
    const qType =
      q.type === 'true_false' || q.type === 'short_answer'
        ? q.type
        : 'multiple_choice';

    const prompt = String(q.prompt ?? '').trim();
    const orderNumber =
      typeof q.orderNumber === 'number' && Number.isFinite(q.orderNumber) && q.orderNumber > 0
        ? Math.round(q.orderNumber)
        : extractLeadingQuestionNumber(prompt);

    const rawOptions = Array.isArray(q.options) ? q.options : [];
    const options =
      qType === 'multiple_choice'
        ? rawOptions.slice(0, 6).map((opt: Record<string, unknown>, oIdx: number) => {
            const rawKey = typeof opt.key === 'string' ? opt.key.trim().toUpperCase() : '';
            const safeKey = ALL_OPTION_KEYS.includes(rawKey as OptionKey)
              ? (rawKey as OptionKey)
              : ALL_OPTION_KEYS[oIdx] || 'A';
            return {
              key: safeKey,
              text: String(opt.text ?? '').trim(),
            };
          })
        : undefined;

    const rawCorrect =
      typeof q.correctOption === 'string' ? q.correctOption.trim().toUpperCase() : null;
    const correctOption: OptionKey | null =
      qType === 'multiple_choice' && rawCorrect && ALL_OPTION_KEYS.includes(rawCorrect as OptionKey)
        ? (rawCorrect as OptionKey)
        : null;

    const rawStatements = Array.isArray(q.statements) ? q.statements : [];
    const statements =
      qType === 'true_false'
        ? rawStatements.slice(0, 4).map((st: Record<string, unknown>, sIdx: number) => ({
            key: (['a', 'b', 'c', 'd'][sIdx] as 'a' | 'b' | 'c' | 'd'),
            text: String(st.text ?? '').trim(),
            isTrue: typeof st.isTrue === 'boolean' ? st.isTrue : null,
          }))
        : undefined;

    const rawAcceptedAnswers =
      qType === 'short_answer' && Array.isArray(q.acceptedAnswers)
        ? q.acceptedAnswers.map((a) => String(a).trim()).filter(Boolean)
        : [];
    const shortNorm =
      qType === 'short_answer' && rawAcceptedAnswers.length > 0
        ? normalizeShortAnswerCandidates(rawAcceptedAnswers[0], prompt)
        : null;
    const acceptedAnswers =
      qType === 'short_answer' && rawAcceptedAnswers.length > 0
        ? Array.from(new Set([...(shortNorm?.acceptedAnswers || []), ...rawAcceptedAnswers]))
        : undefined;

    let needsReview = Boolean(q.needsReview);
    let reviewReason = typeof q.reviewReason === 'string' ? q.reviewReason : undefined;
    let reviewStatus: ExtractionDraftItem['reviewStatus'] = 'identified';

    if (qType === 'multiple_choice' && !correctOption) {
      needsReview = true;
      reviewStatus = 'unanswered';
      reviewReason =
        reviewReason || 'Chưa xác định đáp án đúng từ dấu gạch chân đen/đỏ hoặc chữ tô đỏ.';
    } else if (
      qType === 'true_false' &&
      (!statements || statements.length === 0 || statements.some((s) => s.isTrue === null))
    ) {
      needsReview = true;
      reviewStatus = 'unanswered';
      reviewReason = reviewReason || 'Có nhận định a/b/c/d chưa xác định rõ Đúng hay Sai.';
    } else if (qType === 'short_answer' && (!acceptedAnswers || acceptedAnswers.length === 0)) {
      needsReview = true;
      reviewStatus = 'unanswered';
      reviewReason = reviewReason || 'Chưa xác định đáp án cho câu hỏi trả lời ngắn.';
    } else if (needsReview) {
      reviewStatus = 'needs_review';
    }

    const answerOrigin: ExtractionDraftItem['answerOrigin'] = !needsReview
      ? 'official_doc'
      : 'unverified';

    return {
      tempId: `draft-${Date.now()}-${chunkIndex}-${idx}`,
      orderNumber,
      type: qType,
      prompt,
      options,
      correctOption,
      statements,
      acceptedAnswers,
      acceptedUnit: shortNorm?.acceptedUnit,
      numericTolerance:
        typeof q.numericTolerance === 'number'
          ? q.numericTolerance
          : shortNorm?.numericTolerance,
      sourcePage: q.sourcePage ? String(q.sourcePage) : defaultPageLabel,
      sourceExcerpt: typeof q.sourceExcerpt === 'string' ? q.sourceExcerpt.trim() : undefined,
      markingEvidence: q.markingEvidence ? String(q.markingEvidence) : 'Chưa rõ dấu hiệu',
      answerOrigin,
      answerConfidence: !needsReview ? 'high' : 'low',
      reviewStatus,
      needsReview,
      reviewReason,
    };
  });
}

function buildAnswerKeyHintText(answerKeyByNumber?: Map<number, DiscoveredAnswerEntry>): string {
  if (!answerKeyByNumber || answerKeyByNumber.size === 0) return '';
  const entries = Array.from(answerKeyByNumber.entries())
    .slice(0, 120)
    .map(([num, val]) => {
      if (val.mcOption) return `Câu ${num}:${val.mcOption}`;
      if (val.tfAnswers) return `Câu ${num}:${val.tfAnswers.map((x) => (x ? 'Đ' : 'S')).join('')}`;
      if (val.shortAnswers?.length) return `Câu ${num}:${val.shortAnswers[0]}`;
      return '';
    })
    .filter(Boolean);
  if (entries.length === 0) return '';
  return `\nTHÔNG TIN BẢNG ĐÁP ÁN TÌM THẤY TRONG FILE (dùng để đối chiếu thêm nếu câu hỏi không gạch chân): ${entries.join(', ')}`;
}

export async function extractTextChunkWithGemini(
  chunk: TextChunk,
  context: {
    subjectName: string;
    topicTitle?: string;
    fileName: string;
    totalChunks: number;
    answerKeyByNumber?: Map<number, DiscoveredAnswerEntry>;
  }
): Promise<ExtractionDraftItem[]> {
  const keyHint = buildAnswerKeyHintText(context.answerKeyByNumber);
  const promptHeader = `Môn học: ${context.subjectName}.
Chủ đề/Chương: ${context.topicTitle || 'Chưa chỉ định'}.
Tài liệu: ${context.fileName} (${chunk.label}, tổng ${context.totalChunks} phần).${keyHint}

CHỈ THỊ ĐẶC BIỆT: Trích xuất ĐẦY ĐỦ và NGUYÊN VĂN mọi câu hỏi trong phần này.
- Dấu [[GẠCH_CHÂN:...]] (gạch chân đen/thường), [[GẠCH_CHÂN_ĐỎ:...]], [[CHỮ_ĐỎ:...]] là đáp án được giáo viên đánh dấu.
- Tuyệt đối không bỏ sót câu nào, chủ động tìm đáp án từ gạch chân, chữ đỏ hoặc bảng đáp án trong file.`;

  const rawText = await withRetry(() =>
    runGuardedFreeTierGemini(async (ai, model) => {
      const response = await ai.models.generateContent({
        model,
        contents: `${promptHeader}\n\n=== NỘI DUNG PHẦN ${chunk.index + 1} ===\n${chunk.text}`,
        config: {
          systemInstruction: EXTRACTION_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: EXTRACTION_RESPONSE_SCHEMA,
        },
      });
      return (response.text ?? '').trim();
    })
  );

  if (!rawText) return [];
  const rawQuestions = safeParseJsonQuestions(rawText);
  return mapRawQuestionsToDrafts(rawQuestions, chunk.index, `Trang ${chunk.startPage}`);
}

/**
 * Nguyên tắc CHI PHÍ = 0 KHI UP ĐỀ:
 * Toàn bộ việc đọc, tách câu hỏi, nhận diện đáp án gạch chân/màu/bảng đáp án khi tải đề lên
 * đều chạy bằng thuật toán cục bộ (0 lượt gọi Gemini API, 0đ).
 * AI chỉ được phép gọi khi Quản trị viên chủ động bấm "Nhờ AI đọc trang scan / gợi ý câu chưa rõ"
 * hoặc khi Học sinh bấm giải thích sâu câu sai.
 */
export async function extractTextChunkAdaptively(
  chunk: TextChunk,
  context: {
    subjectName: string;
    topicTitle?: string;
    fileName: string;
    totalChunks: number;
    answerKeyByNumber?: Map<number, DiscoveredAnswerEntry>;
    allowAi?: boolean;
  }
): Promise<{ items: ExtractionDraftItem[]; usedFallback: boolean; note?: string }> {
  const deterministicItems = parseQuestionsDeterministically(
    chunk.text,
    `Trang ${chunk.startPage}`,
    context.answerKeyByNumber,
    context.fileName
  );

  // Mặc định luôn dùng thuật toán cục bộ 0đ khi upload/trích xuất đề cương
  if (!context.allowAi) {
    recordZeroCostLocalOperation(1);
    return {
      items: deterministicItems,
      usedFallback: true,
      note: `Trích xuất thuật toán 0đ cho ${chunk.label} (${deterministicItems.length} câu, 0 lượt AI).`,
    };
  }

  const deterministicResolvedAll =
    deterministicItems.length > 0 && deterministicItems.every((item) => !item.needsReview);

  if (deterministicResolvedAll) {
    recordZeroCostLocalOperation(1);
    return {
      items: deterministicItems,
      usedFallback: true,
      note: `Xử lý cục bộ 0đ cho ${chunk.label} (${deterministicItems.length} câu chuẩn xác, tiết kiệm quota AI).`,
    };
  }

  const budgetCheck = canConsumeAiCall({
    state: getAiBudgetPersistedState(),
    recentCallTimestamps: recentAiCallTimestamps,
    geminiConfigured: isGeminiKeyConfigured(),
  });

  if (!budgetCheck.allowed) {
    if (deterministicItems.length > 0) {
      recordZeroCostLocalOperation(1);
      return {
        items: deterministicItems,
        usedFallback: true,
        note: `Xử lý cục bộ 0đ (${deterministicItems.length} câu) do AI đang tạm nghỉ/ngoại tuyến.`,
      };
    }
    throw new Error(budgetCheck.reason || 'Không thể trích xuất bằng AI vì hạn mức Free Tier đang tạm nghỉ.');
  }

  try {
    const aiItems = await extractTextChunkWithGemini(chunk, context);
    if (aiItems.length === 0 && deterministicItems.length > 0) {
      recordZeroCostLocalOperation(1);
      return {
        items: deterministicItems,
        usedFallback: true,
        note: `AI không trả về câu cho ${chunk.label}, dùng bộ đọc cục bộ 0đ (${deterministicItems.length} câu).`,
      };
    }
    return { items: aiItems, usedFallback: false };
  } catch (err) {
    if (deterministicItems.length > 0) {
      recordZeroCostLocalOperation(1);
      return {
        items: deterministicItems,
        usedFallback: true,
        note: `Tự động chuyển bộ đọc cục bộ 0đ cho ${chunk.label} (${deterministicItems.length} câu).`,
      };
    }
    throw err;
  }
}

const AI_PROPOSAL_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    proposals: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          tempId: { type: Type.STRING },
          proposedAnswer: { type: Type.STRING },
          reason: { type: Type.STRING },
        },
        required: ['tempId', 'proposedAnswer', 'reason'],
      },
    },
  },
  required: ['proposals'],
};

/**
 * Hỗ trợ AI Free Tier (CHỈ chạy khi QTV bấm nút thủ công) cho tối đa 15 câu chưa rõ/nghi vấn.
 * TUYỆT ĐỐI KHÔNG ghi đè teacherOriginalAnswer hoặc tự động chốt đáp án thay QTV — chỉ ghi vào aiProposedAnswer.
 */
export async function proposeAnswersForFlaggedDraftsWithGemini(
  flaggedItems: ExtractionDraftItem[],
  subjectName: string
): Promise<Map<string, { proposedAnswer: string; reason: string }>> {
  const resultMap = new Map<string, { proposedAnswer: string; reason: string }>();
  const batch = flaggedItems.slice(0, 15);
  if (batch.length === 0) return resultMap;

  const serialized = batch
    .map((item) => {
      const opts =
        item.type === 'multiple_choice'
          ? (item.options || []).map((o) => `${o.key}. ${o.text}`).join(' | ')
          : item.type === 'true_false'
          ? (item.statements || []).map((s) => `${s.key}) ${s.text}`).join(' | ')
          : '(Trả lời ngắn)';
      return `ID=${item.tempId}\nĐề: ${item.prompt}\nPhương án: ${opts}\nDấu gốc giáo viên: ${
        item.teacherOriginalAnswer || 'Không có'
      }`;
    })
    .join('\n---\n');

  const rawText = await runGuardedFreeTierGemini(async (ai, model) => {
    const response = await ai.models.generateContent({
      model,
      contents: `Môn học: ${subjectName}. Hãy đề xuất đáp án tham khảo (theo GDPT 2018) cho các câu hỏi sau để Quản trị viên đối chiếu (KHÔNG thay đổi dữ liệu gốc):\n\n${serialized}`,
      config: {
        systemInstruction:
          'Bạn là trợ giảng lớp 10 theo chương trình GDPT 2018. Với trắc nghiệm nhiều lựa chọn trả về đúng 1 chữ cái A/B/C/D/E/F; với Đúng-Sai trả về dạng a-Đ, b-S, c-Đ, d-S; với trả lời ngắn trả về giá trị ngắn gọn kèm đơn vị nếu có và giải thích ngắn 1 câu. Không tự bịa đề mới.',
        responseMimeType: 'application/json',
        responseSchema: AI_PROPOSAL_SCHEMA,
      },
    });
    return (response.text ?? '').trim();
  });

  if (!rawText) return resultMap;
  try {
    const parsed = JSON.parse(rawText) as {
      proposals?: Array<{ tempId?: string; proposedAnswer?: string; reason?: string }>;
    };
    for (const p of parsed.proposals || []) {
      if (p.tempId && p.proposedAnswer) {
        resultMap.set(p.tempId, {
          proposedAnswer: p.proposedAnswer.trim(),
          reason: (p.reason || 'Gợi ý tham khảo từ AI Free Tier').trim(),
        });
      }
    }
  } catch {
    // Ignore parse error safely
  }
  return resultMap;
}

export async function extractBinaryChunkWithGemini(
  chunk:
    | PdfChunk
    | { index: number; label: string; startPage: number; endPage: number; base64Data: string; mimeType: string },
  context: { subjectName: string; topicTitle?: string; fileName: string; totalChunks: number }
): Promise<ExtractionDraftItem[]> {
  const promptText = `Môn học: ${context.subjectName}.
Chủ đề/Chương: ${context.topicTitle || 'Chưa chỉ định'}.
Tài liệu PDF/Ảnh: ${context.fileName} (${chunk.label}, phần ${chunk.index + 1}/${context.totalChunks}).

CHỈ THỊ ĐẶC BIỆT KHI ĐỌC HÌNH ẢNH / PDF:
1. Trích xuất NGUYÊN VĂN từng câu hỏi có trong các trang/ảnh này, giữ đúng số thứ tự (orderNumber) và số trang thực tế (Trang ${chunk.startPage}–${chunk.endPage}).
2. Quan sát thật kỹ MỌI nét gạch chân dưới đáp án (CẢ NÉT GẠCH CHÂN MÀU ĐEN mỏng/đậm lẫn NÉT GẠCH CHÂN MÀU ĐỎ, gạch chân dưới chữ cái A/B/C/D hoặc dưới từ khóa của đáp án) và CHỮ TÔ MÀU ĐỎ.
3. Nếu trong trang có mục Đáp án / Bảng đáp án hoặc ghi chú "Đáp án: ...", hãy đối chiếu để xác định đáp án chuẩn.
4. Không nhầm đường kẻ bảng biểu, chữ in đậm hay dấu gạch dưới "_____" của chỗ trống với nét gạch chân đáp án.
5. Nếu câu nào thực sự không có nét gạch chân, chữ đỏ hay bảng đáp án: đặt "needsReview": true và "correctOption": null.`;

  const rawText = await withRetry(() =>
    runGuardedFreeTierGemini(async (ai, model) => {
      const response = await ai.models.generateContent({
        model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: chunk.mimeType,
                data: chunk.base64Data,
              },
            },
            {
              text: promptText,
            },
          ],
        },
        config: {
          systemInstruction: EXTRACTION_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: EXTRACTION_RESPONSE_SCHEMA,
        },
      });
      return (response.text ?? '').trim();
    })
  );

  if (!rawText) return [];
  const rawQuestions = safeParseJsonQuestions(rawText);
  return mapRawQuestionsToDrafts(rawQuestions, chunk.index, chunk.label);
}

/**
 * Trích xuất PDF/Ảnh thích ứng: nếu phần 4 trang bị quá tải/lỗi/rỗng -> tự tách xuống từng trang đơn lẻ để cố gắng đọc hết thay vì báo lỗi.
 */
export async function extractBinaryChunkAdaptively(
  chunk:
    | PdfChunk
    | { index: number; label: string; startPage: number; endPage: number; base64Data: string; mimeType: string },
  context: { subjectName: string; topicTitle?: string; fileName: string; totalChunks: number }
): Promise<{ items: ExtractionDraftItem[]; warning?: string }> {
  try {
    const items = await extractBinaryChunkWithGemini(chunk, context);
    return { items };
  } catch (err) {
    // Nếu là PDF nhiều trang trong 1 chunk, tự động tách từng trang đơn để xử lý tiếp
    if (chunk.mimeType === 'application/pdf' && chunk.endPage > chunk.startPage) {
      const singlePages = await splitPdfChunkIntoSinglePages(chunk.base64Data, chunk.startPage);
      if (singlePages.length > 1) {
        const collected: ExtractionDraftItem[] = [];
        const failedPages: number[] = [];
        for (const pageChunk of singlePages) {
          try {
            const pageItems = await extractBinaryChunkWithGemini(pageChunk, context);
            collected.push(...pageItems);
          } catch {
            failedPages.push(pageChunk.startPage);
          }
        }
        if (collected.length > 0 || failedPages.length < singlePages.length) {
          return {
            items: collected,
            warning:
              failedPages.length > 0
                ? `Đã tự tách từng trang cho ${chunk.label}; trang ${failedPages.join(', ')} không đọc được tự động.`
                : undefined,
          };
        }
      }
    }
    throw err;
  }
}

const EXPLAIN_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    officialAnswerNote: {
      type: Type.STRING,
      description: 'Xác nhận lại đáp án chính thức theo tài liệu giáo viên cung cấp.',
    },
    teacherConflictWarning: {
      type: Type.STRING,
      nullable: true,
      description:
        'Chỉ điền nếu phát hiện dấu hiệu mâu thuẫn giữa đáp án tài liệu với kiến thức GDPT 2018 để học sinh báo quản trị viên kiểm tra; không được tự ý sửa đáp án.',
    },
    encouragement: {
      type: Type.STRING,
    },
    correctAnswerSummary: {
      type: Type.STRING,
    },
    whyWrong: {
      type: Type.STRING,
    },
    recognitionCue: {
      type: Type.STRING,
    },
    keywords: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    memoryTip: {
      type: Type.STRING,
    },
    commonMistake: {
      type: Type.STRING,
    },
    curriculumReference: {
      type: Type.STRING,
    },
  },
  required: [
    'officialAnswerNote',
    'encouragement',
    'correctAnswerSummary',
    'whyWrong',
    'recognitionCue',
    'keywords',
    'curriculumReference',
  ],
};

export function buildZeroCostWrongAnswerExplanation(params: {
  subjectName: string;
  correctAnswerText: string;
  studentAnswerText: string;
  markingEvidence?: string;
  sourceDocName?: string;
  sourcePage?: string;
}): QuestionExplanation & { encouragement: string; zeroCostFallback: boolean } {
  recordZeroCostLocalOperation(1);
  return {
    officialAnswerNote: `Đáp án chuẩn theo tài liệu giáo viên: ${params.correctAnswerText}${
      params.markingEvidence ? ` (${params.markingEvidence})` : ''
    }.`,
    encouragement:
      'Đọc kỹ lại đáp án gốc từ đề cương để ghi nhớ chính xác nhé — hệ thống đang hiển thị bản đối chiếu cục bộ 0đ.',
    correctAnswerSummary: params.correctAnswerText,
    whyWrong: `Bạn đã chọn/nhập "${params.studentAnswerText}", khác với phương án được đánh dấu trong ${
      params.sourceDocName || 'tài liệu giáo viên'
    }.`,
    recognitionCue:
      params.markingEvidence ||
      'Đối chiếu lại câu hỏi gốc và gạch chân các từ khóa quan trọng trong đề cương.',
    keywords: [params.subjectName, params.sourcePage || 'Đề cương gốc'].filter(Boolean),
    memoryTip: 'Thêm ghi chú cá nhân hoặc luyện lại trong Sổ câu sai để thuộc vững đáp án chuẩn.',
    curriculumReference: `${params.sourceDocName || 'Đề cương môn ' + params.subjectName} · ${
      params.sourcePage || 'Trang 1'
    }`,
    zeroCostFallback: true,
  };
}

export async function generateWrongAnswerExplanationWithGemini(params: {
  subjectName: string;
  questionPrompt: string;
  questionType: string;
  correctAnswerText: string;
  studentAnswerText: string;
  sourceDocName?: string;
  markingEvidence?: string;
  sourcePage?: string;
}): Promise<QuestionExplanation & { encouragement: string; cached?: boolean; zeroCostFallback?: boolean }> {
  const budgetCheck = canConsumeAiCall({
    state: getAiBudgetPersistedState(),
    recentCallTimestamps: recentAiCallTimestamps,
    geminiConfigured: isGeminiKeyConfigured(),
  });
  if (!budgetCheck.allowed) {
    return buildZeroCostWrongAnswerExplanation(params);
  }

  const prompt = `Học sinh lớp 10B4 (Trường THPT Hòn Gai) vừa trả lời chưa đúng một câu hỏi môn ${params.subjectName}.
NGUYÊN TẮC BẮT BUỘC:
1. Phân biệt rạch ròi giữa:
   - Đáp án chính thức được giáo viên đánh dấu trong tài liệu ("officialAnswerNote").
   - Kiến thức và phương pháp giải theo Chương trình GDPT 2018.
2. TUYỆT ĐỐI KHÔNG tự thay đổi đáp án chính thức của bộ đề.
3. Nếu nhận thấy đáp án trong tài liệu có dấu hiệu mâu thuẫn chuyên môn với GDPT 2018, hãy ghi cảnh báo lịch sự vào "teacherConflictWarning" để học sinh bấm nút "Báo lỗi cho quản trị viên kiểm tra", vẫn tôn trọng đáp án bộ đề gốc.

- Dạng câu hỏi: ${params.questionType}
- Đề bài: ${params.questionPrompt}
- Nguồn tài liệu giáo viên: ${params.sourceDocName || 'Đề cương môn học'}
- Đáp án chính thức theo bộ đề: ${params.correctAnswerText}
- Câu trả lời học sinh đã chọn/nhập: ${params.studentAnswerText}`;

  try {
    const text = await runGuardedFreeTierGemini(async (ai, model) => {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction:
            'Bạn là trợ giảng tận tâm cho học sinh lớp 10 theo Chương trình GDPT 2018. Giải thích súc tích, dễ hiểu, phân biệt rõ đáp án tài liệu giáo viên và kiến thức chuyên môn.',
          responseMimeType: 'application/json',
          responseSchema: EXPLAIN_RESPONSE_SCHEMA,
        },
      });
      return (response.text ?? '').trim();
    });

    if (!text) {
      return buildZeroCostWrongAnswerExplanation(params);
    }

    return JSON.parse(text);
  } catch {
    return buildZeroCostWrongAnswerExplanation(params);
  }
}

