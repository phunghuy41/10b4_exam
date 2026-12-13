import type {
  AnswerSource,
  DocumentSectionSummary,
  ExtractionDraftItem,
  ExtractionIntegrityReport,
  QuestionExplanation,
  QuestionReviewStatus,
  QuestionType,
  TrueFalseStatement,
} from '../src/types/index';

export interface DiscoveredAnswerEntry {
  mcOption?: 'A' | 'B' | 'C' | 'D';
  tfAnswers?: Array<boolean | null>;
  shortAnswers?: string[];
  evidence: string;
}

export interface SourceQuestionBlock {
  sectionIndex: number;
  sectionTitle: string;
  orderNumber?: number;
  pageLabel: string;
  rawExcerpt: string;
  sharedContext?: string;
  typeHint?: QuestionType;
  markedOptions: Array<'A' | 'B' | 'C' | 'D'>;
  markingDetails: string[];
  answerSourceHint?: AnswerSource;
  inlineAnswer?: DiscoveredAnswerEntry;
}

const MARKER_REGEX =
  /\[\[(GẠCH_CHÂN_ĐỎ|GẠCH_CHÂN|CHỮ_ĐỎ|CHỮ_MÀU|TÔ_SÁNG|TÔ_ĐỎ)(?:\+[^:]+)?\:([\s\S]*?)\]\]/g;
const PAGE_HEADER_REGEX = /^---\s*(Trang|Slide)\s+(\d+)(?:\s*\[([^\]]+)\])?\s*---$/i;

// Khớp tiêu đề câu hỏi rõ ràng kể cả khi bị bọc bên trong [[GẠCH_CHÂN:Câu 7.]] hoặc trong ô bảng "| Câu 7 |" hoặc "[Câu 7]"
const EXPLICIT_QUESTION_REGEX =
  /^\s*(?:\[|\()?\s*(?:C[aâ]u(?:\s+s[oố])?|Question|Q)\s*\.?\s*(\d{1,4})\s*(?:\]|\))?\s*(?:[:.)\-](?!\s*\d)|(?=\s|$))/i;
const BARE_NUMBER_QUESTION_REGEX = /^\s*(\d{1,4})\s*[.)]\s+(?!\d)/;
const BAI_QUESTION_REGEX = /^\s*Bài\s*\.?\s*(\d{1,4})\s*(?:[:.)\-]|(?=\s|$))/i;

