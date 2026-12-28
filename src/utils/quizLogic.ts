import type {
  Question,
  QuestionAttemptStats,
  TrueFalseStatement,
} from '../types/index';

/**
 * Chuẩn hóa câu trả lời ngắn để so sánh linh hoạt:
 * - Xóa khoảng trắng thừa hai đầu và rút gọn khoảng trắng liên tiếp
 * - Chuẩn hóa Unicode NFC
 * - Hỗ trợ bỏ tiền tố kiểu "x =", "đáp án:", "kết quả:"
 * - Đổi dấu phẩy thập phân thành dấu chấm nếu là số
 */
export function normalizeShortAnswer(raw: string): string {
  let s = (raw || '')
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

  // Loại bỏ tiền tố phổ biến học sinh hay gõ kèm
  s = s.replace(/^(đáp án|kết quả|kq|trả lời|answer)\s*[:=]\s*/i, '').trim();

  // Nếu có dạng "x = 5" hoặc "v = 12,5 m/s", thử chuẩn hóa dấu phẩy số học
  // Đổi dấu phẩy giữa 2 chữ số thành dấu chấm: 12,5 -> 12.5
  s = s.replace(/(\d),(\d)/g, '$1.$2');

  return s;
}

function parseNumericWithUnit(normalized: string): { value: number; unit: string } | null {
  const withoutVar = normalized.replace(/^[a-z]\s*=\s*/i, '').trim();
  const fractionMatch = withoutVar.match(
    /^(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)(?:\s+([a-z°%µμ²³/\^0-9·.*-]+))?$/i
  );
  if (fractionMatch) {
    const num = Number(fractionMatch[1]);
    const den = Number(fractionMatch[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && den !== 0) {
      return {
        value: num / den,
        unit: (fractionMatch[3] || '').toLowerCase().trim(),
      };
    }
  }

  const numUnitMatch = withoutVar.match(
    /^(-?\d+(?:\.\d+)?)(?:\s*(?:°c|°f|°|%|[a-zµμ][a-z0-9°µμ²³/\^·.*-]*))?$/i
  );
  if (!numUnitMatch) return null;

  const numPart = numUnitMatch[1];
  const val = Number(numPart);
  if (!Number.isFinite(val)) return null;
  const unit = withoutVar.slice(numPart.length).trim().toLowerCase().replace(/\s+/g, '');
  return { value: val, unit };
}

/**
 * Thử trích xuất giá trị số thuần túy nếu câu trả lời là số hoặc có đơn vị kèm theo ở cuối.
 */
export function parseNumericValue(normalized: string): number | null {
  const parsed = parseNumericWithUnit(normalized);
  return parsed ? parsed.value : null;
}

/**
 * Đánh giá câu trả lời ngắn của học sinh so với danh sách đáp án chấp nhận (có hỗ trợ đơn vị & sai số).
 */
export function evaluateShortAnswer(
  userInput: string,
  acceptedAnswers: string[],
  numericTolerance = 0.01
): boolean {
  const normUser = normalizeShortAnswer(userInput);
  if (!normUser || acceptedAnswers.length === 0) return false;

  const userWithoutVar = normUser.replace(/^[a-z]\s*=\s*/i, '').trim();
  const userParsed = parseNumericWithUnit(normUser);

  const expectedUnits = new Set<string>();
  for (const ans of acceptedAnswers) {
    const p = parseNumericWithUnit(normalizeShortAnswer(ans));
    if (p?.unit) expectedUnits.add(p.unit);
  }
  if (userParsed?.unit && expectedUnits.size > 0 && !expectedUnits.has(userParsed.unit)) {
    return false;
  }

  for (const ans of acceptedAnswers) {
    const normAns = normalizeShortAnswer(ans);
    if (!normAns) continue;

    if (normUser === normAns || userWithoutVar === normAns) {
      return true;
    }

    const ansWithoutVar = normAns.replace(/^[a-z]\s*=\s*/i, '').trim();
    if (userWithoutVar === ansWithoutVar) {
      return true;
    }

    if (userParsed !== null) {
      const ansParsed = parseNumericWithUnit(normAns);
      if (ansParsed !== null && Math.abs(userParsed.value - ansParsed.value) <= numericTolerance) {
        // Nếu cả 2 bên đều ghi đơn vị -> đơn vị phải khớp nhau; nếu 1 bên bỏ trống đơn vị -> vẫn chấp nhận
        if (!userParsed.unit || !ansParsed.unit || userParsed.unit === ansParsed.unit) {
          return true;
        }
      }
    }
  }

  return false;
}

/**
 * Đánh giá câu hỏi Đúng - Sai (4 nhận định a, b, c, d theo chương trình GDPT 2018).
 */
export function evaluateTrueFalse(
  userSelections: Partial<Record<'a' | 'b' | 'c' | 'd', boolean | null>>,
  statements: TrueFalseStatement[]
): {
  allCorrect: boolean;
  correctCount: number;
  totalCheckable: number;
} {
  let correctCount = 0;
  let totalCheckable = 0;

  for (const st of statements) {
    if (st.isTrue === null) continue;
    totalCheckable += 1;
    if (userSelections[st.key] === st.isTrue) {
      correctCount += 1;
    }
  }

  return {
    allCorrect: totalCheckable > 0 && correctCount === totalCheckable,
    correctCount,
    totalCheckable,
  };
}

function extractTrailingNumericId(id: string): number | null {
  const m = id.match(/-(\d+)$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

/**
 * Sắp xếp danh sách câu hỏi đúng theo thứ tự đề cương gốc (không đột biến mảng đầu vào).
 * Khi gộp nhiều tài liệu trong cùng môn học, giữ trọn vẹn từng tài liệu theo trình tự tạo rồi mới xếp Câu 1..N bên trong.
 */
export function sortQuestionsOriginalOrder(questions: Question[]): Question[] {
  const docEarliestCreated = new Map<string, string>();
  for (const q of questions) {
    if (!q.documentId) continue;
    const prev = docEarliestCreated.get(q.documentId);
    const cur = q.createdAt || '';
    if (prev === undefined || (cur && (!prev || cur < prev))) {
      docEarliestCreated.set(q.documentId, cur);
    }
  }

  return questions
    .map((q, idx) => ({ q, idx }))
    .sort((a, b) => {
      const docA = a.q.documentId || '';
      const docB = b.q.documentId || '';
      if (docA !== docB) {
        const docTimeA = (docA ? docEarliestCreated.get(docA) : a.q.createdAt) || '';
        const docTimeB = (docB ? docEarliestCreated.get(docB) : b.q.createdAt) || '';
        const docTimeCmp = docTimeA.localeCompare(docTimeB);
        if (docTimeCmp !== 0) return docTimeCmp;
        return docA.localeCompare(docB);
      }

      const secA = a.q.sectionIndex ?? 1;
      const secB = b.q.sectionIndex ?? 1;
      if (secA !== secB) return secA - secB;

      const sortA = a.q.sortIndex ?? a.q.orderNumber ?? Number.MAX_SAFE_INTEGER;
      const sortB = b.q.sortIndex ?? b.q.orderNumber ?? Number.MAX_SAFE_INTEGER;
      if (sortA !== sortB) return sortA - sortB;

      const ordA = a.q.orderNumber ?? Number.MAX_SAFE_INTEGER;
      const ordB = b.q.orderNumber ?? Number.MAX_SAFE_INTEGER;
      if (ordA !== ordB) return ordA - ordB;

      const numIdA = extractTrailingNumericId(a.q.id);
      const numIdB = extractTrailingNumericId(b.q.id);
      if (numIdA !== null && numIdB !== null && numIdA !== numIdB) {
        return numIdA - numIdB;
      }

      const createdCmp = (a.q.createdAt || '').localeCompare(b.q.createdAt || '');
      if (createdCmp !== 0) return createdCmp;

      const idCmp = a.q.id.localeCompare(b.q.id);
      if (idCmp !== 0) return idCmp;

      return a.idx - b.idx;
    })
    .map((entry) => entry.q);
}

/**
 * Xáo trộn mảng theo thuật toán Fisher-Yates (không đột biến mảng gốc).
 */
export function shuffleArray<T>(items: T[], rng: () => number = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Đảo thứ tự đáp án A/B/C/D nhưng vẫn giữ đúng ánh xạ đáp án chính xác.
 */
export function shuffleMultipleChoiceOptions(
  question: Question,
  rng: () => number = Math.random
): Question {
  if (
    question.type !== 'multiple_choice' ||
    !question.options ||
    question.options.length < 2
  ) {
    return question;
  }

  const keys: Array<'A' | 'B' | 'C' | 'D' | 'E' | 'F'> = ['A', 'B', 'C', 'D', 'E', 'F'];
  const tagged = question.options.map((opt) => ({
    text: opt.text,
    isCorrect: opt.key === question.correctOption,
  }));

  const shuffled = shuffleArray(tagged, rng);
  let newCorrect: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | null = null;
  let correctText = '';
  const newOptions = shuffled.map((item, idx) => {
    const k = keys[idx] ?? 'A';
    if (item.isCorrect) {
      newCorrect = k;
      correctText = item.text;
    }
    return { key: k, text: item.text };
  });

  const resolvedCorrect = question.correctOption ? newCorrect : null;
  let updatedExplanation = question.explanation;
  if (question.explanation && resolvedCorrect && correctText) {
    const origKey = question.correctOption;
    const origFull = origKey ? `${origKey}. ${correctText}` : correctText;
    const newFull = `${resolvedCorrect}. ${correctText}`;

    const syncText = (text?: string): string | undefined => {
      if (!text) return text;
      let next = origFull && origKey !== resolvedCorrect
        ? text.split(origFull).join(newFull)
        : text;
      if (origKey && origKey !== resolvedCorrect) {
        next = next.replace(
          new RegExp(`^Dấu hiệu gốc:\\s*${origKey}\\s+`, 'u'),
          'Dấu hiệu trong đề gốc: '
        );
      }
      return next;
    };

    updatedExplanation = {
      ...question.explanation,
      correctAnswerSummary: newFull,
      officialAnswerNote:
        origKey && origKey !== resolvedCorrect
          ? `Đáp án đúng là ${newFull} (vị trí gốc trong đề: ${question.teacherOriginalAnswer || origKey}).`
          : question.explanation.officialAnswerNote,
      recognitionCue: syncText(question.explanation.recognitionCue) || question.explanation.recognitionCue,
    };
  }

  return {
    ...question,
    options: newOptions,
    correctOption: resolvedCorrect,
    explanation: updatedExplanation,
  };
}

/**
 * Tính toán trạng thái lặp lại ngắt quãng (Spaced Repetition) sau mỗi lượt trả lời.
 */
export function computeNextReviewStats(
  prev: QuestionAttemptStats | undefined,
  question: Question,
  isCorrect: boolean,
  nowMs: number = Date.now()
): QuestionAttemptStats {
  const attempts = (prev?.attempts ?? 0) + 1;
  const wrongCount = (prev?.wrongCount ?? 0) + (isCorrect ? 0 : 1);
  const correctStreak = isCorrect ? (prev?.correctStreak ?? 0) + 1 : 0;

  // Khoảng thời gian ôn lại: sai -> 10 phút; đúng liên tiếp -> 1 ngày, 3 ngày, 7 ngày, 14 ngày
  const intervalHours = isCorrect
    ? [24, 72, 168, 336][Math.min(correctStreak - 1, 3)] ?? 24
    : 0.16; // ~10 phút

  const nextReviewAt = new Date(nowMs + intervalHours * 3600 * 1000).toISOString();

  return {
    questionId: question.id,
    subjectId: question.subjectId,
    topicId: question.topicId,
    attempts,
    wrongCount,
    correctStreak,
    lastAttemptAt: new Date(nowMs).toISOString(),
    lastResult: isCorrect ? 'correct' : 'wrong',
    nextReviewAt,
  };
}

/**
 * Thuật toán ôn tập thông minh:
 * 1. Ưu tiên câu thường làm sai hoặc lượt gần nhất sai
 * 2. Tiếp theo là câu đến hạn ôn lại (Spaced Repetition)
 * 3. Tiếp theo là câu chưa từng làm
 * 4. Xen kẽ câu đã nắm vững để duy trì trí nhớ dài hạn
 */
export function selectSmartReviewQueue(
  questions: Question[],
  statsByQuestion: Record<string, QuestionAttemptStats>,
  limit = 15,
  nowMs: number = Date.now()
): Question[] {
  const published = questions.filter((q) => q.published && !q.needsReview);
  if (published.length === 0) return [];

  const scored = published.map((q) => {
    const stat = statsByQuestion[q.id];
    let priority = 0;

    if (!stat) {
      // Câu chưa học: ưu tiên mức trung bình-cao để mở rộng kiến thức
      priority = 55;
    } else {
      const dueMs = new Date(stat.nextReviewAt).getTime();
      const isDue = Number.isFinite(dueMs) && dueMs <= nowMs;
      if (stat.lastResult === 'wrong') {
        priority = 100 + stat.wrongCount * 10;
      } else if (isDue) {
        priority = 75 + stat.wrongCount * 5;
      } else if (stat.correctStreak < 2) {
        priority = 45 + stat.wrongCount * 5;
      } else {
        // Đã nắm vững: vẫn giữ xác suất nhỏ để ôn củng cố
        priority = 15;
      }
    }

    return { question: q, priority };
  });

  scored.sort((a, b) => b.priority - a.priority);
  return scored.slice(0, Math.min(limit, scored.length)).map((s) => s.question);
}

/**
 * Thống kê tiến độ và nhận diện chủ đề yếu cho từng môn học.
 */
export function computeSubjectProgress(
  subjectId: string,
  questions: Question[],
  statsByQuestion: Record<string, QuestionAttemptStats>
): {
  totalPublished: number;
  attemptedCount: number;
  masteredCount: number;
  wrongPendingCount: number;
  accuracyRate: number;
  weakTopicIds: string[];
} {
  const pub = questions.filter((q) => q.subjectId === subjectId && q.published);
  let attemptedCount = 0;
  let masteredCount = 0;
  let wrongPendingCount = 0;
  let totalAttempts = 0;
  let totalWrong = 0;

  const topicErrors: Record<string, { attempts: number; wrong: number }> = {};

  for (const q of pub) {
    const st = statsByQuestion[q.id];
    if (!st) continue;
    attemptedCount += 1;
    totalAttempts += st.attempts;
    totalWrong += st.wrongCount;

    if (st.lastResult === 'wrong') {
      wrongPendingCount += 1;
    }
    if (st.correctStreak >= 2 || (st.lastResult === 'correct' && st.wrongCount === 0)) {
      masteredCount += 1;
    }

    if (q.topicId) {
      if (!topicErrors[q.topicId]) {
        topicErrors[q.topicId] = { attempts: 0, wrong: 0 };
      }
      topicErrors[q.topicId].attempts += st.attempts;
      topicErrors[q.topicId].wrong += st.wrongCount;
    }
  }

  const weakTopicIds = Object.entries(topicErrors)
    .filter(([, v]) => v.wrong > 0 && v.wrong / Math.max(1, v.attempts) >= 0.35)
    .sort((a, b) => b[1].wrong - a[1].wrong)
    .map(([topicId]) => topicId);

  const accuracyRate =
    totalAttempts > 0
      ? Math.round(((totalAttempts - totalWrong) / totalAttempts) * 100)
      : 0;

  return {
    totalPublished: pub.length,
    attemptedCount,
    masteredCount,
    wrongPendingCount,
    accuracyRate,
    weakTopicIds,
  };
}