const CHAPTER_OR_PART_REGEX =
  /^(?:#+\s*)?(?:CHƯƠNG|CHỦ\s*ĐỀ|UNIT|LESSON|MỤC)\s+(?:[IVXLCDM]+|\d+)\b/i;
const PART_ROMAN_REGEX =
  /^(?:#+\s*)?(?:PHẦN)\s+(?:[IVXLCDM]+|\d+|[ABCD])\b/i;
const LESSON_HEADER_REGEX =
  /^(?:#+\s*)?BÀI(?:\s+HỌC|\s+TẬP)?\s+(?:[IVXLCDM]+|\d+)\b/i;

export function stripFormattingMarkers(text: string): string {
  return text.replace(MARKER_REGEX, (_m, _tag, inner: string) => inner);
}

function isDocumentAnswerSectionHeader(cleanLine: string): boolean {
  const s = cleanLine.trim();
  if (
    /^(?:#+\s*)?(?:BẢNG\s+ĐÁP\s+ÁN|HƯỚNG\s+DẪN\s+CHẤM|KEY\s+ĐÁP\s+ÁN|ĐÁP\s+ÁN\s+(?:THAM\s+KHẢO|CHÍNH\s+THỨC|CHI\s+TIẾT|CÁC\s+CÂU|BÀI\s+\d+|CHƯƠNG\s+[IVXLCDM\d]+))\b/i.test(
      s
    )
  ) {
    return true;
  }
  if (/^(?:#+\s*)?ĐÁP\s+ÁN\s*[:\-]?\s*$/i.test(s)) {
    return true;
  }
  if (/^(?:#+\s*)?ĐÁP\s+ÁN\s*[:\-]?\s*(?:Câu\s*)?\d+\s*[:.)\-]/i.test(s)) {
    return true;
  }
  return false;
}

function isTheorySectionHeader(cleanLine: string): boolean {
  const s = cleanLine.trim();
  return /^(?:#+\s*)?(?:(?:PHẦN\s+[IVXLCDM\d]+\s*[.:]?\s*)?(?:KIẾN\s+THỨC\s+(?:CẦN\s+NHỚ|TRỌNG\s+TÂM|CƠ\s+BẢN)|LÝ\s+THUYẾT|TÓM\s+TẮT\s+LÝ\s+THUYẾT|NỘI\s+DUNG\s+ÔN\s+TẬP\s+LÝ\s+THUYẾT))\b/i.test(
    s
  );
}

function isExerciseSectionHeader(cleanLine: string): { isHeader: boolean; typeHint?: QuestionType } {
  const s = cleanLine.trim();
  if (/TRẮC\s+NGHIỆM\s+ĐÚNG\s*[-–/]?\s*SAI|CÂU\s+HỎI\s+ĐÚNG\s*[-–/]?\s*SAI/i.test(s)) {
    return { isHeader: true, typeHint: 'true_false' };
  }
  if (/TRẢ\s+LỜI\s+NGẮN|TỰ\s+LUẬN\s+NGẮN|ĐIỀN\s+KHUYẾT/i.test(s)) {
    return { isHeader: true, typeHint: 'short_answer' };
  }
  if (/TRẮC\s+NGHIỆM\s+NHIỀU\s+LỰA\s+CHỌN|TRẮC\s+NGHIỆM\s+KHÁCH\s+QUAN|TRẮC\s+NGHIỆM\s+ABCD/i.test(s)) {
    return { isHeader: true, typeHint: 'multiple_choice' };
  }
  if (
    /^(?:#+\s*)?(?:(?:PHẦN\s+[IVXLCDM\d]+\s*[.:]?\s*)?(?:BÀI\s+TẬP|CÂU\s+HỎI\s+ÔN\s+TẬP|LUYỆN\s+TẬP|VẬN\s+DỤNG|TRẮC\s+NGHIỆM))\b/i.test(
      s
    )
  ) {
    return { isHeader: true };
  }
  return { isHeader: false };
}

function detectSharedContextLead(cleanLine: string): {
  isLead: boolean;
  startOrder?: number;
  endOrder?: number;
} {
  const s = cleanLine.trim();
  const rangeMatch = s.match(
    /(?:đọc|dựa\s+vào|cho)\s+(?:đoạn\s+(?:văn|trích|thơ|tư\s+liệu)|bảng\s+số\s+liệu|thông\s+tin|ngữ\s+liệu|bài\s+đọc|tư\s+liệu)[\s\S]{0,80}?(?:câu(?:\s+hỏi)?\s*(?:từ\s*)?(\d+)\s*(?:đến|tới|\-|–)\s*(?:câu\s*)?(\d+))/i
  );
  if (rangeMatch) {
    return {
      isLead: true,
      startOrder: Number(rangeMatch[1]),
      endOrder: Number(rangeMatch[2]),
    };
  }
  if (
    /^(?:Đọc\s+(?:đoạn\s+(?:văn|trích|thơ|tư\s+liệu)|ngữ\s+liệu|bài\s+đọc|thông\s+tin)|Dựa\s+vào\s+(?:đoạn\s+văn|bảng\s+số\s+liệu|tư\s+liệu|thông\s+tin)|Ngữ\s+liệu\s+chung|Đoạn\s+tư\s+liệu)\s*[:.]?/i.test(
      s
    ) &&
    s.length <= 260
  ) {
    return { isLead: true };
  }
  return { isLead: false };
}

/**
 * Chuẩn hóa dòng đầu vào trước khi tách câu hỏi:
 * - Tách các câu bị nối liền trên cùng 1 dòng (VD: "... D. Đáp án Câu 7: ...")
 * - Chuẩn hóa dòng bảng kiểu "| Câu 7 | Nội dung... |" thành "Câu 7: Nội dung..." (giữ nguyên dấu [[...]] bên trong!)
 * - Không bao giờ làm mất tiêu đề câu bị bọc trong [[GẠCH_CHÂN:Câu 7.]]
 */
function preprocessAnnotatedLines(annotatedText: string): string[] {
  const rawLines = annotatedText.split(/\r?\n/);
  const normalized: string[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (PAGE_HEADER_REGEX.test(trimmed)) {
      normalized.push(trimmed);
      continue;
    }

    // Xử lý dòng bảng kiểu "| NB | Câu 7 | Nội dung... | A. ... |" hoặc "| Câu 7 | Câu 8 |"
    const candidateLines: string[] = [];
    if (trimmed.includes('|')) {
      const cells = trimmed
        .split('|')
        .map((c) => c.trim())
        .filter((c) => c.length > 0);

      const qCellIndices: number[] = [];
      for (let ci = 0; ci < cells.length; ci++) {
        const cleanCell = stripFormattingMarkers(cells[ci]);
        if (EXPLICIT_QUESTION_REGEX.test(cleanCell)) {
          qCellIndices.push(ci);
        }
      }

      if (qCellIndices.length >= 2) {
        // Bảng 2 cột chứa nhiều câu hỏi cạnh nhau trên cùng 1 hàng -> tách thành từng câu độc lập
        for (let k = 0; k < qCellIndices.length; k++) {
          const startCell = qCellIndices[k];
          const endCell = k + 1 < qCellIndices.length ? qCellIndices[k + 1] : cells.length;
          const chunk = cells.slice(startCell, endCell).join(' | ').trim();
          if (chunk) candidateLines.push(chunk);
        }
      } else if (qCellIndices.length === 1) {
        const qIdx = qCellIndices[0];
        const sliceFromQ = cells.slice(qIdx);
        const qHeadClean = stripFormattingMarkers(sliceFromQ[0] || '');
        const isOnlyHeaderCell = /^(?:\[|\()?\s*(?:C[aâ]u(?:\s+s[oố])?|Question|Q)\s*\.?\s*\d+\s*(?:\]|\))?\s*[:.)\-]?$/i.test(
          qHeadClean
        );
        const joined = isOnlyHeaderCell && sliceFromQ.length >= 2
          ? `${sliceFromQ[0]} ${sliceFromQ.slice(1).join(' | ')}`.trim()
          : sliceFromQ.join(' | ').trim();
        if (joined) candidateLines.push(joined);
      } else {
        candidateLines.push(trimmed);
      }
    } else {
      candidateLines.push(trimmed);
    }

    for (const line of candidateLines) {
      // Tách nếu có nhiều "Câu N" / "Question N" nối tiếp nhau trên cùng 1 dòng (không phải trong "từ câu 1 đến câu 4" hay "Đáp án: ...")
      const cleanLine = stripFormattingMarkers(line);
      const isRangeOrKey =
        /(?:từ\s+câu\s+\d+|đến\s+câu\s+\d+|bảng\s+đáp\s+án|đáp\s+án\s*:|\d+\s*[.\-]\s*[ABCD]\s+\d+\s*[.\-]\s*[ABCD])/i.test(
          cleanLine
        );

      if (!isRangeOrKey) {
        const splitSafe = line.replace(
          /(\S)\s+(?=(?:\[\[(?:[^\]:]+):)?\[?(?:C[aâ]u(?:\s+s[oố])?|Question)\s*\.?\s*\d{1,4}\]?\s*[:.)\-])/gi,
          '$1\n'
        );
        if (splitSafe.includes('\n')) {
          for (const sub of splitSafe.split('\n')) {
            if (sub.trim()) normalized.push(sub.trim());
          }
          continue;
        }
      }

      normalized.push(line);
    }
  }

  return normalized;
}

/**
 * Bộ đếm độc lập câu hỏi trực tiếp từ văn bản nguồn đã chuẩn hóa (KHÔNG phụ thuộc mảng blocks đã gộp),
 * giúp phát hiện chính xác trường hợp đề có 60 hoặc 108 câu nhưng bộ tách bị rớt/gộp nhầm còn 59 hoặc 103 câu.
 */
export function countIndependentSourceQuestions(annotatedText: string): {
  count: number;
  explicitCount: number;
} {
  const lines = preprocessAnnotatedLines(annotatedText);
  let explicitCount = 0;
  let bareOptionQuestionCount = 0;
  let inAnswerBlock = false;
  let inTheoryBlock = false;

  const hasUpcomingOpts = (startIdx: number): boolean => {
    for (let j = startIdx + 1; j < Math.min(lines.length, startIdx + 7); j++) {
      const nxt = stripFormattingMarkers(lines[j]).trim();
      if (!nxt || PAGE_HEADER_REGEX.test(nxt)) continue;
      if (EXPLICIT_QUESTION_REGEX.test(nxt)) return false;
      if (/(?:^|\s)[A-Da-d]\s*[.):]\s+\S+/.test(nxt)) return true;
      if (/^(?:Đáp\s*án|Key)\s*[:=]/i.test(nxt)) return true;
    }
    return false;
  };

  for (let i = 0; i < lines.length; i++) {
    const clean = stripFormattingMarkers(lines[i]).trim();
    if (!clean || PAGE_HEADER_REGEX.test(clean)) continue;

    if (isDocumentAnswerSectionHeader(clean)) {
      inAnswerBlock = true;
      inTheoryBlock = false;
      continue;
    }
    if (isTheorySectionHeader(clean)) {
      inTheoryBlock = true;
      inAnswerBlock = false;
      continue;
    }
    if (CHAPTER_OR_PART_REGEX.test(clean) || PART_ROMAN_REGEX.test(clean)) {
      inAnswerBlock = false;
      inTheoryBlock = false;
      continue;
    }

    const explicitMatch = clean.match(EXPLICIT_QUESTION_REGEX);
    if (explicitMatch) {
      const rest = clean.slice(explicitMatch[0].length).trim();
      const isCompactKeyOnly = /^[ABCD]$/i.test(rest) || /^[ĐS][\s,\-\/]+[ĐS]/i.test(rest);
      if (inAnswerBlock && isCompactKeyOnly) {
        continue;
      }
      if (inAnswerBlock || inTheoryBlock) {
        if (rest.length > 3 || hasUpcomingOpts(i)) {
          inAnswerBlock = false;
          inTheoryBlock = false;
        } else {
          continue;
        }
      }
      explicitCount += 1;
      continue;
    }

    if (!inAnswerBlock && !inTheoryBlock) {
      const bareMatch = clean.match(BARE_NUMBER_QUESTION_REGEX);
      const baiMatch = clean.match(BAI_QUESTION_REGEX);
      if (bareMatch || baiMatch) {
        const inlineOpts = /\bA\s*[.)]\s+\S+[\s\S]*\bB\s*[.)]\s+\S+/i.test(clean);
        if (inlineOpts || hasUpcomingOpts(i)) {
          bareOptionQuestionCount += 1;
        }
      }
    }
  }

  return {
    count: explicitCount + bareOptionQuestionCount,
    explicitCount,
  };
}

/**
 * Quét toàn bộ tài liệu để lập bản đồ bảng ĐÁP ÁN theo từng phần (sectionIndex -> orderNumber -> Answer)
 * VÀ bản đồ toàn cục (orderNumber -> Answer) cho tài liệu đánh số liên tục.
 */
export function extractScopedDocumentAnswerKeys(annotatedText: string): {
  bySectionAndNumber: Map<string, DiscoveredAnswerEntry>;
  globalByNumber: Map<number, DiscoveredAnswerEntry>;
} {
  const bySectionAndNumber = new Map<string, DiscoveredAnswerEntry>();
  const globalByNumber = new Map<number, DiscoveredAnswerEntry>();
  const cleanText = stripFormattingMarkers(annotatedText);
  const lines = cleanText.split(/\r?\n/);

  let inAnswerSection = false;
  let currentAnswerSectionScope = 0; // 0 = global, >0 = scoped to a specific Bài/Chương
  let activeLessonSectionCount = 0;
  const hasExplicitCau = /\bC[aâ]u(?:\s+s[oố])?\s*\d+/i.test(cleanText);

  const storeKey = (qNum: number, entry: DiscoveredAnswerEntry) => {
    if (qNum <= 0 || qNum > 5000) return;
    if (currentAnswerSectionScope > 0) {
      const scopedKey = `${currentAnswerSectionScope}:${qNum}`;
      if (!bySectionAndNumber.has(scopedKey)) {
        bySectionAndNumber.set(scopedKey, entry);
      }
    }
    if (!globalByNumber.has(qNum)) {
      globalByNumber.set(qNum, entry);
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine) continue;

    // Theo dõi bài/chương để map "Đáp án Bài 2" đúng vào section Bài 2
    if (CHAPTER_OR_PART_REGEX.test(rawLine) || (hasExplicitCau && LESSON_HEADER_REGEX.test(rawLine))) {
      const baiRef = rawLine.match(/Đáp\s*án\s*(?:của\s*)?(?:Bài|Chương)\s*(\d+)/i);
      if (baiRef) {
        inAnswerSection = true;
        currentAnswerSectionScope = Number(baiRef[1]);
        continue;
      }
      if (!isDocumentAnswerSectionHeader(rawLine)) {
        activeLessonSectionCount += 1;
        inAnswerSection = false;
        continue;
      }
    }

    if (isDocumentAnswerSectionHeader(rawLine)) {
      inAnswerSection = true;
      const baiTarget = rawLine.match(/(?:Bài|Chương)\s*(\d+)/i);
      if (baiTarget) {
        currentAnswerSectionScope = Number(baiTarget[1]);
      } else {
        currentAnswerSectionScope = activeLessonSectionCount;
      }
    }

    if (inAnswerSection && /\bA\s*[.)]\s+\S+[\s\S]*\bB\s*[.)]\s+\S+/i.test(rawLine)) {
      inAnswerSection = false;
    }

    // Mẫu 1: Bảng ngang 2 dòng: "Câu | 1 | 2 | 3" + "Đáp án | A | B | C"
    if (rawLine.includes('|') && i + 1 < lines.length && lines[i + 1].includes('|')) {
      const cellsTop = rawLine.split('|').map((c) => c.trim());
      const cellsBot = lines[i + 1].split('|').map((c) => c.trim());
      const numericTop = cellsTop.filter((c) => /^(?:Câu\s*)?\d{1,4}$/i.test(c));
      if (numericTop.length >= 2 && cellsTop.length === cellsBot.length) {
        let matchedAny = false;
        for (let c = 0; c < cellsTop.length; c++) {
          const numMatch = cellsTop[c].match(/^(?:Câu\s*)?(\d{1,4})$/i);
          if (!numMatch) continue;
          const qNum = Number(numMatch[1]);
          const ansCell = cellsBot[c].trim();
          const mcMatch = ansCell.match(/^([ABCD])$/i);
          if (mcMatch) {
            const opt = mcMatch[1].toUpperCase() as 'A' | 'B' | 'C' | 'D';
            storeKey(qNum, {
              mcOption: opt,
              evidence: `Tìm thấy trong bảng đáp án của tài liệu (Câu ${qNum}: ${opt})`,
            });
            matchedAny = true;
          } else if (/^[ĐS\s,\-\/]+$/i.test(ansCell) && /[ĐS]/i.test(ansCell)) {
            const tokens = ansCell.match(/[ĐS]/gi) || [];
            if (tokens.length >= 2) {
              storeKey(qNum, {
                tfAnswers: tokens.slice(0, 4).map((t) => t.toUpperCase() === 'Đ'),
                evidence: `Tìm thấy trong bảng đáp án Đúng/Sai (Câu ${qNum}: ${tokens.join('-')})`,
              });
              matchedAny = true;
            }
          } else if (inAnswerSection && ansCell && ansCell.length <= 40 && !/^(?:đáp\s*án|câu)$/i.test(ansCell)) {
            storeKey(qNum, {
              shortAnswers: [ansCell],
              evidence: `Tìm thấy trong bảng đáp án trả lời ngắn (Câu ${qNum}: ${ansCell})`,
            });
            matchedAny = true;
          }
        }
        if (matchedAny) {
          i += 1;
          continue;
        }
      }
    }

    // Mẫu 2: Danh sách đáp án dạng cặp liên tiếp: "1.A 2.C 3.D" hoặc "1-A, 2-B" hoặc "Câu 1: B"
    const compactPairs = Array.from(
      rawLine.matchAll(/(?:^|[\s,;|\t])(?:Câu\s*)?(\d{1,4})\s*[:.\-\/)]\s*([ABCD])(?=$|[\s,;|.\t])/gi)
    );
    const hasLongPromptText = rawLine.length > 90 && compactPairs.length < 2;
    if (compactPairs.length >= 2 || (inAnswerSection && compactPairs.length >= 1 && !hasLongPromptText)) {
      for (const m of compactPairs) {
        const qNum = Number(m[1]);
        const opt = m[2].toUpperCase() as 'A' | 'B' | 'C' | 'D';
        storeKey(qNum, {
          mcOption: opt,
          evidence: `Tìm thấy trong mục Đáp án của tài liệu (Câu ${qNum}: ${opt})`,
        });
      }
      continue;
    }

    // Mẫu 3 (trong phần ĐÁP ÁN): Đúng/Sai & Trả lời ngắn
    if (inAnswerSection) {
      const tfMatch = rawLine.match(
        /^(?:Câu\s*)?(\d{1,4})\s*[:.\-)]\s*(?:a\s*[-:.)]?\s*([ĐSđs]|Đúng|Sai)[\s,;]+b\s*[-:.)]?\s*([ĐSđs]|Đúng|Sai)(?:[\s,;]+c\s*[-:.)]?\s*([ĐSđs]|Đúng|Sai))?(?:[\s,;]+d\s*[-:.)]?\s*([ĐSđs]|Đúng|Sai))?)/i
      );
      if (tfMatch) {
        const qNum = Number(tfMatch[1]);
        const vals = [tfMatch[2], tfMatch[3], tfMatch[4], tfMatch[5]]
          .filter(Boolean)
          .map((v) => /^đ/i.test(v!.trim()));
        if (vals.length >= 2) {
          storeKey(qNum, {
            tfAnswers: vals,
            evidence: `Tìm thấy trong bảng đáp án Đúng/Sai (Câu ${qNum})`,
          });
          continue;
        }
      }

      const tfCompactMatch = rawLine.match(/^(?:Câu\s*)?(\d{1,4})\s*[:.\-)]\s*([ĐSđs][\s,\-\/]+[ĐSđs](?:[\s,\-\/]+[ĐSđs]){0,2})$/i);
      if (tfCompactMatch) {
        const qNum = Number(tfCompactMatch[1]);
        const tokens = tfCompactMatch[2].match(/[ĐS]/gi) || [];
        if (tokens.length >= 2) {
          storeKey(qNum, {
            tfAnswers: tokens.slice(0, 4).map((t) => t.toUpperCase() === 'Đ'),
            evidence: `Tìm thấy trong bảng đáp án Đúng/Sai (Câu ${qNum}: ${tokens.join('-')})`,
          });
          continue;
        }
      }

      const shortMatch = rawLine.match(/^(?:Câu\s*)?(\d{1,4})\s*[:.\-)]\s*(.{1,60})$/i);
      if (shortMatch) {
        const qNum = Number(shortMatch[1]);
        const val = shortMatch[2].trim();
        if (qNum > 0 && val && !/^[ABCD]$/i.test(val)) {
          storeKey(qNum, {
            shortAnswers: [val],
            evidence: `Tìm thấy trong mục Đáp án (Câu ${qNum}: ${val})`,
          });
        }
      }
    }
  }

  return { bySectionAndNumber, globalByNumber };
}

export function extractDocumentAnswerKeyMap(annotatedText: string): Map<number, DiscoveredAnswerEntry> {
  return extractScopedDocumentAnswerKeys(annotatedText).globalByNumber;
}

/**
 * Quét cấu trúc tài liệu nhiều tầng:
 * - Phân tách Chương / Bài / Phần lý thuyết / Phần bài tập / Bảng đáp án / Ngữ liệu dùng chung
 * - Tạo mã khóa duy nhất theo từng phần (sectionIndex:orderNumber) để không bao giờ ghi đè Câu 1..20 lặp lại qua nhiều bài!
 * - Tuyệt đối không bỏ sót Câu 7 khi bị bọc [[GẠCH_CHÂN:Câu 7.]] hoặc đứng ngay sau bảng/ngắt trang!
 */
export function scanSourceQuestionInventory(annotatedText: string): {
  expectedSourceCount: number;
  blocks: SourceQuestionBlock[];
  blocksByScopedKey: Map<string, SourceQuestionBlock>;
  blocksByNumber: Map<number, SourceQuestionBlock>;
  answerKeyByScopedKey: Map<string, DiscoveredAnswerEntry>;
  answerKeyByNumber: Map<number, DiscoveredAnswerEntry>;
  scanPagesPendingOcr: number[];
} {
  const { bySectionAndNumber, globalByNumber } = extractScopedDocumentAnswerKeys(annotatedText);
  const lines = preprocessAnnotatedLines(annotatedText);
  const cleanAllText = stripFormattingMarkers(annotatedText);
  const docHasExplicitCau = /\bC[aâ]u(?:\s+s[oố])?\s*\d+/i.test(cleanAllText);

  const blocks: SourceQuestionBlock[] = [];
  const blocksByScopedKey = new Map<string, SourceQuestionBlock>();
  const blocksByNumber = new Map<number, SourceQuestionBlock>();
  const scanPagesPendingOcr: number[] = [];

  let currentPage = 'Trang 1';
  let currentSectionIndex = 1;
  let currentChapterTitle = '';
  let currentLessonTitle = '';
  let currentSectionTitle = 'Nội dung chung';
  let currentTypeHint: QuestionType | undefined;
  let inTheorySection = false;
  let inAnswerSection = false;

  let pendingSharedContext: {
    textLines: string[];
    startOrder?: number;
    endOrder?: number;
  } | null = null;
  let collectingSharedContext = false;

  let currentOrder: number | undefined;
  let currentLines: string[] = [];
  let currentStartPage = 'Trang 1';

  const buildSectionTitle = (): string => {
    const parts = [currentChapterTitle, currentLessonTitle].filter(Boolean);
    return parts.length > 0 ? parts.join(' · ') : currentSectionTitle;
  };

  const flushBlock = () => {
    if (currentLines.length === 0) return;
    const rawExcerpt = currentLines.join('\n').trim();
    if (!rawExcerpt) return;

    const { markedOptions, markingDetails, answerSourceHint, inlineAnswer } =
      inspectDeterministicOptionsFromBlock(rawExcerpt);

    let sharedContext: string | undefined;
    if (pendingSharedContext && pendingSharedContext.textLines.length > 0) {
      const inRange =
        pendingSharedContext.startOrder === undefined ||
        pendingSharedContext.endOrder === undefined ||
        (currentOrder !== undefined &&
          currentOrder >= pendingSharedContext.startOrder &&
          currentOrder <= pendingSharedContext.endOrder);
      if (inRange) {
        sharedContext = pendingSharedContext.textLines.join('\n').trim();
      } else if (
        pendingSharedContext.endOrder !== undefined &&
        currentOrder !== undefined &&
        currentOrder > pendingSharedContext.endOrder
      ) {
        pendingSharedContext = null;
      }
    }

    const block: SourceQuestionBlock = {
      sectionIndex: currentSectionIndex,
      sectionTitle: buildSectionTitle(),
      orderNumber: currentOrder,
      pageLabel: currentStartPage,
      rawExcerpt,
      sharedContext,
      typeHint: currentTypeHint,
      markedOptions,
      markingDetails,
      answerSourceHint,
      inlineAnswer,
    };

    blocks.push(block);

    if (currentOrder !== undefined) {
      const scopedKey = `${currentSectionIndex}:${currentOrder}`;
      if (!blocksByScopedKey.has(scopedKey)) {
        blocksByScopedKey.set(scopedKey, block);
      }
      if (!blocksByNumber.has(currentOrder)) {
        blocksByNumber.set(currentOrder, block);
      }
    }

    currentOrder = undefined;
    currentLines = [];
  };

  const hasUpcomingOptions = (startIdx: number, windowSize = 6): boolean => {
    for (let j = startIdx + 1; j < Math.min(lines.length, startIdx + 1 + windowSize); j++) {
      const nxt = stripFormattingMarkers(lines[j]).trim();
      if (!nxt || PAGE_HEADER_REGEX.test(nxt)) continue;
      if (EXPLICIT_QUESTION_REGEX.test(nxt)) return false;
      if (/(?:^|\s)(?:\*{1,2}|[✓✔])?\s*[A-Da-d]\s*[.):]\s+\S+/.test(nxt)) return true;
      if (/^(?:Đáp\s*án(?:\s*đúng)?|ĐA|Key|Kết\s*quả)\s*[:=\->]/i.test(nxt)) return true;
    }
    return false;
  };

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const trimmed = lines[lineIdx];
    const pageMatch = trimmed.match(PAGE_HEADER_REGEX);
    if (pageMatch) {
      currentPage = `${pageMatch[1]} ${pageMatch[2]}`;
      if (pageMatch[3] && /SCAN_NO_TEXT_LAYER/i.test(pageMatch[3])) {
        const pNum = Number(pageMatch[2]);
        if (Number.isFinite(pNum) && !scanPagesPendingOcr.includes(pNum)) {
          scanPagesPendingOcr.push(pNum);
        }
      }
      continue;
    }

    const cleanLine = stripFormattingMarkers(trimmed).trim();
    if (!cleanLine) continue;

    // 1. Bảng đáp án (toàn cục hoặc từng bài)
    if (isDocumentAnswerSectionHeader(cleanLine)) {
      flushBlock();
      collectingSharedContext = false;
      inAnswerSection = true;
      continue;
    }

    // 2. Chương / Phần lớn
    if (CHAPTER_OR_PART_REGEX.test(cleanLine) || PART_ROMAN_REGEX.test(cleanLine)) {
      flushBlock();
      collectingSharedContext = false;
      pendingSharedContext = null;
      inAnswerSection = false;
      if (isTheorySectionHeader(cleanLine)) {
        inTheorySection = true;
        continue;
      }
      const exCheck = isExerciseSectionHeader(cleanLine);
      if (exCheck.isHeader) {
        inTheorySection = false;
        currentTypeHint = exCheck.typeHint ?? currentTypeHint;
      } else {
        inTheorySection = false;
        currentTypeHint = undefined;
      }
      if (CHAPTER_OR_PART_REGEX.test(cleanLine)) {
        currentChapterTitle = cleanLine;
        currentLessonTitle = '';
        currentSectionIndex += blocks.length > 0 ? 1 : 0;
      } else {
        currentSectionTitle = cleanLine;
      }
      continue;
    }

    // 3. Tiêu đề Bài học (Bài 1: ..., Bài 7: ...) vs Bài tập (Bài 1. Tính...)
    const lessonMatch = cleanLine.match(LESSON_HEADER_REGEX);
    if (lessonMatch) {
      const hasInlineOptions = /\bA\s*[.)]\s+\S+[\s\S]*\bB\s*[.)]\s+\S+/i.test(cleanLine);
      const endsWithQuestionMark = /\?\s*$/.test(cleanLine);
      const upcomingOpts = hasUpcomingOptions(lineIdx, 4);
      const isShortTitleStyle =
        cleanLine.length <= 120 && !hasInlineOptions && !endsWithQuestionMark && !upcomingOpts;
      if ((docHasExplicitCau || isShortTitleStyle) && !upcomingOpts && !hasInlineOptions && !endsWithQuestionMark) {
        flushBlock();
        collectingSharedContext = false;
        pendingSharedContext = null;
        inAnswerSection = false;
        inTheorySection = false;
        if (currentLessonTitle || blocks.length > 0) {
          currentSectionIndex += 1;
        }
        currentLessonTitle = cleanLine;
        currentTypeHint = undefined;
        continue;
      }
    }

    // 4. Phân vùng Lý thuyết / Bài tập
    if (isTheorySectionHeader(cleanLine)) {
      flushBlock();
      collectingSharedContext = false;
      inTheorySection = true;
      inAnswerSection = false;
      continue;
    }
    const exCheck = isExerciseSectionHeader(cleanLine);
    if (exCheck.isHeader && cleanLine.length <= 100 && !EXPLICIT_QUESTION_REGEX.test(cleanLine)) {
      flushBlock();
      collectingSharedContext = false;
      inTheorySection = false;
      inAnswerSection = false;
      if (exCheck.typeHint) currentTypeHint = exCheck.typeHint;
      continue;
    }

    // 5. Phát hiện câu hỏi mới (Câu 7, [Câu 7], Question 7, Bài 12 có phương án, hoặc số thứ tự 7.)
    const explicitQMatch = cleanLine.match(EXPLICIT_QUESTION_REGEX);
    const rawBaiMatch = cleanLine.match(BAI_QUESTION_REGEX);
    const bareNumMatch = cleanLine.match(BARE_NUMBER_QUESTION_REGEX);
    const upcomingOpts = bareNumMatch || rawBaiMatch ? hasUpcomingOptions(lineIdx, 6) : false;
    const hasInlineOpts = /\bA\s*[.)]\s+\S+[\s\S]*\bB\s*[.)]\s+\S+/i.test(cleanLine);
    const baiQMatch =
      rawBaiMatch && (!docHasExplicitCau || upcomingOpts || hasInlineOpts || /\?\s*$/.test(cleanLine))
        ? rawBaiMatch
        : null;

    const bareIsSafeQuestion = Boolean(
      bareNumMatch &&
        Number(bareNumMatch[1]) >= 1 &&
        Number(bareNumMatch[1]) <= 2000 &&
        !collectingSharedContext &&
        (currentLines.length === 0 ||
          currentOrder === undefined ||
          Number(bareNumMatch[1]) === currentOrder + 1 ||
          upcomingOpts ||
          hasInlineOpts ||
          (/\bA\s*[.)]\s+/.test(cleanLine) || (Number(bareNumMatch[1]) > currentOrder && Number(bareNumMatch[1]) <= currentOrder + 5 && /\?\s*$/.test(cleanLine))))
    );

    const detectedQNum = explicitQMatch
      ? Number(explicitQMatch[1])
      : baiQMatch
      ? Number(baiQMatch[1])
      : bareIsSafeQuestion && bareNumMatch
      ? Number(bareNumMatch[1])
      : undefined;

    if (inAnswerSection) {
      const restAfterExplicit = explicitQMatch ? cleanLine.slice(explicitQMatch[0].length).trim() : '';
      const isCompactKeyLine = Boolean(
        explicitQMatch &&
          (/^[ABCD]$/i.test(restAfterExplicit) || /^[ĐS][\s,\-\/]+[ĐS]/i.test(restAfterExplicit))
      );
      if ((explicitQMatch && !isCompactKeyLine) || ((baiQMatch || bareIsSafeQuestion) && (upcomingOpts || hasInlineOpts))) {
        inAnswerSection = false;
      } else {
        continue;
      }
    }

    if (inTheorySection) {
      if (explicitQMatch || ((baiQMatch || bareIsSafeQuestion) && (upcomingOpts || hasInlineOpts))) {
        inTheorySection = false;
      } else {
        continue;
      }
    }

    // 6. Ngữ liệu đọc hiểu dùng chung (trước Câu hỏi đầu tiên của cụm)
    if (detectedQNum === undefined) {
      const ctxCheck = detectSharedContextLead(cleanLine);
      if (ctxCheck.isLead) {
        flushBlock();
        collectingSharedContext = true;
        pendingSharedContext = {
          textLines: [cleanLine],
          startOrder: ctxCheck.startOrder,
          endOrder: ctxCheck.endOrder,
        };
        continue;
      }
      if (collectingSharedContext && pendingSharedContext) {
        pendingSharedContext.textLines.push(cleanLine);
        continue;
      }
    }

    if (detectedQNum !== undefined) {
      collectingSharedContext = false;
      flushBlock();
      currentOrder = detectedQNum;
      currentStartPage = currentPage;
      currentLines = [trimmed];
    } else if (currentLines.length > 0) {
      currentLines.push(trimmed);
    }
  }
  flushBlock();

  const independent = countIndependentSourceQuestions(annotatedText);
  const expectedSourceCount = Math.max(independent.count, blocks.length);

  return {
    expectedSourceCount,
    blocks,
    blocksByScopedKey,
    blocksByNumber,
    answerKeyByScopedKey: bySectionAndNumber,
    answerKeyByNumber: globalByNumber,
    scanPagesPendingOcr,
  };
}

/**
 * Tách một đoạn câu hỏi thành các vùng phương án A, B, C, D (hỗ trợ nhiều dòng, 1 dòng, hoặc trong bảng " | ")
 * rồi tìm MỌI dấu gạch chân (đen/đỏ), chữ đỏ, chữ màu nhấn, tô sáng nằm bên trong từng phương án.
 * Tuyệt đối KHÔNG coi chữ in đậm hay phần gạch chân nằm ở ĐỀ BÀI (trước phương án A.) là đáp án.
 */
export function inspectDeterministicOptionsFromBlock(rawExcerpt: string): {
  markedOptions: Array<'A' | 'B' | 'C' | 'D'>;
  markingDetails: string[];
  answerSourceHint?: AnswerSource;
  inlineAnswer?: DiscoveredAnswerEntry;
} {
  const foundSet = new Set<'A' | 'B' | 'C' | 'D'>();
  const strongSet = new Set<'A' | 'B' | 'C' | 'D'>(); // Gạch chân / Chữ đỏ / Tô sáng / Ký hiệu * ✓
  const weakColorSet = new Set<'A' | 'B' | 'C' | 'D'>(); // CHỮ_MÀU khác đen
  const markingDetails: string[] = [];
  let primarySource: AnswerSource | undefined;

  const optionLabelRegex =
    /(?:(?:^|[\s\n|;])(?:\*{1,2}|[✓✔])?\s*(?:\[\[(?:GẠCH_CHÂN_ĐỎ|GẠCH_CHÂN|CHỮ_ĐỎ|CHỮ_MÀU|TÔ_SÁNG|TÔ_ĐỎ)(?:\+[^:]+)?:\s*)?|\[\[(?:GẠCH_CHÂN_ĐỎ|GẠCH_CHÂN|CHỮ_ĐỎ|CHỮ_MÀU|TÔ_SÁNG|TÔ_ĐỎ)(?:\+[^:]+)?:\s+)([ABCD])(?:\]\])?\s*[.):]\s+/gm;

  const boundaries: Array<{ key: 'A' | 'B' | 'C' | 'D'; index: number; prefixHadStar: boolean }> = [];
  let optMatch: RegExpExecArray | null;
  while ((optMatch = optionLabelRegex.exec(rawExcerpt)) !== null) {
    const key = optMatch[1].toUpperCase() as 'A' | 'B' | 'C' | 'D';
    // Chỉ nhận từ A hoặc khi đã bắt đầu dãy A, B, C, D hợp lệ
    if (boundaries.length === 0 && key !== 'A') continue;
    if (boundaries.some((b) => b.key === key)) continue;
    const prefixHadStar = /[*✓✔]/.test(optMatch[0]);
    boundaries.push({ key, index: optMatch.index, prefixHadStar });
  }

  for (let i = 0; i < boundaries.length; i++) {
    const start = boundaries[i].index;
    const end = i + 1 < boundaries.length ? boundaries[i + 1].index : rawExcerpt.length;
    const span = rawExcerpt.slice(start, end);
    const key = boundaries[i].key;

    const spanMarkers = Array.from(span.matchAll(new RegExp(MARKER_REGEX.source, 'g')));
    if (spanMarkers.length > 0) {
      const strongMarker = spanMarkers.find((m) => m[1] !== 'CHỮ_MÀU');
      const anyTag = strongMarker ? strongMarker[1] : spanMarkers[0][1];
      const snippet = (strongMarker ? strongMarker[2] : spanMarkers[0][2]).trim().slice(0, 40);

      if (strongMarker) {
        strongSet.add(key);
        foundSet.add(key);
        const humanTag = anyTag
          .split('+')
          .map((t) =>
            t === 'GẠCH_CHÂN_ĐỎ'
              ? 'gạch chân đỏ'
              : t === 'GẠCH_CHÂN'
              ? 'gạch chân'
              : t === 'CHỮ_ĐỎ'
              ? 'chữ đỏ'
              : t === 'TÔ_ĐỎ'
              ? 'tô đỏ'
              : t === 'TÔ_SÁNG'
              ? 'tô sáng'
              : 'chữ màu'
          )
          .join(' + ');
        markingDetails.push(`${key} có dấu ${humanTag} ("${snippet}")`);
        if (!primarySource) {
          primarySource =
            anyTag === 'TÔ_SÁNG'
              ? 'teacher_highlight'
              : anyTag === 'CHỮ_ĐỎ' || anyTag === 'TÔ_ĐỎ'
              ? 'teacher_color'
              : 'teacher_underline';
        }
      } else {
        weakColorSet.add(key);
        markingDetails.push(`${key} có màu chữ nhấn ("${snippet}")`);
      }
    } else if (boundaries[i].prefixHadStar) {
      strongSet.add(key);
      foundSet.add(key);
      markingDetails.push(`${key} được đánh dấu * / ✓ trực tiếp trong đề`);
      if (!primarySource) primarySource = 'teacher_symbol';
    } else if (/\((?:đúng|chọn)\)|\[(?:đúng|x)\]/i.test(span)) {
      strongSet.add(key);
      foundSet.add(key);
      markingDetails.push(`${key} có ghi chú (Đúng)`);
      if (!primarySource) primarySource = 'teacher_symbol';
    }
  }

  // Fallback: chỉ nhận dấu mạnh khi CHỮ_MÀU xuất hiện đồng loạt ở >= 3 phương án (màu theme chung)
  if (strongSet.size === 0 && weakColorSet.size === 1) {
    const [onlyColorKey] = Array.from(weakColorSet);
    foundSet.add(onlyColorKey);
    primarySource = primarySource || 'teacher_color';
  } else if (strongSet.size === 0 && weakColorSet.size === 2 && boundaries.length >= 3) {
    // 2 phương án đều tô màu khác -> nghi vấn mâu thuẫn để Admin kiểm tra
    for (const k of weakColorSet) foundSet.add(k);
    primarySource = 'teacher_color';
  }

  // Fallback bổ sung cho thẻ [[GẠCH_CHÂN:A. Nội dung]] thiếu khoảng trắng sau dấu chấm (chỉ quét từ vị trí sau phần dẫn đầu câu)
  const searchFrom = boundaries.length > 0 ? boundaries[0].index : 0;
  const optionRegion = rawExcerpt.slice(searchFrom);
  const directMarkerRegex = new RegExp(MARKER_REGEX.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = directMarkerRegex.exec(optionRegion)) !== null) {
    const tag = m[1];
    if (tag === 'CHỮ_MÀU') continue;
    const inside = m[2].trim();
    const beforeSnippet = optionRegion.slice(Math.max(0, m.index - 20), m.index);

    const optInside = inside.match(/^\s*([ABCD])\s*[.)]/i);
    const optSingle = inside.match(/^\s*([ABCD])\s*$/i);
    const optBefore = beforeSnippet.match(/(?:^|[\s\n|])([ABCD])\s*[.):]\s*$/i);

    const detected = (optInside?.[1] || optSingle?.[1] || optBefore?.[1])?.toUpperCase() as
      | 'A'
      | 'B'
      | 'C'
      | 'D'
      | undefined;

    if (detected && !foundSet.has(detected)) {
      foundSet.add(detected);
      markingDetails.push(`${detected} có dấu ${tag} ("${inside.slice(0, 40)}")`);
      if (!primarySource) {
        primarySource =
          tag === 'TÔ_SÁNG'
            ? 'teacher_highlight'
            : tag === 'CHỮ_ĐỎ' || tag === 'TÔ_ĐỎ'
            ? 'teacher_color'
            : 'teacher_underline';
      }
    }
  }

  const cleanExcerpt = stripFormattingMarkers(rawExcerpt);
  let inlineAnswer: DiscoveredAnswerEntry | undefined;

  const mcInlineMatch = cleanExcerpt.match(
    /(?:^|\n|\s{2,}|\|)\s*(?:Đáp\s*án(?:\s*đúng)?\s*[:=\->]|Đáp\s*án\s+đúng\s+|ĐA\s*[:=\->]|Key\s*[:=\->]|Chọn\s+đáp\s*án\s*[:=\->]?\s*|Trả\s*lời\s*[:=\->])\s*([ABCD])(?:\b|[.\s)]|$)/i
  );
  if (mcInlineMatch) {
    const opt = mcInlineMatch[1].toUpperCase() as 'A' | 'B' | 'C' | 'D';
    inlineAnswer = {
      mcOption: opt,
      evidence: `Tìm thấy ghi chú đáp án ngay trong câu: "${mcInlineMatch[0].trim()}"`,
    };
  } else {
    const shortInlineMatch = cleanExcerpt.match(
      /(?:^|\n)(?:Đáp\s*án(?:\s*đúng)?|ĐA|Key|Kết\s*quả)\s*[:=\->]\s*([^\n]{1,60})$/im
    );
    if (shortInlineMatch) {
      const ans = shortInlineMatch[1].trim();
      if (ans) {
        inlineAnswer = {
          shortAnswers: [ans],
          evidence: `Tìm thấy ghi chú đáp án: "${ans}"`,
        };
      }
    }
  }

  return {
    markedOptions: Array.from(foundSet),
    markingDetails,
    answerSourceHint: primarySource,
    inlineAnswer,
  };
}

function normalizePromptKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/^(?:câu(?:\s+số)?|bài|question|q)\s*\.?\s*\d+\s*[:.)\-]?\s*/i, '')
    .replace(/^\d+\s*[.)]\s+/, '')
    .replace(/\[\[[^\]]+\]\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractLeadingQuestionNumber(prompt: string): number | undefined {
  const clean = stripFormattingMarkers(prompt).trim();
  const m = clean.match(/^(?:Câu(?:\s+số)?|Bài|Question|Q)\s*\.?\s*(\d+)\b/i);
  if (m) {
    const n = Number(m[1]);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }
  const bare = clean.match(/^(\d{1,4})\s*[.)]\s+/);
  if (bare) {
    const n = Number(bare[1]);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }
  return undefined;
}

const STOPWORDS_VI = new Set([
  'của',
  'và',
  'các',
  'những',
  'trong',
  'cho',
  'với',
  'khi',
  'nào',
  'sau',
  'đây',
  'là',
  'một',
  'có',
  'không',
  'được',
  'về',
  'theo',
  'như',
  'từ',
  'đến',
  'bằng',
  'giá',
  'trị',
  'câu',
  'hỏi',
  'chọn',
  'đáp',
  'án',
  'đúng',
  'sai',
  'phát',
  'biểu',
  'nhận',
  'định',
]);

function extractSalientKeywords(text: string, max = 5): string[] {
  const words = stripFormattingMarkers(text)
    .replace(/^(?:Câu(?:\s+số)?|Question|Q)\s*\.?\s*\d+\s*[:.)\-]?\s*/i, '')
    .replace(/[.,;:?!()[\]{}"'“”]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !STOPWORDS_VI.has(w.toLowerCase()));

  const unique: string[] = [];
  for (const w of words) {
    if (!unique.some((u) => u.toLowerCase() === w.toLowerCase())) {
      unique.push(w);
    }
    if (unique.length >= max) break;
  }
  return unique;
}

/**
 * Tạo sẵn lời giải nền tảng hoàn toàn bằng thuật toán (0 lượt AI, < 0.2ms/câu)
 * ngay khi trích xuất đề cương để học sinh làm sai có phản hồi tức thì 0 đồng.
 */
export function buildAlgorithmicBaselineExplanation(
  item: Pick<
    ExtractionDraftItem,
    | 'type'
    | 'prompt'
    | 'options'
    | 'correctOption'
    | 'statements'
    | 'acceptedAnswers'
    | 'markingEvidence'
    | 'sourcePage'
    | 'sectionTitle'
    | 'teacherOriginalAnswer'
  >,
  sourceDocName = 'Đề cương môn học'
): QuestionExplanation | undefined {
  let correctAnswerSummary = '';
  if (item.type === 'multiple_choice' && item.correctOption) {
    const opt = item.options?.find((o) => o.key === item.correctOption);
    correctAnswerSummary = opt ? `${opt.key}. ${opt.text}` : item.correctOption;
  } else if (item.type === 'true_false' && item.statements && item.statements.every((s) => s.isTrue !== null)) {
    correctAnswerSummary = item.statements
      .map((s) => `${s.key}) ${s.isTrue ? 'Đúng' : 'Sai'}`)
      .join(' · ');
  } else if (item.type === 'short_answer' && item.acceptedAnswers && item.acceptedAnswers.length > 0) {
    correctAnswerSummary = item.acceptedAnswers.join(' hoặc ');
  }

  if (!correctAnswerSummary) return undefined;

  const keywords = extractSalientKeywords(`${item.prompt} ${correctAnswerSummary}`, 5);
  const cueParts: string[] = [];
  if (item.markingEvidence) {
    const cleanEvidence = item.markingEvidence
      .replace(/GẠCH_CHÂN_ĐỎ/g, 'gạch chân đỏ')
      .replace(/GẠCH_CHÂN/g, 'gạch chân')
      .replace(/CHỮ_ĐỎ/g, 'chữ đỏ')
      .replace(/TÔ_ĐỎ/g, 'tô đỏ')
      .replace(/TÔ_SÁNG/g, 'tô sáng')
      .replace(/CHỮ_MÀU/g, 'chữ màu');
    cueParts.push(`Dấu hiệu trong đề gốc: ${cleanEvidence}.`);
  }
  if (keywords.length > 0) {
    cueParts.push(`Đối chiếu các từ khóa trọng tâm (${keywords.join(', ')}) trong đề với phương án "${correctAnswerSummary}".`);
  }

  const showProvenanceSuffix =
    item.teacherOriginalAnswer &&
    item.teacherOriginalAnswer !== item.correctOption &&
    !correctAnswerSummary.startsWith(`${item.teacherOriginalAnswer}.`);

  return {
    officialAnswerNote: `Đáp án chuẩn theo tài liệu giáo viên: ${correctAnswerSummary}${
      showProvenanceSuffix ? ` (nguồn gốc: ${item.teacherOriginalAnswer})` : ''
    }.`,
    correctAnswerSummary,
    recognitionCue:
      cueParts.join(' ') ||
      `So sánh trực tiếp nội dung câu hỏi với đáp án chuẩn "${correctAnswerSummary}".`,
    keywords: keywords.length > 0 ? keywords : [item.sourcePage || 'Đề cương 10B4'],
    commonMistake:
      item.type === 'true_false'
        ? 'Cần kiểm tra kỹ từng ý nhỏ a, b, c, d vì chỉ sai 1 ý là chưa trọn vẹn.'
        : 'Đọc kỹ phủ định ("không đúng", "ngoại trừ") và đơn vị đo trước khi chốt đáp án.',
    curriculumReference: [sourceDocName, item.sectionTitle, item.sourcePage]
      .filter(Boolean)
      .join(' · '),
  };
}

function formatTeacherOriginalMc(
  markedOptions: Array<'A' | 'B' | 'C' | 'D'>,
  inline?: DiscoveredAnswerEntry,
  keyEntry?: DiscoveredAnswerEntry
): string | null {
  if (markedOptions.length > 0) {
    const base = markedOptions.join(', ');
    if (
      keyEntry?.mcOption &&
      (markedOptions.length > 1 || keyEntry.mcOption !== markedOptions[0])
    ) {
      return `${base} (đề) vs ${keyEntry.mcOption} (bảng)`;
    }
    return base;
  }
  if (inline?.mcOption) {
    if (keyEntry?.mcOption && keyEntry.mcOption !== inline.mcOption) {
      return `${inline.mcOption} (ghi chú) vs ${keyEntry.mcOption} (bảng)`;
    }
    return inline.mcOption;
  }
  if (keyEntry?.mcOption) return keyEntry.mcOption;
  return null;
}

/**
 * Bộ phân tích câu hỏi thuật toán đa tầng (Zero-AI Deterministic Engine):
 * Tách sạch MC A/B/C/D, Đúng/Sai a/b/c/d, Trả lời ngắn, ngữ liệu dùng chung,
 * phân vùng từng Bài/Chương và áp dụng logic 3 trường hợp đáp án (Rõ ràng / Chưa rõ / Mâu thuẫn).
 */
export function parseQuestionsDeterministically(
  annotatedText: string,
  defaultPageLabel = 'Trang 1',
  providedAnswerKeys?: Map<number, DiscoveredAnswerEntry>,
  sourceDocName = 'Đề cương môn học'
): ExtractionDraftItem[] {
  const inventory = scanSourceQuestionInventory(annotatedText);
  const drafts: ExtractionDraftItem[] = [];

  for (let bIdx = 0; bIdx < inventory.blocks.length; bIdx++) {
    const blk = inventory.blocks[bIdx];
    const cleanRaw = stripFormattingMarkers(blk.rawExcerpt);
    const scopedKey = blk.orderNumber !== undefined ? `${blk.sectionIndex}:${blk.orderNumber}` : '';
    const keyEntry =
      (scopedKey ? inventory.answerKeyByScopedKey.get(scopedKey) : undefined) ||
      (blk.orderNumber !== undefined
        ? inventory.answerKeyByNumber.get(blk.orderNumber) || providedAnswerKeys?.get(blk.orderNumber)
        : undefined);

    const { markedOptions, markingDetails, answerSourceHint, inlineAnswer } = blk;
    const tempId = `det-s${blk.sectionIndex}-${blk.orderNumber ?? bIdx}-${bIdx}`;
    const isTrueFalseMarkedBlock =
      blk.typeHint === 'true_false' ||
      /\[TF4\]/i.test(cleanRaw) ||
      /(?:trong\s+mỗi\s+ý\s*[a-d]|chọn\s+đúng\s*(?:hoặc|hay)\s*sai|trắc\s+nghiệm\s+đúng\s*[-–\/]?\s*sai|xác\s+định\s+(?:tính\s+)?đúng\s*\/?\s*sai)/i.test(
        cleanRaw.slice(0, 350)
      );

    // 0. Nếu là câu Đúng/Sai dạng [TF4] hoặc có câu dẫn Đúng/Sai dùng A., B., C., D.
    if (isTrueFalseMarkedBlock) {
      const tfFlexRegex = /(?:^|[\s\n|;])(?:\*{1,2}|[✓✔])?\s*([A-Da-d])\s*[.):]\s+/gm;
      const tfFlexPositions: Array<{ key: 'a' | 'b' | 'c' | 'd'; index: number; textStart: number }> = [];
      let tfm: RegExpExecArray | null;
      while ((tfm = tfFlexRegex.exec(cleanRaw)) !== null) {
        const k = tfm[1].toLowerCase() as 'a' | 'b' | 'c' | 'd';
        if (tfFlexPositions.length === 0 && k !== 'a') continue;
        if (tfFlexPositions.some((p) => p.key === k)) continue;
        tfFlexPositions.push({ key: k, index: tfm.index, textStart: tfm.index + tfm[0].length });
      }

      if (tfFlexPositions.length >= 2) {
        const prompt = cleanRaw.slice(0, tfFlexPositions[0].index).trim();
        const markedSet = new Set(markedOptions);
        const hasAnyMarked = markedSet.size > 0;
        const statements: TrueFalseStatement[] = tfFlexPositions.map((pos, idx) => {
          const end = idx + 1 < tfFlexPositions.length ? tfFlexPositions[idx + 1].index : cleanRaw.length;
          const rawSt = cleanRaw.slice(pos.textStart, end).trim();
          let isTrue: boolean | null = keyEntry?.tfAnswers?.[idx] ?? null;
          if (isTrue === null) {
            if (/\(\s*Đ(?:úng)?\s*\)|\[\s*Đ(?:úng)?\s*\]|\-\s*Đ(?:úng)?\s*$/i.test(rawSt)) isTrue = true;
            else if (/\(\s*S(?:ai)?\s*\)|\[\s*S(?:ai)?\s*\]|\-\s*S(?:ai)?\s*$/i.test(rawSt)) isTrue = false;
            else if (hasAnyMarked) {
              isTrue = markedSet.has(pos.key.toUpperCase() as 'A' | 'B' | 'C' | 'D');
            }
          }
          const cleanedSt = rawSt
            .replace(/\(\s*(?:Đ(?:úng)?|S(?:ai)?)\s*\)|\[\s*(?:Đ(?:úng)?|S(?:ai)?)\s*\]/gi, '')
            .trim();
          return { key: pos.key, text: cleanedSt, isTrue };
        });

        const hasNull = statements.some((s) => s.isTrue === null);
        const teacherOriginalTf = hasNull
          ? null
          : statements.map((s) => `${s.key}-${s.isTrue ? 'Đ' : 'S'}`).join(', ');
        const tfItem: ExtractionDraftItem = {
          tempId,
          orderNumber: blk.orderNumber,
          sortIndex: bIdx,
          sectionIndex: blk.sectionIndex,
          sectionTitle: blk.sectionTitle,
          sharedContext: blk.sharedContext,
          type: 'true_false',
          prompt,
          statements,
          sourcePage: blk.pageLabel || defaultPageLabel,
          sourceExcerpt: blk.rawExcerpt,
          markingEvidence:
            keyEntry?.evidence ||
            (hasAnyMarked
              ? `Câu Đúng/Sai [TF4]: dấu đánh dấu ý đúng (${markedOptions.join(', ')})`
              : hasNull
              ? 'Chưa xác định đủ Đúng/Sai'
              : 'Nhận diện Đúng/Sai từ tài liệu'),
          teacherOriginalAnswer: teacherOriginalTf,
          answerSource: hasNull
            ? 'none'
            : keyEntry
            ? 'document_answer_key'
            : hasAnyMarked
            ? answerSourceHint || 'teacher_underline'
            : 'teacher_symbol',
          issueCategory: hasNull ? 'unanswered' : undefined,
          reviewStatus: hasNull ? 'unanswered' : 'identified',
          needsReview: hasNull,
          reviewReason: hasNull ? 'Có nhận định a/b/c/d chưa rõ Đúng hay Sai.' : undefined,
        };
        tfItem.explanation = buildAlgorithmicBaselineExplanation(tfItem, sourceDocName);
        drafts.push(tfItem);
        continue;
      }
    }

    // 1. Thử tách dạng Trắc nghiệm A, B, C, D
    const optStartRegex = /(?:^|[\s\n|;])(?:\*{1,2}|[✓✔])?\s*([ABCD])\s*[.):]\s+/gm;
    const optPositions: Array<{ key: 'A' | 'B' | 'C' | 'D'; index: number; textStart: number }> = [];
    let om: RegExpExecArray | null;
    while ((om = optStartRegex.exec(cleanRaw)) !== null) {
      const k = om[1].toUpperCase() as 'A' | 'B' | 'C' | 'D';
      if (optPositions.length === 0 && k !== 'A') continue;
      if (optPositions.some((p) => p.key === k)) continue;
      optPositions.push({ key: k, index: om.index, textStart: om.index + om[0].length });
    }

    if (optPositions.length >= 2) {
      const prompt = cleanRaw.slice(0, optPositions[0].index).trim();
      const options = optPositions.map((pos, idx) => {
        const end = idx + 1 < optPositions.length ? optPositions[idx + 1].index : cleanRaw.length;
        let text = cleanRaw.slice(pos.textStart, end).replace(/\|\s*$/, '').trim();
        text = text
          .replace(/(?:^|\n)\s*(?:Đáp\s*án(?:\s*đúng)?\s*[:=\->]|Đáp\s*án\s*đúng\b|ĐA\s*[:=\->]|Key\s*[:=\->])\s*[ABCD]\b.*$/is, '')
          .trim();
        return { key: pos.key, text };
      });

      const availableKeys = new Set(options.map((o) => o.key));
      let correctOption: 'A' | 'B' | 'C' | 'D' | null = null;
      let reviewStatus: QuestionReviewStatus = 'unanswered';
      let needsReview = true;
      let markingEvidence = 'Chưa thấy dấu gạch chân đen/đỏ, chữ màu, tô sáng hoặc bảng đáp án.';
      let reviewReason: string | undefined = 'Chưa xác định được đáp án đúng từ tài liệu gốc.';
      let answerSource: AnswerSource = 'none';
      let suspectedConflictReason: string | undefined;
      let issueCategory: ExtractionDraftItem['issueCategory'] = 'unanswered';

      const teacherOriginalAnswer = formatTeacherOriginalMc(markedOptions, inlineAnswer, keyEntry);

      // Kiểm tra mâu thuẫn giữa dấu trực tiếp trong câu và bảng đáp án (Case C)
      if (markedOptions.length > 1) {
        reviewStatus = 'needs_review';
        needsReview = true;
        answerSource = answerSourceHint || 'teacher_underline';
        markingEvidence = `Phát hiện nhiều dấu đánh dấu: ${markingDetails.join('; ')}`;
        suspectedConflictReason = `Có ${markedOptions.length} phương án (${markedOptions.join(', ')}) đều có dấu đánh dấu.`;
        reviewReason = `${suspectedConflictReason} Cần QTV chọn 1 đáp án chuẩn (vẫn lưu dấu gốc "${teacherOriginalAnswer}").`;
        issueCategory = 'conflict';
      } else if (markedOptions.length === 1) {
        const markKey = markedOptions[0];
        if (!availableKeys.has(markKey)) {
          reviewStatus = 'needs_review';
          needsReview = true;
          answerSource = answerSourceHint || 'teacher_underline';
          suspectedConflictReason = `Dấu đánh dấu chỉ phương án ${markKey} nhưng câu chỉ có ${Array.from(availableKeys).join(', ')}.`;
          reviewReason = suspectedConflictReason;
          issueCategory = 'structure_anomaly';
        } else if (keyEntry?.mcOption && keyEntry.mcOption !== markKey) {
          // Case C: Dấu trong đề khác với Bảng đáp án! Giữ nguyên thông tin cả 2, không tự ý ghi đè
          reviewStatus = 'needs_review';
          needsReview = true;
          answerSource = answerSourceHint || 'teacher_underline';
          markingEvidence = `${markingDetails[0]} · nhưng Bảng đáp án ghi ${keyEntry.mcOption}`;
          suspectedConflictReason = `Mâu thuẫn giữa đánh dấu trong đề (${markKey}) và bảng đáp án (${keyEntry.mcOption}).`;
          reviewReason = suspectedConflictReason;
          issueCategory = 'conflict';
        } else {
          correctOption = markKey;
          reviewStatus = 'identified';
          needsReview = false;
          answerSource = answerSourceHint || 'teacher_underline';
          markingEvidence = markingDetails[0];
          reviewReason = undefined;
          issueCategory = undefined;
        }
      } else if (inlineAnswer?.mcOption) {
        if (keyEntry?.mcOption && keyEntry.mcOption !== inlineAnswer.mcOption) {
          reviewStatus = 'needs_review';
          needsReview = true;
          answerSource = 'teacher_symbol';
          suspectedConflictReason = `Ghi chú trong câu (${inlineAnswer.mcOption}) mâu thuẫn bảng đáp án (${keyEntry.mcOption}).`;
          reviewReason = suspectedConflictReason;
          markingEvidence = `${inlineAnswer.evidence} · ${keyEntry.evidence}`;
          issueCategory = 'conflict';
        } else {
          correctOption = inlineAnswer.mcOption;
          reviewStatus = 'identified';
          needsReview = false;
          answerSource = 'teacher_symbol';
          markingEvidence = inlineAnswer.evidence;
          reviewReason = undefined;
          issueCategory = undefined;
        }
      } else if (keyEntry?.mcOption) {
        if (!availableKeys.has(keyEntry.mcOption)) {
          reviewStatus = 'needs_review';
          needsReview = true;
          answerSource = 'document_answer_key';
          suspectedConflictReason = `Bảng đáp án ghi ${keyEntry.mcOption} nhưng không khớp các phương án hiện có.`;
          reviewReason = suspectedConflictReason;
          markingEvidence = keyEntry.evidence;
          issueCategory = 'conflict';
        } else {
          correctOption = keyEntry.mcOption;
          reviewStatus = 'identified';
          needsReview = false;
          answerSource = 'document_answer_key';
          markingEvidence = keyEntry.evidence;
          reviewReason = undefined;
          issueCategory = undefined;
        }
      }

      if (/[\uFFFD]/.test(prompt)) {
        reviewStatus = 'needs_review';
        needsReview = true;
        issueCategory = 'ocr_error';
        reviewReason = 'Nội dung câu hỏi có ký tự lỗi font/OCR ().';
      }

      const item: ExtractionDraftItem = {
        tempId,
        orderNumber: blk.orderNumber,
        sortIndex: bIdx,
        sectionIndex: blk.sectionIndex,
        sectionTitle: blk.sectionTitle,
        sharedContext: blk.sharedContext,
        type: 'multiple_choice',
        prompt,
        options,
        correctOption,
        sourcePage: blk.pageLabel || defaultPageLabel,
        sourceExcerpt: blk.rawExcerpt,
        markingEvidence,
        teacherOriginalAnswer,
        answerSource,
        suspectedConflictReason,
        issueCategory,
        reviewStatus,
        needsReview,
        reviewReason,
      };
      item.explanation = buildAlgorithmicBaselineExplanation(item, sourceDocName);
      drafts.push(item);
      continue;
    }

    // 2. Thử tách dạng Đúng / Sai (a), b), c), d))
    const tfRegex = /(?:^|[\s\n|])([abcd])\s*[).:]\s+/gm;
    const tfPositions: Array<{ key: 'a' | 'b' | 'c' | 'd'; index: number; textStart: number }> = [];
    let tm: RegExpExecArray | null;
    while ((tm = tfRegex.exec(cleanRaw)) !== null) {
      const k = tm[1].toLowerCase() as 'a' | 'b' | 'c' | 'd';
      if (tfPositions.length === 0 && k !== 'a') continue;
      if (tfPositions.some((p) => p.key === k)) continue;
      tfPositions.push({ key: k, index: tm.index, textStart: tm.index + tm[0].length });
    }

    if (tfPositions.length >= 2) {
      const prompt = cleanRaw.slice(0, tfPositions[0].index).trim();
      const statements: TrueFalseStatement[] = tfPositions.map((pos, idx) => {
        const end = idx + 1 < tfPositions.length ? tfPositions[idx + 1].index : cleanRaw.length;
        const rawSt = cleanRaw.slice(pos.textStart, end).trim();
        let isTrue: boolean | null = keyEntry?.tfAnswers?.[idx] ?? null;
        if (isTrue === null) {
          if (/\(\s*Đ(?:úng)?\s*\)|\[\s*Đ(?:úng)?\s*\]|\-\s*Đ(?:úng)?\s*$/i.test(rawSt)) isTrue = true;
          else if (/\(\s*S(?:ai)?\s*\)|\[\s*S(?:ai)?\s*\]|\-\s*S(?:ai)?\s*$/i.test(rawSt)) isTrue = false;
        }
        const cleanedSt = rawSt
          .replace(/\(\s*(?:Đ(?:úng)?|S(?:ai)?)\s*\)|\[\s*(?:Đ(?:úng)?|S(?:ai)?)\s*\]/gi, '')
          .trim();
        return { key: pos.key, text: cleanedSt, isTrue };
      });

      const hasNull = statements.some((s) => s.isTrue === null);
      const teacherOriginalTf = hasNull
        ? null
        : statements.map((s) => `${s.key}-${s.isTrue ? 'Đ' : 'S'}`).join(', ');
      const item: ExtractionDraftItem = {
        tempId,
        orderNumber: blk.orderNumber,
        sortIndex: bIdx,
        sectionIndex: blk.sectionIndex,
        sectionTitle: blk.sectionTitle,
        sharedContext: blk.sharedContext,
        type: 'true_false',
        prompt,
        statements,
        sourcePage: blk.pageLabel || defaultPageLabel,
        sourceExcerpt: blk.rawExcerpt,
        markingEvidence: keyEntry?.evidence || (hasNull ? 'Chưa xác định đủ Đúng/Sai' : 'Nhận diện Đúng/Sai từ tài liệu'),
        teacherOriginalAnswer: teacherOriginalTf,
        answerSource: hasNull ? 'none' : keyEntry ? 'document_answer_key' : 'teacher_symbol',
        issueCategory: hasNull ? 'unanswered' : undefined,
        reviewStatus: hasNull ? 'unanswered' : 'identified',
        needsReview: hasNull,
        reviewReason: hasNull ? 'Có nhận định a/b/c/d chưa rõ Đúng hay Sai.' : undefined,
      };
      item.explanation = buildAlgorithmicBaselineExplanation(item, sourceDocName);
      drafts.push(item);
      continue;
    }

    // 3. Dạng Trả lời ngắn / Tự luận ngắn (hạ ngưỡng độ dài để không làm rớt câu ngắn như "Tính x?")
    const promptClean = cleanRaw
      .replace(/(?:^|\n)(?:Đáp\s*án(?:\s*đúng)?|ĐA|Key|Kết\s*quả)\s*[:=\->]\s*[^\n]+$/im, '')
      .trim();
    const shortAnswers = inlineAnswer?.shortAnswers || keyEntry?.shortAnswers || [];

    if (promptClean.length >= 2) {
      const hasAns = shortAnswers.length > 0;
      const item: ExtractionDraftItem = {
        tempId,
        orderNumber: blk.orderNumber,
        sortIndex: bIdx,
        sectionIndex: blk.sectionIndex,
        sectionTitle: blk.sectionTitle,
        sharedContext: blk.sharedContext,
        type: 'short_answer',
        prompt: promptClean,
        acceptedAnswers: shortAnswers,
        sourcePage: blk.pageLabel || defaultPageLabel,
        sourceExcerpt: blk.rawExcerpt,
        markingEvidence:
          inlineAnswer?.evidence ||
          keyEntry?.evidence ||
          'Chưa tìm thấy đáp án trả lời ngắn trong tài liệu',
        teacherOriginalAnswer: hasAns ? shortAnswers.join(' | ') : null,
        answerSource: hasAns ? (inlineAnswer ? 'teacher_symbol' : 'document_answer_key') : 'none',
        issueCategory: hasAns ? undefined : 'unanswered',
        reviewStatus: hasAns ? 'identified' : 'unanswered',
        needsReview: !hasAns,
        reviewReason: hasAns ? undefined : 'Chưa xác định đáp án cho câu hỏi trả lời ngắn.',
      };
      item.explanation = buildAlgorithmicBaselineExplanation(item, sourceDocName);
      drafts.push(item);
    }
  }

  return drafts;
}

/**
 * Kiểm chứng chéo độc lập (bảo toàn 100% teacherOriginalAnswer, hỗ trợ scoped key theo sectionIndex).
 */
export function crossVerifyDraftItems(
  items: ExtractionDraftItem[],
  blocksOrScopedMap: Map<number, SourceQuestionBlock> | Map<string, SourceQuestionBlock>,
  answerKeyOrScopedMap?: Map<number, DiscoveredAnswerEntry> | Map<string, DiscoveredAnswerEntry>,
  sourceDocName = 'Đề cương môn học'
): ExtractionDraftItem[] {
  return items.map((item) => {
    const orderNumber = item.orderNumber ?? extractLeadingQuestionNumber(item.prompt);
    const secIdx = item.sectionIndex ?? 1;
    const scopedKey = orderNumber !== undefined ? `${secIdx}:${orderNumber}` : '';

    const sourceBlock =
      (scopedKey ? (blocksOrScopedMap as Map<string, SourceQuestionBlock>).get(scopedKey) : undefined) ||
      (orderNumber !== undefined
        ? (blocksOrScopedMap as Map<number, SourceQuestionBlock>).get(orderNumber)
        : undefined);

    const docKeyEntry =
      (scopedKey && answerKeyOrScopedMap
        ? (answerKeyOrScopedMap as Map<string, DiscoveredAnswerEntry>).get(scopedKey)
        : undefined) ||
      (orderNumber !== undefined && answerKeyOrScopedMap
        ? (answerKeyOrScopedMap as Map<number, DiscoveredAnswerEntry>).get(orderNumber)
        : undefined);

    let reviewStatus: QuestionReviewStatus = item.reviewStatus || 'identified';
    let needsReview = Boolean(item.needsReview);
    let reviewReason = item.reviewReason;
    let correctOption = item.correctOption ?? null;
    let statements = item.statements;
    let acceptedAnswers = item.acceptedAnswers;
    let markingEvidence = item.markingEvidence || '';
    let teacherOriginalAnswer = item.teacherOriginalAnswer ?? null;
    let answerSource = item.answerSource || 'none';
    let suspectedConflictReason = item.suspectedConflictReason;
    let issueCategory = item.issueCategory;

    const sourceExcerpt = item.sourceExcerpt || sourceBlock?.rawExcerpt;
    const sourcePage = item.sourcePage || sourceBlock?.pageLabel || 'Trang 1';

    const promptWithoutPrefix = item.prompt
      .replace(/^\s*(?:\[|\()?\s*(?:C[aâ]u(?:\s+s[oố])?|Bài|Question|Q)\s*\.?\s*\d{1,4}\s*(?:\]|\))?\s*[:.)\-]?\s*/i, '')
      .trim();

    if (/[\uFFFD]/.test(item.prompt)) {
      reviewStatus = 'needs_review';
      needsReview = true;
      issueCategory = 'ocr_error';
      reviewReason = 'Nội dung câu hỏi có ký tự lỗi font/OCR.';
    } else if (!item.prompt.trim() || promptWithoutPrefix.length < 2) {
      reviewStatus = 'needs_review';
      needsReview = true;
      issueCategory = 'missing_content';
      reviewReason = 'Nội dung câu hỏi bị trống hoặc bị cắt cụt ở tệp nguồn.';
    }

    if (item.type === 'multiple_choice') {
      const opts = item.options || [];
      const validOpts = opts.filter((o) => o.text.trim().length > 0);
      const hasEmptyOption = opts.some((o) => !o.text.trim());
      const hasMissingFourthOrGap =
        validOpts.length === 3 ||
        (validOpts.length === 2 && validOpts.some((o) => o.key === 'C' || o.key === 'D'));

      if (validOpts.length < 2 || hasEmptyOption || hasMissingFourthOrGap) {
        reviewStatus = 'needs_review';
        needsReview = true;
        issueCategory = 'missing_options';
        reviewReason =
          validOpts.length === 3
            ? 'Câu hỏi chỉ có 3 phương án hoặc bị thiếu phương án lựa chọn (A, B, C, D).'
            : 'Thiếu hoặc trống phương án lựa chọn (A, B, C, D).';
      }

      if (sourceBlock && sourceBlock.markedOptions.length > 1) {
        reviewStatus = 'needs_review';
        needsReview = true;
        correctOption = null;
        teacherOriginalAnswer = teacherOriginalAnswer ?? sourceBlock.markedOptions.join(', ');
        answerSource = sourceBlock.answerSourceHint || 'teacher_underline';
        markingEvidence = `Phát hiện nhiều dấu đánh dấu: ${sourceBlock.markingDetails.join('; ')}`;
        suspectedConflictReason = `Có ${sourceBlock.markedOptions.length} phương án (${sourceBlock.markedOptions.join(', ')}) đều có dấu đánh dấu.`;
        reviewReason = `${suspectedConflictReason} Quản trị viên cần chọn 1 đáp án chuẩn.`;
        issueCategory = 'conflict';
      } else if (sourceBlock && sourceBlock.markedOptions.length === 1) {
        const docKey = sourceBlock.markedOptions[0];
        teacherOriginalAnswer = teacherOriginalAnswer ?? docKey;
        answerSource = sourceBlock.answerSourceHint || 'teacher_underline';
        if (docKeyEntry?.mcOption && docKeyEntry.mcOption !== docKey && item.confirmedBy === undefined) {
          reviewStatus = 'needs_review';
          needsReview = true;
          correctOption = null;
          teacherOriginalAnswer =
            item.teacherOriginalAnswer ?? `${docKey} (đề) vs ${docKeyEntry.mcOption} (bảng)`;
          markingEvidence = `${sourceBlock.markingDetails[0]} · nhưng Bảng đáp án ghi ${docKeyEntry.mcOption}`;
          suspectedConflictReason = `Mâu thuẫn giữa đánh dấu trong đề (${docKey}) và bảng đáp án (${docKeyEntry.mcOption}).`;
          reviewReason = suspectedConflictReason;
          issueCategory = 'conflict';
        } else if (correctOption && correctOption !== docKey && item.confirmedBy === undefined) {
          reviewStatus = 'needs_review';
          needsReview = true;
          markingEvidence = `Tài liệu gốc đánh dấu ${docKey} (${sourceBlock.markingDetails[0]}) nhưng bản đang chọn ${correctOption}`;
          suspectedConflictReason = `Mâu thuẫn giữa dấu trong đề (${docKey}) và giá trị hiện tại (${correctOption}).`;
          reviewReason = suspectedConflictReason;
          issueCategory = 'conflict';
        } else if (
          !correctOption &&
          reviewStatus !== 'confirmed' &&
          reviewStatus !== 'published' &&
          !(reviewStatus === 'needs_review' && issueCategory === 'conflict' && item.confirmedBy === undefined)
        ) {
          correctOption = docKey;
          needsReview = false;
          reviewReason = undefined;
          suspectedConflictReason = undefined;
          issueCategory = undefined;
          reviewStatus = 'identified';
          markingEvidence = sourceBlock.markingDetails[0] || `Phương án ${docKey} được đánh dấu trong đề gốc`;
        }
      } else if (!correctOption && reviewStatus !== 'confirmed' && reviewStatus !== 'published') {
        const fallbackOpt = sourceBlock?.inlineAnswer?.mcOption || docKeyEntry?.mcOption;
        if (fallbackOpt) {
          correctOption = fallbackOpt;
          teacherOriginalAnswer = teacherOriginalAnswer ?? fallbackOpt;
          answerSource = sourceBlock?.inlineAnswer ? 'teacher_symbol' : 'document_answer_key';
          needsReview = false;
          reviewStatus = 'identified';
          reviewReason = undefined;
          issueCategory = undefined;
          markingEvidence =
            sourceBlock?.inlineAnswer?.evidence ||
            docKeyEntry?.evidence ||
            `Tìm thấy đáp án ${fallbackOpt} trong tài liệu`;
        }
      }

      if (!correctOption && reviewStatus !== 'needs_review') {
        reviewStatus = 'unanswered';
        needsReview = true;
        issueCategory = issueCategory || 'unanswered';
        reviewReason =
          reviewReason || 'Chưa xác định được đáp án đúng từ nét gạch chân đen/đỏ, chữ màu hoặc bảng đáp án.';
      }
    } else if (item.type === 'true_false') {
      const sts = (statements || []).map((s, idx) => {
        if (s.isTrue === null && docKeyEntry?.tfAnswers?.[idx] !== undefined) {
          return { ...s, isTrue: docKeyEntry.tfAnswers[idx] };
        }
        return s;
      });
      statements = sts;
      if (sts.length === 0 || sts.some((s) => !s.text.trim())) {
        reviewStatus = 'needs_review';
        needsReview = true;
        issueCategory = 'missing_content';
        reviewReason = 'Thiếu nội dung các nhận định Đúng/Sai.';
      } else if (sts.some((s) => s.isTrue === null)) {
        reviewStatus = 'unanswered';
        needsReview = true;
        issueCategory = 'unanswered';
        reviewReason = reviewReason || 'Có nhận định a/b/c/d chưa xác định rõ Đúng hay Sai.';
      } else if (docKeyEntry?.tfAnswers) {
        needsReview = false;
        reviewStatus = reviewStatus === 'confirmed' ? 'confirmed' : 'identified';
        reviewReason = undefined;
        issueCategory = undefined;
        answerSource = answerSource === 'none' ? 'document_answer_key' : answerSource;
        markingEvidence = markingEvidence || docKeyEntry.evidence;
      }
    } else if (item.type === 'short_answer') {
      if (!acceptedAnswers || acceptedAnswers.length === 0) {
        const foundShort = sourceBlock?.inlineAnswer?.shortAnswers || docKeyEntry?.shortAnswers;
        if (foundShort && foundShort.length > 0) {
          acceptedAnswers = foundShort;
          teacherOriginalAnswer = teacherOriginalAnswer ?? foundShort.join(' | ');
          answerSource = sourceBlock?.inlineAnswer ? 'teacher_symbol' : 'document_answer_key';
          needsReview = false;
          reviewStatus = 'identified';
          reviewReason = undefined;
          issueCategory = undefined;
          markingEvidence =
            sourceBlock?.inlineAnswer?.evidence || docKeyEntry?.evidence || 'Tìm thấy trong bảng đáp án';
        }
      }
      if (!acceptedAnswers || acceptedAnswers.length === 0) {
        reviewStatus = 'unanswered';
        needsReview = true;
        issueCategory = 'unanswered';
        reviewReason = reviewReason || 'Chưa xác định đáp án cho câu hỏi trả lời ngắn.';
      }
    }

    if (!needsReview && reviewStatus !== 'confirmed' && reviewStatus !== 'published') {
      reviewStatus = 'identified';
    }

    const updatedItem: ExtractionDraftItem = {
      ...item,
      orderNumber,
      sectionIndex: item.sectionIndex ?? sourceBlock?.sectionIndex ?? 1,
      sectionTitle: item.sectionTitle || sourceBlock?.sectionTitle,
      sharedContext: item.sharedContext || sourceBlock?.sharedContext,
      correctOption,
      statements,
      acceptedAnswers,
      sourcePage,
      sourceExcerpt,
      markingEvidence,
      teacherOriginalAnswer,
      answerSource,
      suspectedConflictReason,
      issueCategory,
      reviewStatus,
      needsReview,
      reviewReason,
    };

    if (!updatedItem.explanation) {
      updatedItem.explanation = buildAlgorithmicBaselineExplanation(updatedItem, sourceDocName);
    }

    return updatedItem;
  });
}

/**
 * Loại bỏ câu hỏi trùng lặp DO GỐI TRANG mà TUYỆT ĐỐI KHÔNG ghi đè Câu 1..20 lặp lại ở các Bài/Chương khác nhau!
 */
export function deduplicateAndOrderDraftItems(
  items: ExtractionDraftItem[]
): ExtractionDraftItem[] {
  const seenByScopedOrder = new Map<string, ExtractionDraftItem>();
  const seenByScopedSignature = new Set<string>();
  const result: ExtractionDraftItem[] = [];

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx].sortIndex !== undefined ? items[idx] : { ...items[idx], sortIndex: idx };
    const promptKey = normalizePromptKey(item.prompt);
    if (!promptKey) continue;

    const secIdx = item.sectionIndex ?? 1;
    const optsSig = (item.options || []).map((o) => o.text.trim().toLowerCase()).join('|');
    const stSig = (item.statements || []).map((s) => s.text.trim().toLowerCase()).join('|');
    const scopedSignature = `${secIdx}::${promptKey}::${optsSig}::${stSig}`;

    if (item.orderNumber !== undefined) {
      const scopedOrderKey = `${secIdx}:${item.orderNumber}`;
      const existing = seenByScopedOrder.get(scopedOrderKey);
      if (existing) {
        const existingScore =
          (existing.options?.filter((o) => o.text).length || 0) +
          (existing.correctOption ? 2 : 0) +
          (existing.sourceExcerpt ? 1 : 0);
        const nextScore =
          (item.options?.filter((o) => o.text).length || 0) +
          (item.correctOption ? 2 : 0) +
          (item.sourceExcerpt ? 1 : 0);
        if (nextScore > existingScore) {
          seenByScopedOrder.set(scopedOrderKey, item);
          const pos = result.indexOf(existing);
          if (pos >= 0) result[pos] = item;
        }
        continue;
      }
      seenByScopedOrder.set(scopedOrderKey, item);
    }

    if (seenByScopedSignature.has(scopedSignature)) continue;
    seenByScopedSignature.add(scopedSignature);
    result.push(item);
  }

  return result
    .sort((a, b) => {
      const secDiff = (a.sectionIndex ?? 1) - (b.sectionIndex ?? 1);
      if (secDiff !== 0) return secDiff;
      if (a.orderNumber !== undefined && b.orderNumber !== undefined) {
        if (a.orderNumber !== b.orderNumber) return a.orderNumber - b.orderNumber;
      }
      return (a.sortIndex ?? 0) - (b.sortIndex ?? 0);
    })
    .map((item, idx) => ({ ...item, sortIndex: idx }));
}

/**
 * Kiểm tra toàn diện chất lượng lô câu hỏi (theo từng Bài/Chương + đối chiếu độc lập nguồn vs trích xuất + khóa xuất bản khi thiếu câu).
 */
export function auditExtractionBatch(
  items: ExtractionDraftItem[],
  expectedSourceCountInput = 0,
  extraMeta?: {
    scanPagesPendingOcr?: number[];
    processingDurationMs?: number;
    engineMode?: 'algorithmic_zero_ai' | 'hybrid_ai_assisted';
    contentHash?: string;
    allowMissingOverride?: boolean;
  }
): ExtractionIntegrityReport {
  const classifiedCounts = {
    multiple_choice: 0,
    true_false: 0,
    short_answer: 0,
  };
  const statusCounts: Record<QuestionReviewStatus, number> = {
    identified: 0,
    needs_review: 0,
    unanswered: 0,
    confirmed: 0,
    published: 0,
  };

  let completeAnswersCount = 0;
  const structuralIssues: Array<{ tempId?: string; orderNumber?: number; issue: string }> = [];
  const ocrOrStructureIssues: Array<{ tempId?: string; orderNumber?: number; page?: string; issue: string }> = [];
  const duplicateRiskItems: Array<{
    tempId: string;
    orderNumber?: number;
    sectionTitle?: string;
    duplicateOfTempId: string;
    reason: string;
  }> = [];

  const promptSeenGlobal = new Map<string, ExtractionDraftItem>();
  const sectionGroups = new Map<
    number,
    {
      sectionIndex: number;
      sectionTitle: string;
      items: ExtractionDraftItem[];
    }
  >();

  for (const item of items) {
    classifiedCounts[item.type] += 1;
    const status: QuestionReviewStatus = item.reviewStatus || (item.needsReview ? 'needs_review' : 'identified');
    statusCounts[status] += 1;

    const hasCompleteAnswer =
      !item.needsReview &&
      ((item.type === 'multiple_choice' && Boolean(item.correctOption) && (item.options?.filter((o) => o.text.trim()).length || 0) >= 2) ||
        (item.type === 'true_false' && Boolean(item.statements?.length) && item.statements!.every((s) => s.isTrue !== null && s.text.trim().length > 0)) ||
        (item.type === 'short_answer' && Boolean(item.acceptedAnswers?.length)));
    if (hasCompleteAnswer) {
      completeAnswersCount += 1;
    }

    const secIdx = item.sectionIndex ?? 1;
    const secTitle = item.sectionTitle || 'Nội dung chung';
    if (!sectionGroups.has(secIdx)) {
      sectionGroups.set(secIdx, { sectionIndex: secIdx, sectionTitle: secTitle, items: [] });
    }
    sectionGroups.get(secIdx)!.items.push(item);

    const normPrompt = normalizePromptKey(item.prompt);
    if (normPrompt.length >= 16) {
      const prior = promptSeenGlobal.get(normPrompt);
      if (prior && prior.tempId !== item.tempId) {
        duplicateRiskItems.push({
          tempId: item.tempId,
          orderNumber: item.orderNumber,
          sectionTitle: item.sectionTitle,
          duplicateOfTempId: prior.tempId,
          reason: `Nội dung trùng với ${prior.sectionTitle ? `${prior.sectionTitle} · ` : ''}Câu ${
            prior.orderNumber ?? '#'
          }`,
        });
      } else {
        promptSeenGlobal.set(normPrompt, item);
      }
    }

    const bodyWithoutPrefix = item.prompt
      .replace(/^\s*(?:\[|\()?\s*(?:C[aâ]u(?:\s+s[oố])?|Bài|Question|Q)\s*\.?\s*\d{1,4}\s*(?:\]|\))?\s*[:.)\-]?\s*/i, '')
      .trim();

    if (!item.prompt.trim() || bodyWithoutPrefix.length < 2) {
      const issue = 'Nội dung câu hỏi bị trống hoặc thiếu phần đề bài.';
      structuralIssues.push({ tempId: item.tempId, orderNumber: item.orderNumber, issue });
      ocrOrStructureIssues.push({ tempId: item.tempId, orderNumber: item.orderNumber, page: item.sourcePage, issue });
    }

    if (item.type === 'multiple_choice') {
      const opts = item.options || [];
      const validOpts = opts.filter((o) => o.text.trim().length > 0);
      const hasEmptyOpt = opts.some((o) => !o.text.trim());
      const missingLetterGap =
        validOpts.length === 3 ||
        (validOpts.length === 2 && validOpts.some((o) => o.key === 'C' || o.key === 'D'));

      if (validOpts.length < 2 || hasEmptyOpt || missingLetterGap) {
        const issue =
          validOpts.length === 3
            ? 'Thiếu phương án D hoặc thiếu đủ 4 phương án A, B, C, D.'
            : 'Mất hoặc trống phương án lựa chọn (A, B, C, D).';
        structuralIssues.push({ tempId: item.tempId, orderNumber: item.orderNumber, issue });
        ocrOrStructureIssues.push({ tempId: item.tempId, orderNumber: item.orderNumber, page: item.sourcePage, issue });
      }
    }
    if (item.type === 'true_false' && (!item.statements || item.statements.length === 0 || item.statements.some((s) => !s.text.trim()))) {
      const issue = 'Thiếu các nhận định Đúng/Sai (a, b, c, d).';
      structuralIssues.push({ tempId: item.tempId, orderNumber: item.orderNumber, issue });
      ocrOrStructureIssues.push({ tempId: item.tempId, orderNumber: item.orderNumber, page: item.sourcePage, issue });
    }
    if (/[\uFFFD]/.test(item.prompt)) {
      const issue = 'Lỗi ký tự / font chữ trong nội dung câu hỏi.';
      structuralIssues.push({ tempId: item.tempId, orderNumber: item.orderNumber, issue });
      ocrOrStructureIssues.push({ tempId: item.tempId, orderNumber: item.orderNumber, page: item.sourcePage, issue });
    }
    if (
      /(?:\[(?:hình(?:\s+ảnh)?|ảnh|bảng|sơ\s+đồ)\]|hình\s+(?:bên|vẽ|dưới\s+đây|minh\s+họa)|bảng\s+(?:số\s+liệu|dưới\s+đây|sau))/i.test(
        `${item.prompt}\n${item.sourceExcerpt || ''}`
      )
    ) {
      ocrOrStructureIssues.push({
        tempId: item.tempId,
        orderNumber: item.orderNumber,
        page: item.sourcePage,
        issue: 'Câu hỏi có nhắc tới hình ảnh hoặc bảng số liệu trong tài liệu gốc — cần đối chiếu nếu hình chưa hiển thị.',
      });
    }
  }

  // Kiểm tra thiếu số & trùng số THEO TỪNG PHẦN (Section) để 4 bài x Câu 1..20 đều chính xác!
  const sectionsSummary: DocumentSectionSummary[] = [];
  const allMissingNumbers: number[] = [];
  const allDuplicateNumbers: number[] = [];
  const allOutOfOrder: number[] = [];

  const sortedSections = Array.from(sectionGroups.values()).sort(
    (a, b) => a.sectionIndex - b.sectionIndex
  );
  for (const sec of sortedSections) {
    const nums: number[] = [];
    const seenInSec = new Set<number>();
    const dupInSec = new Set<number>();
    let prev = -1;

    for (const item of sec.items) {
      if (item.orderNumber !== undefined) {
        const n = item.orderNumber;
        if (seenInSec.has(n)) {
          dupInSec.add(n);
          allDuplicateNumbers.push(n);
        } else {
          seenInSec.add(n);
        }
        if (n < prev) allOutOfOrder.push(n);
        prev = n;
        nums.push(n);
      }
    }

    const missingInSec: number[] = [];
    const minOrder = nums.length > 0 ? Math.min(...nums) : undefined;
    const maxOrder = nums.length > 0 ? Math.max(...nums) : undefined;
    if (minOrder !== undefined && maxOrder !== undefined && maxOrder - minOrder <= 2000) {
      const startFrom = minOrder <= 3 ? 1 : minOrder;
      for (let n = startFrom; n <= maxOrder; n++) {
        if (!seenInSec.has(n)) {
          missingInSec.push(n);
          allMissingNumbers.push(n);
        }
      }
    }

    sectionsSummary.push({
      sectionIndex: sec.sectionIndex,
      sectionTitle: sec.sectionTitle,
      sectionKind: /chương/i.test(sec.sectionTitle) ? 'chapter' : /bài/i.test(sec.sectionTitle) ? 'lesson' : 'questions',
      questionCount: sec.items.length,
      expectedMinOrder: minOrder,
      expectedMaxOrder: maxOrder,
      missingNumbers: missingInSec,
      duplicateNumbers: Array.from(dupInSec),
    });
  }

  const expectedSourceCount = Math.max(expectedSourceCountInput, items.length);
  const uniqueMissingNumbers = Array.from(new Set(allMissingNumbers));

  const blockingReasons: string[] = [];
  if (items.length === 0) {
    blockingReasons.push('Chưa có câu hỏi nào được trích xuất.');
  }
  if (expectedSourceCountInput > items.length && !extraMeta?.allowMissingOverride) {
    blockingReasons.push(
      `Tài liệu nguồn ghi nhận ${expectedSourceCountInput} câu nhưng mới trích xuất ${items.length} câu (thiếu ${
        expectedSourceCountInput - items.length
      } câu).`
    );
  }
  if (uniqueMissingNumbers.length > 0 && !extraMeta?.allowMissingOverride) {
    blockingReasons.push(
      `Phát hiện thiếu số thứ tự câu: ${uniqueMissingNumbers.slice(0, 15).join(', ')}${
        uniqueMissingNumbers.length > 15 ? '...' : ''
      }.`
    );
  }
  if (statusCounts.unanswered > 0) {
    blockingReasons.push(
      `Còn ${statusCounts.unanswered} câu CHƯA XÁC ĐỊNH ĐÁP ÁN (vui lòng đối chiếu và chọn đáp án).`
    );
  }
  if (statusCounts.needs_review > 0) {
    blockingReasons.push(
      `Còn ${statusCounts.needs_review} câu CẦN KIỂM TRA (mâu thuẫn dấu đánh dấu hoặc lỗi cấu trúc).`
    );
  }
  if (structuralIssues.length > 0) {
    blockingReasons.push(
      `Phát hiện ${structuralIssues.length} lỗi cấu trúc câu hỏi (thiếu phương án/lỗi ký tự).`
    );
  }

  return {
    expectedSourceCount,
    extractedCount: items.length,
    completeAnswersCount,
    classifiedCounts,
    statusCounts,
    missingNumbers: uniqueMissingNumbers,
    duplicateNumbers: Array.from(new Set(allDuplicateNumbers)),
    outOfOrderNumbers: allOutOfOrder,
    structuralIssues,
    sectionsSummary,
    duplicateRiskItems,
    ocrOrStructureIssues,
    scanPagesPendingOcr: extraMeta?.scanPagesPendingOcr,
    processingDurationMs: extraMeta?.processingDurationMs,
    engineMode: extraMeta?.engineMode || 'algorithmic_zero_ai',
    contentHash: extraMeta?.contentHash,
    allowMissingOverride: Boolean(extraMeta?.allowMissingOverride),
    canPublish: blockingReasons.length === 0,
    blockingReasons,
  };
}
