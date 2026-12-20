import type {
  AnswerLocation,
  AnswerOrigin,
  AnswerSource,
  DocumentSectionSummary,
  ExtractionDraftItem,
  ExtractionIntegrityReport,
  OptionKey,
  QuestionExplanation,
  QuestionReviewStatus,
  QuestionType,
  TrueFalseStatement,
} from '../src/types/index';

export interface DiscoveredAnswerEntry {
  mcOption?: OptionKey;
  tfAnswers?: Array<boolean | null>;
  shortAnswers?: string[];
  numericTolerance?: number;
  acceptedUnit?: string;
  answerLocation?: AnswerLocation;
  evidence: string;
}

export interface SourceQuestionBlock {
  sectionIndex: number;
  sectionTitle: string;
  orderNumber?: number;
  pageNumber?: number;
  pageLabel: string;
  endPageLabel?: string;
  spansMultiplePages?: boolean;
  rawExcerpt: string;
  sharedContext?: string;
  typeHint?: QuestionType;
  markedOptions: Array<OptionKey>;
  markedStatements?: Array<'a' | 'b' | 'c' | 'd'>;
  markingDetails: string[];
  answerSourceHint?: AnswerSource;
  answerLocationHint?: AnswerLocation;
  inlineAnswer?: DiscoveredAnswerEntry;
}

const MARKER_REGEX =
  /\[\[(GẠCH_CHÂN_ĐỎ|GẠCH_CHÂN|CHỮ_ĐỎ|CHỮ_MÀU|TÔ_SÁNG|TÔ_ĐỎ)(?:\+[^:]+)?\:([\s\S]*?)\]\]/g;
const PAGE_HEADER_REGEX = /^---\s*(Trang|Slide)\s+(\d+)(?:\s*\[([^\]]+)\])?\s*---$/i;

// Khớp tiêu đề câu hỏi rõ ràng kể cả khi bị bọc bên trong [[GẠCH_CHÂN:Câu 7.]] hoặc trong ô bảng "| Câu 7 |" hoặc "[Câu 7]"
const EXPLICIT_QUESTION_REGEX =
  /^\s*(?:\[|\()?\s*(?:C[aâ]u(?:\s+s[oố])?|Question|Q)\s*\.?\s*(\d{1,4})\s*(?:\]|\))?\s*(?:[:)\-]|\.(?!\d)|(?=\s|$))/i;
const BARE_NUMBER_QUESTION_REGEX = /^\s*(\d{1,4})\s*[.)]\s+(?!\d)/;
const BAI_QUESTION_REGEX = /^\s*Bài\s*\.?\s*(\d{1,4})\s*(?:[:.)\-]|(?=\s|$))/i;

const CHAPTER_OR_PART_REGEX =
  /^(?:#+\s*)?(?:CHƯƠNG|CHỦ\s*ĐỀ|UNIT|LESSON|MỤC)\s+(?:[IVXLCDM]+|\d+)\b/i;
const PART_ROMAN_REGEX =
  /^(?:#+\s*)?(?:(?:PHẦN)\s+(?:[IVXLCDM]+|\d+|[ABCD])\b|(?:[IVXLCDM]+|[ABCD])\.\s*(?:TRẮC\s+NGHIỆM|CÂU\s+HỎI\s+TRẮC\s+NGHIỆM|ĐÚNG\s*[-–\/]?\s*SAI|TRẢ\s+LỜI\s+NGẮN|TỰ\s+LUẬN|LÝ\s+THUYẾT|BÀI\s+TẬP|ĐỌC\s+HIỂU)\b)/i;
const LESSON_HEADER_REGEX =
  /^(?:#+\s*)?BÀI(?:\s+HỌC|\s+TẬP)?\s+(?:[IVXLCDM]+|\d+)\b/i;

export function stripFormattingMarkers(text: string): string {
  return text.replace(MARKER_REGEX, (_m, _tag, inner: string) => inner);
}

const OPTION_ORDER: Record<OptionKey, number> = { A: 0, B: 1, C: 2, D: 3, E: 4, F: 5 };

function cleanPageFooterLine(line: string): boolean {
  return /^(?:Trang\s+\d+\s*(?:\/\s*\d+)?|Page\s+\d+(?:\s+of\s+\d+)?|-\s*\d+\s*-)$/i.test(
    line.trim()
  );
}

function inferRoundingTolerance(rawContext: string): number | undefined {
  const pm = rawContext.match(/±\s*(\d+(?:[.,]\d+)?)/);
  if (pm) {
    const val = Number(pm[1].replace(',', '.'));
    if (Number.isFinite(val) && val > 0) return val;
  }
  if (/làm\s+tròn\s+(?:đến|tới)\s+(?:chữ\s+số\s+thập\s+phân\s+thứ\s+nhất|hàng\s+phần\s+mười)/i.test(rawContext)) {
    return 0.05;
  }
  if (/làm\s+tròn\s+(?:đến|tới)\s+(?:chữ\s+số\s+thập\s+phân\s+thứ\s+hai|hàng\s+phần\s+trăm)/i.test(rawContext)) {
    return 0.005;
  }
  if (/làm\s+tròn\s+(?:đến|tới)\s+hàng\s+đơn\s+vị/i.test(rawContext)) {
    return 0.5;
  }
  return undefined;
}

export function normalizeShortAnswerCandidates(rawAnswerText: string, extraContext = ''): {
  acceptedAnswers: string[];
  acceptedUnit?: string;
  numericTolerance?: number;
} {
  const cleaned = rawAnswerText
    .replace(/\((?:làm\s+tròn[^)]*|sai\s+số[^)]*|±[^)]*)\)/gi, '')
    .replace(/(?:;\s*|\s+)(?:làm\s+tròn\s+đến|sai\s+số)\s+[^.;\n]+/gi, '')
    .replace(/\(\s*đơn\s+vị\s*:\s*([^)]+)\)/gi, ' $1')
    .replace(/\s*\r?\n+\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const numericTolerance = inferRoundingTolerance(`${rawAnswerText} ${extraContext}`);
  if (!cleaned) {
    return { acceptedAnswers: [], numericTolerance };
  }

  // Chỉ tách phương án thay thế bằng "hoặc" / "hay" / "|" khi là giá trị ngắn; không cắt câu văn tự luận có chữ "hay"
  const shouldSplitAlternatives =
    cleaned.length <= 90 && !/[.!?]\s+\S/.test(cleaned);
  const rawParts = shouldSplitAlternatives
    ? cleaned
        .split(/\s+(?:hoặc|hay)\s+|\s*\|\s*/i)
        .map((p) => p.trim())
        .filter(Boolean)
    : [cleaned];

  const answers: string[] = [];
  let detectedUnit: string | undefined;

  const pushUnique = (val: string) => {
    const v = val.trim();
    if (v && !answers.some((a) => a.toLowerCase() === v.toLowerCase())) {
      answers.push(v);
    }
  };

  for (const part of rawParts.length > 0 ? rawParts : [cleaned]) {
    const bare = part.replace(/^[a-z]\s*=\s*/i, '').trim();
    const numUnit = bare.match(
      /^(-?\d+(?:[.,]\d+)?(?:\s*\/\s*-?\d+(?:[.,]\d+)?)?)\s*(°c|°f|°|%|[a-zµμΩ][a-z0-9°µμΩ²³/\^·.*-]*)?$/i
    );
    if (numUnit) {
      const numRaw = numUnit[1].trim();
      const numDot = numRaw.replace(/(\d),(\d)/g, '$1.$2');
      const numComma = numDot.replace(/(\d)\.(\d)/g, '$1,$2');
      const unit = (numUnit[2] || '').trim();
      if (unit && !detectedUnit) detectedUnit = unit;
      if (unit) {
        pushUnique(`${numRaw} ${unit}`);
        if (numDot !== numRaw) pushUnique(`${numDot} ${unit}`);
        if (numComma !== numRaw) pushUnique(`${numComma} ${unit}`);
        pushUnique(numDot);
      } else {
        pushUnique(numRaw);
        if (numDot !== numRaw) pushUnique(numDot);
      }
    } else {
      pushUnique(part);
    }
  }

  return {
    acceptedAnswers: answers,
    acceptedUnit: detectedUnit,
    numericTolerance,
  };
}

function extractGivensSummary(prompt: string): string | undefined {
  const clean = stripFormattingMarkers(prompt)
    .replace(/^\s*(?:\[|\()?\s*(?:C[aâ]u(?:\s+s[oố])?|Bài|Question|Q)\s*\.?\s*\d{1,4}\s*(?:\]|\))?\s*[:.)\-]?\s*/i, '')
    .trim();
  const match = clean.match(
    /^((?:Cho|Biết|Một|Trong\s+thí\s+nghiệm)[\s\S]{10,280}?)(?:\.\s*(?:Tính|Tìm|Xác\s+định|Hãy|Hỏi|Có\s+bao\s+nhiêu|Viết)\b|[?]\s*$)/i
  );
  if (!match) return undefined;
  return match[1].trim();
}

function isPageFooterAnswerHeader(cleanLine: string): number | null {
  const m = cleanLine
    .trim()
    .match(/^(?:#+\s*)?(?:Đáp\s*án|Key)\s*(?:trang|tr\.|page)\s*(\d+)\s*[:\-]?/i);
  if (m) return Number(m[1]);
  if (/^(?:#+\s*)?(?:Đáp\s*án|Key)\s+(?:cuối\s+trang|phần\s+trên)\s*[:\-]?/i.test(cleanLine.trim())) {
    return -1;
  }
  return null;
}

const STANDALONE_ANSWER_LABEL_REGEX =
  /^(?:#+\s*)?(?:Đáp\s*án(?:\s+(?:đúng|tham\s+khảo|gợi\s+ý|chi\s+tiết))?|Đáp\s*số|Trả\s*lời|Gợi\s*ý(?:\s+trả\s+lời)?|Kết\s*quả|ĐA|Đ\/a|KQ|Key)\s*[:=\->]?\s*$/i;

function nextLinesLookLikeKeyTable(lines: string[], startIdx: number): boolean {
  const preview: string[] = [];
  for (let j = startIdx + 1; j < lines.length && preview.length < 5; j++) {
    const clean = stripFormattingMarkers(lines[j]).trim();
    if (!clean || PAGE_HEADER_REGEX.test(clean) || cleanPageFooterLine(clean)) continue;
    preview.push(clean);
  }
  if (preview.length === 0) return false;

  const p0 = preview[0];
  if (
    CHAPTER_OR_PART_REGEX.test(p0) ||
    PART_ROMAN_REGEX.test(p0) ||
    isExplicitDocumentAnswerHeader(p0)
  ) {
    return true;
  }

  // Dòng bảng "|" có nhiều ô số câu hoặc cặp (số | đáp án)
  if (p0.includes('|')) {
    const cells = p0.split('|').map((c) => c.trim()).filter(Boolean);
    const hasKeyHeaderOrNums =
      cells.filter((c) => /^(?:Câu\s*)?\d{1,4}[:.)]?$/i.test(c)).length >= 1 &&
      (cells.some((c) => /^(?:[A-F]|[ĐS](?:[\s,\-\/]+[ĐS])+|-?\d+(?:[.,]\d+)?(?:\s*[a-z°%μΩ²³\/]+)?)$/i.test(c)) ||
        cells.filter((c) => /^(?:Câu\s*)?\d{1,4}[:.)]?$/i.test(c)).length >= 2);
    const isPipeHeaderRow =
      cells.length >= 2 && /^(?:Câu|STT|#)$/i.test(cells[0]) && /^(?:Đáp\s*án|ĐA|Kết\s*quả|KQ)$/i.test(cells[1]);
    if (hasKeyHeaderOrNums || isPipeHeaderRow) return true;
  }

  // Dòng bảng cách đều dạng PDF: "Câu   1   2   3   4"
  if (/^(?:Câu|STT)\s+\d+\s+\d+/i.test(p0)) {
    return true;
  }

  // Nhiều cặp đáp án trên cùng dòng: "1.A 2.B", "1A 2B", "1 a 2 b", "1a Đ 1b S"
  for (const line of preview.slice(0, 2)) {
    const compactMatches = line.match(/(?:^|[\s,;|\t])(?:Câu\s*)?\d{1,4}\s*[:.\-\/)]?\s*[A-F](?=$|[\s,;|.\t])/g);
    if (compactMatches && compactMatches.length >= 2) return true;
    const compactAttached = line.match(/\b\d{1,4}[A-F]\b/g);
    if (compactAttached && compactAttached.length >= 2) return true;
    const tfMatches = line.match(/(?:^|[\s,;|])(?:Câu\s*)?\d{1,4}\s*[abcd]\s*[:.\-\/)]?\s*(?:Đ(?:úng)?|S(?:ai)?)\b/gi);
    if (tfMatches && tfMatches.length >= 2) return true;
  }

  // Một dòng đơn lẻ là cặp MC/TF rõ ràng ("2.B", "Câu 2: B", "2B", "1. Đ-S-Đ-S", "1a Đ")
  const strictSingleKeyRegex =
    /^(?:(?:C[aâ]u)\s*)?\d{1,4}\s*[:.\-\/)]\s*(?:[A-F]|[ĐSđs](?:[\s,\-\/]*[ĐSđs]){1,3}|Đúng|Sai)\s*$/;
  if (strictSingleKeyRegex.test(p0) || /^\d{1,4}[A-F]$/.test(p0) || /^(?:Câu\s*)?\d{1,4}\s*[abcd]\s*[:.\-\/)]?\s*(?:Đ(?:úng)?|S(?:ai)?)\s*$/i.test(p0)) {
    return true;
  }

  // Nhiều cặp đáp án ngắn phân tách bởi ';' hoặc '|' trên cùng 1 dòng: "Câu 1: 12,5 cm; Câu 2: 60 km/h"
  if (/[;|]/.test(p0)) {
    const semiSegs = p0.split(/[;|]/).map((s) => s.trim()).filter(Boolean);
    if (
      semiSegs.length >= 2 &&
      semiSegs.filter((s) => /^(?:Câu\s*)?\d{1,4}\s*[:.\-)]\s*[^?\n]{1,50}$/i.test(s) && !/\?\s*$/.test(s)).length >= 2
    ) {
      return true;
    }
  }

  // Hai dòng kế tiếp bắt đầu bằng "1. <ngắn>" / "Câu 1: <ngắn>" và "2. <ngắn>" / "Câu 2: <ngắn>"
  const keyItemRegex =
    /^(?:Câu\s*)?(\d{1,4})\s*[:.\-)]\s*(?:[A-F]|[ĐSđs][\s,\-\/]*[ĐSđs]+|Đúng|Sai|-?\d+(?:[.,]\d+)?(?:\s*[a-z°%μΩ²³\/]+)?)$/i;
  if (keyItemRegex.test(p0) && (preview.length >= 2 ? keyItemRegex.test(preview[1]) : /^Câu\s*\d+/i.test(p0))) {
    return true;
  }
  if (/^(?:Câu\s*)?1\s*[:.\-)]\s*\S+/i.test(p0) && preview.length >= 2 && /^(?:Câu\s*)?2\s*[:.\-)]\s*\S+/i.test(preview[1])) {
    const num1KeyLike = /^(?:Câu\s*)?1\s*[:.\-)]\s*(?:[A-F]|Đ|S|.{1,35})$/i.test(p0);
    const hasThirdOrExplicitCau = /^Câu\s*1\b/i.test(p0) || (preview.length >= 3 && /^(?:Câu\s*)?3\s*[:.\-)]/i.test(preview[2]));
    const endsBeforeNextQuestion = preview.slice(2).some((ln) => {
      const qm = ln.match(EXPLICIT_QUESTION_REGEX);
      if (!qm) return false;
      const rest = ln.slice(qm[0].length).trim();
      return !keyItemRegex.test(ln) && (/\?\s*$/.test(ln) || rest.length > 20);
    });
    if (num1KeyLike && hasThirdOrExplicitCau && !/\?\s*$/.test(p0) && !endsBeforeNextQuestion) return true;
  }

  return false;
}

function isExplicitDocumentAnswerHeader(cleanLine: string): boolean {
  const s = cleanLine.trim();
  if (isPageFooterAnswerHeader(s) !== null) {
    return true;
  }
  if (
    /^(?:#+\s*)?(?:BẢNG\s+ĐÁP\s+ÁN|HƯỚNG\s+DẪN\s+CHẤM|KEY\s+ĐÁP\s+ÁN|ĐÁP\s+ÁN\s+(?:THAM\s+KHẢO|CHÍNH\s+THỨC|CHI\s+TIẾT|CÁC\s+CÂU|BÀI\s+\d+|CHƯƠNG\s+[IVXLCDM\d]+|PHẦN\s+[IVXLCDM\dABCD]+|TRẮC\s+NGHIỆM|ĐÚNG\s*[-–\/]?\s*SAI|TRẢ\s+LỜI\s+NGẮN))\b/i.test(
      s
    )
  ) {
    return true;
  }
  if (/^(?:#+\s*)?(?:ĐÁP\s+ÁN|ĐÁP\s+SỐ|KEY)\s*[:\-]?\s*(?:Câu\s*)?\d+\s*[a-d]?\s*[:.)\-]/i.test(s)) {
    return true;
  }
  if (
    /^(?:#+\s*)?(?:ĐÁP\s+ÁN|ĐÁP\s+SỐ|KEY)\s*[:\-]\s*(?:(?:\d{1,4}\s*[:.\-\/)]?\s*[A-F][\s,;]*){2,}|(?:\d{1,4}[A-F][\s,;]*){2,})/i.test(
      s
    )
  ) {
    return true;
  }
  return false;
}

function isDocumentAnswerSectionHeader(
  cleanLine: string,
  options?: { insideOpenQuestion?: boolean; lines?: string[]; lineIdx?: number }
): boolean {
  const s = cleanLine.trim();
  if (isExplicitDocumentAnswerHeader(s)) {
    return true;
  }
  if (STANDALONE_ANSWER_LABEL_REGEX.test(s)) {
    // Nếu đang ở trong một câu hỏi (nhiều chữ "Đáp án\n<nội dung trả lời ngắn>" hoặc "Trả lời\n...")
    // thì CHỈ tách thành bảng đáp án chung nếu các dòng ngay sau đó thực sự là bảng key nhiều câu!
    if (options?.insideOpenQuestion) {
      if (options.lines && options.lineIdx !== undefined) {
        return nextLinesLookLikeKeyTable(options.lines, options.lineIdx);
      }
      return false;
    }
    if (options?.lines && options.lineIdx !== undefined) {
      // Thậm chí nếu đứng riêng lẻ mà dòng tiếp là văn bản dài thuộc câu vừa qua -> kiểm tra bảng key khi không rõ
      return nextLinesLookLikeKeyTable(options.lines, options.lineIdx);
    }
    return /^(?:#+\s*)?(?:ĐÁP\s+ÁN|ĐÁP\s+SỐ)\s*[:\-]?\s*$/i.test(s);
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
        isDocumentAnswerSectionHeader(cleanLine) ||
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
  const cleanAll = stripFormattingMarkers(annotatedText);
  const docHasExplicitCau = /\bC[aâ]u(?:\s+s[oố])?\s*\d+/i.test(cleanAll);
  let explicitCount = 0;
  let bareOptionQuestionCount = 0;
  let inAnswerBlock = false;
  let inTheoryBlock = false;
  let hasOpenQuestion = false;
  let lastOrderNum: number | undefined;
  let openQuestionHasOptionsOrAnswer = false;

  const hasUpcomingOpts = (startIdx: number): boolean => {
    for (let j = startIdx + 1; j < Math.min(lines.length, startIdx + 8); j++) {
      const nxt = stripFormattingMarkers(lines[j]).trim();
      if (!nxt || PAGE_HEADER_REGEX.test(nxt)) continue;
      if (EXPLICIT_QUESTION_REGEX.test(nxt)) return false;
      if (/(?:^|\s|\||;)[A-Da-d]\s*[.):]\s+\S+/.test(nxt)) return true;
      if (/^(?:Đáp\s*án(?:\s*đúng)?|Đáp\s*số|Trả\s*lời|Key|KQ)\s*(?:[:=\->]|$)/i.test(nxt)) return true;
    }
    return false;
  };

  for (let i = 0; i < lines.length; i++) {
    const clean = stripFormattingMarkers(lines[i]).trim();
    if (!clean || PAGE_HEADER_REGEX.test(clean)) continue;

    if (
      isDocumentAnswerSectionHeader(clean, {
        insideOpenQuestion: hasOpenQuestion,
        lines,
        lineIdx: i,
      })
    ) {
      inAnswerBlock = true;
      inTheoryBlock = false;
      hasOpenQuestion = false;
      continue;
    }
    if (STANDALONE_ANSWER_LABEL_REGEX.test(clean) && hasOpenQuestion) {
      openQuestionHasOptionsOrAnswer = true;
      continue;
    }
    if (isTheorySectionHeader(clean)) {
      inTheoryBlock = true;
      inAnswerBlock = false;
      hasOpenQuestion = false;
      continue;
    }
    if (CHAPTER_OR_PART_REGEX.test(clean) || PART_ROMAN_REGEX.test(clean)) {
      if (inAnswerBlock && PART_ROMAN_REGEX.test(clean) && nextLinesLookLikeKeyTable(lines, i)) {
        continue;
      }
      inAnswerBlock = false;
      inTheoryBlock = false;
      hasOpenQuestion = false;
      continue;
    }

    const explicitMatch = clean.match(EXPLICIT_QUESTION_REGEX);
    if (explicitMatch) {
      const rest = clean.slice(explicitMatch[0].length).trim();
      const isCompactKeyOnly =
        /^[A-F]$/i.test(rest) ||
        /^[ĐS][\s,\-\/]+[ĐS]/i.test(rest) ||
        (/^-?\d+(?:[.,]\d+)?(?:\s*[a-z°%μΩ²³\/]+)?[;,]?$/i.test(rest) && !hasUpcomingOpts(i));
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
      hasOpenQuestion = true;
      lastOrderNum = Number(explicitMatch[1]);
      openQuestionHasOptionsOrAnswer =
        /\bA\s*[.)]\s+\S+[\s\S]*\bB\s*[.)]\s+\S+/i.test(clean) ||
        /(?:Đáp\s*án|Đáp\s*số|KQ|Key)\s*[:=\->]/i.test(clean);
      continue;
    }

    if (!inAnswerBlock && !inTheoryBlock) {
      if (
        /(?:^|\s|\||;)[A-F]\s*[.)]\s+\S+/.test(clean) ||
        /^(?:Đáp\s*án|Đáp\s*số|KQ|Key)\s*(?:[:=\->]|$)/i.test(clean)
      ) {
        openQuestionHasOptionsOrAnswer = true;
      }
      const bareMatch = clean.match(BARE_NUMBER_QUESTION_REGEX);
      const baiMatch = clean.match(BAI_QUESTION_REGEX);
      if (baiMatch) {
        const inlineOpts = /\bA\s*[.)]\s+\S+[\s\S]*\bB\s*[.)]\s+\S+/i.test(clean);
        if (inlineOpts || hasUpcomingOpts(i)) {
          bareOptionQuestionCount += 1;
          hasOpenQuestion = true;
          lastOrderNum = Number(baiMatch[1]);
          openQuestionHasOptionsOrAnswer = inlineOpts;
        }
      } else if (bareMatch) {
        const bareNum = Number(bareMatch[1]);
        const inlineOpts = /\bA\s*[.)]\s+\S+[\s\S]*\bB\s*[.)]\s+\S+/i.test(clean);
        const insideOpenExplicitQuestion =
          docHasExplicitCau &&
          hasOpenQuestion &&
          !inlineOpts &&
          !(openQuestionHasOptionsOrAnswer && lastOrderNum !== undefined && bareNum === lastOrderNum + 1);
        if (!insideOpenExplicitQuestion && (inlineOpts || hasUpcomingOpts(i))) {
          bareOptionQuestionCount += 1;
          hasOpenQuestion = true;
          lastOrderNum = bareNum;
          openQuestionHasOptionsOrAnswer = inlineOpts;
        }
      }
    }
  }

  return {
    count: explicitCount + bareOptionQuestionCount,
    explicitCount,
  };
}

function detectSectionTypeHintFromTitle(cleanLine: string): QuestionType | undefined {
  if (/TRẮC\s+NGHIỆM\s+ĐÚNG\s*[-–\/]?\s*SAI|CÂU\s+HỎI\s+ĐÚNG\s*[-–\/]?\s*SAI|PHẦN\s+[IVXLCDM\d]+\s*[.:]?\s*ĐÚNG\s*[-–\/]?\s*SAI/i.test(cleanLine)) {
    return 'true_false';
  }
  if (/TRẢ\s+LỜI\s+NGẮN|TỰ\s+LUẬN\s+NGẮN|ĐIỀN\s+KHUYẾT/i.test(cleanLine)) {
    return 'short_answer';
  }
  if (/TRẮC\s+NGHIỆM\s+NHIỀU\s+LỰA\s+CHỌN|TRẮC\s+NGHIỆM\s+KHÁCH\s+QUAN|TRẮC\s+NGHIỆM\s+ABCD/i.test(cleanLine)) {
    return 'multiple_choice';
  }
  return undefined;
}

/**
 * Quét toàn bộ tài liệu để lập bản đồ bảng ĐÁP ÁN theo từng phần (sectionIndex:orderNumber),
 * theo từng trang (pageNumber:orderNumber), theo dạng câu hỏi (type:orderNumber) VÀ bản đồ toàn cục (orderNumber).
 */
export function extractScopedDocumentAnswerKeys(annotatedText: string): {
  bySectionAndNumber: Map<string, DiscoveredAnswerEntry>;
  byPageAndNumber: Map<string, DiscoveredAnswerEntry>;
  byTypeAndNumber: Map<string, DiscoveredAnswerEntry>;
  globalByNumber: Map<number, DiscoveredAnswerEntry>;
  sectionCount: number;
} {
  const bySectionAndNumber = new Map<string, DiscoveredAnswerEntry>();
  const byPageAndNumber = new Map<string, DiscoveredAnswerEntry>();
  const byTypeAndNumber = new Map<string, DiscoveredAnswerEntry>();
  const globalByNumber = new Map<number, DiscoveredAnswerEntry>();
  const cleanText = stripFormattingMarkers(annotatedText);
  const lines = cleanText.split(/\r?\n/);

  let inAnswerSection = false;
  let inDocEndAnswerTable = false;
  let currentAnswerSectionScope = 0; // 0 = global, >0 = scoped to a specific Bài/Chương/Phần
  let currentAnswerTypeScope: QuestionType | undefined;
  let currentAnswerPageScope = 0; // >0 = đáp án ở cuối trang N
  let currentPageNum = 1;
  // Đồng bộ chính xác logic đếm sectionIndex với scanSourceQuestionInventory (chỉ tăng khi section hiện tại đã có ít nhất 1 câu hỏi)
  let currentQuestionSectionIndex = 1;
  let seenQuestionInCurrentSection = false;
  let maxSectionSeen = 1;
  const hasExplicitCau = /\bC[aâ]u(?:\s+s[oố])?\s*\d+/i.test(cleanText);

  const inferEntryType = (entry: DiscoveredAnswerEntry): QuestionType | undefined => {
    if (entry.mcOption) return 'multiple_choice';
    if (entry.tfAnswers && entry.tfAnswers.length > 0) return 'true_false';
    if (entry.shortAnswers && entry.shortAnswers.length > 0) return 'short_answer';
    return currentAnswerTypeScope;
  };

  const storeKey = (qNum: number, entry: DiscoveredAnswerEntry) => {
    if (qNum <= 0 || qNum > 5000) return;
    if (currentAnswerPageScope > 0) {
      const pageKey = `${currentAnswerPageScope}:${qNum}`;
      if (!byPageAndNumber.has(pageKey)) {
        byPageAndNumber.set(pageKey, { ...entry, answerLocation: entry.answerLocation || 'page_footer' });
      }
    }
    if (currentAnswerSectionScope > 0) {
      const scopedKey = `${currentAnswerSectionScope}:${qNum}`;
      if (!bySectionAndNumber.has(scopedKey)) {
        bySectionAndNumber.set(scopedKey, {
          ...entry,
          answerLocation: entry.answerLocation || (inDocEndAnswerTable ? 'doc_end_key' : 'section_end'),
        });
      }
    }
    const inferredType = inferEntryType(entry);
    if (inferredType) {
      const typeKey = `${inferredType}:${qNum}`;
      if (!byTypeAndNumber.has(typeKey)) {
        byTypeAndNumber.set(typeKey, {
          ...entry,
          answerLocation: entry.answerLocation || (inDocEndAnswerTable ? 'doc_end_key' : 'section_end'),
        });
      }
    }
    if (!globalByNumber.has(qNum)) {
      globalByNumber.set(qNum, { ...entry, answerLocation: entry.answerLocation || 'doc_end_key' });
    }
  };

  const romanOrIntPartToNum = (token: string): number | undefined => {
    const t = token.trim().toUpperCase();
    if (/^\d+$/.test(t)) return Number(t);
    const romanMap: Record<string, number> = {
      I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10,
    };
    if (romanMap[t]) return romanMap[t];
    if (/^[A-D]$/.test(t)) return t.charCodeAt(0) - 64;
    return undefined;
  };

  const parseValueCell = (qNum: number, rawCell: string, loc: AnswerLocation): boolean => {
    const val = rawCell.trim();
    if (!val || /^(?:đáp\s*án|đáp\s*số|câu|stt|mã\s*đề|#)$/i.test(val)) return false;

    const mcMatch = val.match(/^([A-F])$/i);
    if (mcMatch) {
      const opt = mcMatch[1].toUpperCase() as OptionKey;
      storeKey(qNum, {
        mcOption: opt,
        answerLocation: loc,
        evidence: `Tìm thấy trong bảng đáp án của tài liệu (Câu ${qNum}: ${opt})`,
      });
      return true;
    }

    if (/^[ĐS\s,\-\/]+$/i.test(val) && /[ĐS]/i.test(val)) {
      const tokens = val.match(/[ĐS]/gi) || [];
      if (tokens.length >= 2) {
        storeKey(qNum, {
          tfAnswers: tokens.slice(0, 4).map((t) => t.toUpperCase() === 'Đ'),
          answerLocation: loc,
          evidence: `Tìm thấy trong bảng đáp án Đúng/Sai (Câu ${qNum}: ${tokens.join('-')})`,
        });
        return true;
      }
    }

    const normShort = normalizeShortAnswerCandidates(val);
    if (normShort.acceptedAnswers.length > 0) {
      storeKey(qNum, {
        shortAnswers: normShort.acceptedAnswers,
        acceptedUnit: normShort.acceptedUnit,
        numericTolerance: normShort.numericTolerance,
        answerLocation: loc,
        evidence: `Tìm thấy trong bảng đáp án trả lời ngắn (Câu ${qNum}: ${val})`,
      });
      return true;
    }
    return false;
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine) continue;

    const pageHdr = rawLine.match(PAGE_HEADER_REGEX);
    if (pageHdr) {
      currentPageNum = Number(pageHdr[2]) || currentPageNum;
      if (currentAnswerPageScope > 0) {
        inAnswerSection = false;
        currentAnswerPageScope = 0;
      }
      continue;
    }

    const baiRef = rawLine.match(/Đáp\s*án\s*(?:của\s*)?(?:Bài|Chương|Phần)\s*([IVXLCDM]+|\d+|[ABCD])\b/i);
    if (baiRef) {
      const mapped = romanOrIntPartToNum(baiRef[1]);
      if (mapped) {
        inAnswerSection = true;
        inDocEndAnswerTable = false;
        currentAnswerPageScope = 0;
        currentAnswerSectionScope = mapped;
        currentAnswerTypeScope = detectSectionTypeHintFromTitle(rawLine);
        seenQuestionInCurrentSection = false;
        continue;
      }
    }

    // Theo dõi Phần / Bài / Chương để map đúng vào sectionIndex (đồng bộ 1:1 với scanSourceQuestionInventory)
    const isChapter = CHAPTER_OR_PART_REGEX.test(rawLine);
    const isPart = PART_ROMAN_REGEX.test(rawLine);
    const isLessonHeader =
      hasExplicitCau &&
      LESSON_HEADER_REGEX.test(rawLine) &&
      !/\?\s*$/.test(rawLine) &&
      !/\bA\s*[.)]\s+\S+[\s\S]*\bB\s*[.)]\s+\S+/i.test(rawLine);

    if (isChapter || isPart || isLessonHeader) {
      if (inAnswerSection && (isPart || isLessonHeader) && nextLinesLookLikeKeyTable(lines, i)) {
        const token =
          rawLine.match(/(?:PHẦN|BÀI(?:\s+HỌC|\s+TẬP)?)\s+([IVXLCDM]+|\d+|[ABCD])\b/i)?.[1] ||
          rawLine.match(/^([IVXLCDM]+|[ABCD])\./i)?.[1];
        const mapped = token ? romanOrIntPartToNum(token) : undefined;
        currentAnswerPageScope = 0;
        currentAnswerTypeScope = detectSectionTypeHintFromTitle(rawLine);
        if (mapped) {
          currentAnswerSectionScope = mapped;
          continue;
        }
      }
      if (!isExplicitDocumentAnswerHeader(rawLine)) {
        if (seenQuestionInCurrentSection) {
          currentQuestionSectionIndex += 1;
          seenQuestionInCurrentSection = false;
          maxSectionSeen = Math.max(maxSectionSeen, currentQuestionSectionIndex);
        }
        inAnswerSection = false;
        inDocEndAnswerTable = false;
        currentAnswerPageScope = 0;
        currentAnswerTypeScope = detectSectionTypeHintFromTitle(rawLine);
        continue;
      }
    }

    const pageFooterNum = isPageFooterAnswerHeader(rawLine);
    if (pageFooterNum !== null) {
      inAnswerSection = true;
      inDocEndAnswerTable = false;
      currentAnswerPageScope = pageFooterNum === -1 ? currentPageNum : pageFooterNum;
      seenQuestionInCurrentSection = false;
      const afterColon = rawLine.replace(
        /^(?:#+\s*)?(?:Đáp\s*án|Key)\s*(?:(?:trang|tr\.|page)\s*\d+|cuối\s+trang|phần\s+trên)\s*[:\-]?\s*/i,
        ''
      ).trim();
      if (!afterColon) continue;
      lines[i] = afterColon;
    } else if (
      isDocumentAnswerSectionHeader(rawLine, {
        insideOpenQuestion: seenQuestionInCurrentSection,
        lines,
        lineIdx: i,
      })
    ) {
      inAnswerSection = true;
      currentAnswerPageScope = 0;
      currentAnswerTypeScope = detectSectionTypeHintFromTitle(rawLine);
      seenQuestionInCurrentSection = false;
      const explicitTarget = rawLine.match(/(?:Bài|Chương|Phần)\s*([IVXLCDM]+|\d+|[ABCD])\b/i);
      if (explicitTarget) {
        inDocEndAnswerTable = false;
        currentAnswerSectionScope = romanOrIntPartToNum(explicitTarget[1]) || currentQuestionSectionIndex;
      } else {
        inDocEndAnswerTable = true;
        currentAnswerSectionScope = currentQuestionSectionIndex;
      }
      const afterHeader = rawLine.replace(/^(?:#+\s*)?(?:Đáp\s*án|Đáp\s*số|Key)\s*[:\-]?\s*/i, '').trim();
      if (
        !afterHeader ||
        /^(?:tham\s+khảo|chính\s+thức|chi\s+tiết|các\s+câu|trắc\s+nghiệm|đúng\s*[-–\/]?\s*sai|trả\s+lời\s+ngắn)$/i.test(
          afterHeader
        )
      ) {
        continue;
      }
      if (/^(?:Câu\s*)?\d+/i.test(afterHeader)) {
        lines[i] = afterHeader;
      }
    }

    const workLine = lines[i].trim();
    if (!workLine) continue;

    // Theo dõi xem đang ở trong câu hỏi thường hay trong mục Đáp án
    if (!inAnswerSection) {
      if (
        EXPLICIT_QUESTION_REGEX.test(workLine) ||
        BAI_QUESTION_REGEX.test(workLine) ||
        BARE_NUMBER_QUESTION_REGEX.test(workLine)
      ) {
        seenQuestionInCurrentSection = true;
      }
    } else {
      // Thoát mục Đáp án nếu gặp lại câu hỏi đầy đủ (có A..B hoặc câu dẫn dài kết thúc bằng '?')
      const hasInlineOpts = /\bA\s*[.)]\s+\S+[\s\S]*\bB\s*[.)]\s+\S+/i.test(workLine);
      const qMatch = workLine.match(EXPLICIT_QUESTION_REGEX);
      const rest = qMatch ? workLine.slice(qMatch[0].length).trim() : '';
      const nextIsOpts =
        i + 1 < lines.length && /^\s*A\s*[.)]\s+\S+/i.test(lines[i + 1].trim());
      if (
        hasInlineOpts ||
        (qMatch &&
          (nextIsOpts ||
            (/\?\s*$/.test(rest) &&
              !/^(?:[A-F]$|[ĐS][\s,\-\/]+[ĐS]|Chọn|Đáp\s*án|Đáp\s*số)/i.test(rest))))
      ) {
        inAnswerSection = false;
        inDocEndAnswerTable = false;
        currentAnswerPageScope = 0;
        seenQuestionInCurrentSection = true;
      }
    }

    const defaultLoc: AnswerLocation =
      currentAnswerPageScope > 0
        ? 'page_footer'
        : inDocEndAnswerTable
        ? 'doc_end_key'
        : currentAnswerSectionScope > 0
        ? 'section_end'
        : 'doc_end_key';

    // Trong mục Đáp án: hỗ trợ tiêu đề con theo dạng ("Trắc nghiệm:", "Đúng/Sai:", "Trả lời ngắn:")
    if (inAnswerSection && workLine.length <= 70) {
      const subType = detectSectionTypeHintFromTitle(workLine);
      if (subType && !EXPLICIT_QUESTION_REGEX.test(workLine) && !/\d+\s*[:.\-)]/.test(workLine)) {
        currentAnswerTypeScope = subType;
        continue;
      }
    }

    // Mẫu 1: Bảng ngang 2 dòng: "Câu | 1 | 2 | 3" + "Đáp án | A | B | C" (kể cả có "|" đầu/cuối dòng hoặc dư ô trống)
    if (workLine.includes('|') && i + 1 < lines.length && lines[i + 1].includes('|')) {
      const stripOuterPipes = (line: string): string[] => {
        const arr = line.split('|').map((c) => c.trim());
        if (arr.length > 1 && arr[0] === '') arr.shift();
        if (arr.length > 1 && arr[arr.length - 1] === '') arr.pop();
        return arr;
      };
      const cellsTop = stripOuterPipes(workLine);
      const cellsBot = stripOuterPipes(lines[i + 1]);
      const numericTopIndices = cellsTop
        .map((c, idx) => (/^(?:Câu\s*)?\d{1,4}[:.)]?$/i.test(c) ? idx : -1))
        .filter((idx) => idx >= 0);

      const topIsAlternatingPairs =
        cellsTop.length >= 4 &&
        cellsTop.length % 2 === 0 &&
        cellsTop.every((cell, idx) =>
          idx % 2 === 0
            ? /^(?:Câu\s*)?\d{1,4}[:.)]?$/i.test(cell)
            : /^(?:[A-F]|[ĐS](?:[\s,\-\/]*[ĐS])*)$/i.test(cell)
        );
      const topHasNonNumBetweenNums =
        numericTopIndices.length >= 2 &&
        cellsTop
          .slice(numericTopIndices[0], numericTopIndices[numericTopIndices.length - 1] + 1)
          .some((c) => !/^(?:Câu\s*)?\d{1,4}[:.)]?$/i.test(c));

      if (
        !topIsAlternatingPairs &&
        !topHasNonNumBetweenNums &&
        numericTopIndices.length >= 2 &&
        cellsBot.length >= Math.max(...numericTopIndices) + 1
      ) {
        // Nếu chênh lệch đúng 1 cột nhãn đầu (VD hàng 1 bỏ trống ô "Câu") thì căn chỉnh offset
        const colOffset =
          cellsBot.length === cellsTop.length + 1 && /^(?:đáp\s*án|đa|key|kết\s*quả)$/i.test(cellsBot[0])
            ? 1
            : cellsTop.length === cellsBot.length + 1 && /^(?:câu|stt)$/i.test(cellsTop[0])
            ? -1
            : 0;
        let matchedAny = false;
        for (const c of numericTopIndices) {
          const numMatch = cellsTop[c].match(/^(?:Câu\s*)?(\d{1,4})[:.)]?$/i);
          if (!numMatch) continue;
          const botIdx = c + colOffset;
          if (botIdx < 0 || botIdx >= cellsBot.length) continue;
          const qNum = Number(numMatch[1]);
          const ansCell = cellsBot[botIdx].trim();
          if (ansCell && ansCell.length <= 300) {
            if (parseValueCell(qNum, ansCell, 'table_key')) {
              matchedAny = true;
            }
          }
        }
        if (matchedAny) {
          i += 1;
          continue;
        }
      }
    }

    // Mẫu 1b: Bảng ngang tách bằng khoảng trắng/tab trong PDF: "Câu  1  2  3  4" / "Đáp án  A  B  C  D"
    if (inAnswerSection && i + 1 < lines.length && !workLine.includes('|')) {
      const topTokens = workLine.split(/\s{2,}|\t+/).map((t) => t.trim()).filter(Boolean);
      const botTokens = lines[i + 1].trim().split(/\s{2,}|\t+/).map((t) => t.trim()).filter(Boolean);
      const topNums = topTokens.filter((t) => /^(?:Câu\s*)?\d{1,4}[:.)]?$/i.test(t));
      if (topNums.length >= 2 && botTokens.length >= topNums.length) {
        const startTop = /^(?:Câu|STT|#)$/i.test(topTokens[0]) ? 1 : 0;
        const startBot = /^(?:Đáp\s*án|ĐA|Key|KQ)$/i.test(botTokens[0]) ? 1 : 0;
        const count = Math.min(topTokens.length - startTop, botTokens.length - startBot);
        if (count >= 2) {
          let matchedAny = false;
          for (let k = 0; k < count; k++) {
            const nm = topTokens[startTop + k].match(/^(?:Câu\s*)?(\d{1,4})[:.)]?$/i);
            if (!nm) continue;
            if (parseValueCell(Number(nm[1]), botTokens[startBot + k], 'table_key')) {
              matchedAny = true;
            }
          }
          if (matchedAny) {
            i += 1;
            continue;
          }
        }
      }
    }

    // Mẫu 1c: Bảng dọc & Bảng nhiều cột Đúng/Sai hoặc Cặp | 1 | A | 16 | B | 31 | C |
    if (inAnswerSection && workLine.includes('|')) {
      const rawCells = workLine.split('|').map((c) => c.trim());
      if (rawCells.length > 1 && rawCells[0] === '') rawCells.shift();
      if (rawCells.length > 1 && rawCells[rawCells.length - 1] === '') rawCells.pop();
      const nonEmpty = rawCells.filter(Boolean);

      // Bảng dọc Đúng/Sai: "Câu 1 | Đ | S | Đ | S"
      const qHead = nonEmpty[0]?.match(/^(?:Câu\s*)?(\d{1,4})[:.)]?$/i);
      if (qHead && nonEmpty.length >= 3 && nonEmpty.length <= 5) {
        const tfCols = nonEmpty.slice(1);
        if (tfCols.every((c) => /^(?:Đ(?:úng)?|S(?:ai)?|T(?:rue)?|F(?:alse)?)$/i.test(c))) {
          const qNum = Number(qHead[1]);
          storeKey(qNum, {
            tfAnswers: tfCols.slice(0, 4).map((v) => /^[ĐT]/i.test(v.trim())),
            answerLocation: 'table_key',
            evidence: `Tìm thấy trong bảng Đúng/Sai (Câu ${qNum}: ${tfCols.join('-')})`,
          });
          continue;
        }
      }

      // Bảng nhiều cặp cột: "| 1 | A | 16 | B |" hoặc "| Câu 1 | 12,5 cm |"
      if (rawCells.length >= 2 && rawCells.length % 2 === 0) {
        let pairMatched = false;
        let validPairCols = true;
        const pendingPairs: Array<{ qNum: number; val: string }> = [];
        for (let c = 0; c < rawCells.length; c += 2) {
          const left = rawCells[c];
          const right = rawCells[c + 1];
          if (!left && !right) continue;
          const lm = left.match(/^(?:Câu\s*)?(\d{1,4})[:.)]?$/i);
          if (!lm || !right || /^(?:Câu\s*)?\d{1,4}[:.)]?$/i.test(right) && Number(right.replace(/\D/g, '')) === Number(lm[1]) + 1) {
            validPairCols = false;
            break;
          }
          pendingPairs.push({ qNum: Number(lm[1]), val: right });
        }
        if (validPairCols && pendingPairs.length > 0) {
          for (const pair of pendingPairs) {
            if (parseValueCell(pair.qNum, pair.val, 'table_key')) {
              pairMatched = true;
            }
          }
          if (pairMatched) continue;
        }
      }
    }

    // Mẫu 2a: Đáp án Đúng/Sai dạng cặp "1a Đ, 1b S, 1c Đ, 1d S" hoặc "1a-Đ; 1b-S..."
    const tfPerStmtPairs = Array.from(
      workLine.matchAll(/(?:^|[\s,;|])(?:Câu\s*)?(\d{1,4})\s*([abcd])\s*[:.\-\/)]?\s*(Đ(?:úng)?|S(?:ai)?)(?=$|[\s,;|.])/gi)
    );
    if (tfPerStmtPairs.length >= 2) {
      const grouped = new Map<number, Array<boolean | null>>();
      for (const pm of tfPerStmtPairs) {
        const qNum = Number(pm[1]);
        const stIdx = pm[2].toLowerCase().charCodeAt(0) - 97;
        const val = /^đ/i.test(pm[3].trim());
        const arr = grouped.get(qNum) || [null, null, null, null];
        if (stIdx >= 0 && stIdx < 4) arr[stIdx] = val;
        grouped.set(qNum, arr);
      }
      for (const [qNum, vals] of grouped.entries()) {
        if (vals.filter((v) => v !== null).length >= 2) {
          storeKey(qNum, {
            tfAnswers: vals,
            answerLocation: defaultLoc,
            evidence: `Tìm thấy trong bảng đáp án Đúng/Sai (Câu ${qNum})`,
          });
        }
      }
      continue;
    }

    // Mẫu 2b: Danh sách đáp án Trắc nghiệm dạng cặp:
    // CHỈ cho phép bắt ngoài `inAnswerSection` nếu cả dòng thuần là các cặp key IN HOA ("1.A 2.B 3.C" hoặc "1A 2B 3C"),
    // TUYỆT ĐỐI không bắt nhầm đề bài có "1-a, 2-b, 3-c" hay "1. c ... 2. d" ở giữa câu hỏi!
    const compactRegex = inAnswerSection
      ? /(?:^|[\s,;|\t])(?:Câu\s*)?(\d{1,4})\s*(?:[:.\-\/)]\s*|\s+)([A-F])(?=$|[\s,;|.\t])/gi
      : /(?:^|[\s,;|\t])(?:Câu\s*)?(\d{1,4})\s*[:.\-\/)]?\s*([A-F])(?=$|[\s,;|.\t])/g;
    const compactPairs = Array.from(workLine.matchAll(compactRegex));
    const attachedPairs = inAnswerSection
      ? Array.from(workLine.matchAll(/(?:^|[\s,;|\t])(\d{1,4})([A-F])(?=$|[\s,;|.\t])/gi))
      : [];
    const leftoverOutside = compactPairs
      .reduce((acc, m) => acc.replace(m[0], ' '), workLine)
      .replace(/[\s,;|.\t\-:()]+/g, '')
      .trim();
    const isPureKeyLineOutside = !inAnswerSection && compactPairs.length >= 2 && leftoverOutside.length === 0;
    const hasLongPromptText = workLine.length > 95 && compactPairs.length < 2;

    if (
      isPureKeyLineOutside ||
      (inAnswerSection && attachedPairs.length >= 2 && leftoverOutside.length <= 20) ||
      (inAnswerSection && compactPairs.length >= 2) ||
      (inAnswerSection && compactPairs.length >= 1 && !hasLongPromptText && !/\s+[A-Za-zÀ-ỹ]{3,}/.test(workLine.replace(/^(?:Câu\s*)?\d+\s*[:.\-\/)]?\s*[A-F]/i, '')))
    ) {
      const chosenPairs =
        attachedPairs.length > compactPairs.length ? attachedPairs : compactPairs;
      for (const m of chosenPairs) {
        const qNum = Number(m[1]);
        const opt = m[2].toUpperCase() as OptionKey;
        storeKey(qNum, {
          mcOption: opt,
          answerLocation: defaultLoc,
          evidence: `Tìm thấy trong mục Đáp án của tài liệu (Câu ${qNum}: ${opt})`,
        });
      }
      continue;
    }

    // Mẫu 3 (trong phần ĐÁP ÁN): Đúng/Sai, Trắc nghiệm lời giải chi tiết & Trả lời ngắn
    if (inAnswerSection) {
      // 3a: Đa dòng TF "Câu 1:" rồi các dòng tiếp theo a) Đúng / b) Sai ...
      const tfHeaderOnly = workLine.match(/^(?:Câu\s*)?(\d{1,4})\s*[:.\-)]?\s*$/i);
      if (tfHeaderOnly) {
        const qNum = Number(tfHeaderOnly[1]);
        const arr: Array<boolean | null> = [null, null, null, null];
        let matchedSubLines = 0;
        for (let k = 1; k <= 4 && i + k < lines.length; k++) {
          const sub = lines[i + k].trim();
          const sm = sub.match(/^([abcd])\s*[:.\-)]\s*(Đ(?:úng)?|S(?:ai)?|T(?:rue)?|F(?:alse)?)\b/i);
          if (!sm) break;
          const idx = sm[1].toLowerCase().charCodeAt(0) - 97;
          arr[idx] = /^[ĐT]/i.test(sm[2].trim());
          matchedSubLines += 1;
        }
        if (matchedSubLines >= 2) {
          storeKey(qNum, {
            tfAnswers: arr.slice(0, matchedSubLines),
            answerLocation: defaultLoc,
            evidence: `Tìm thấy trong mục Đáp án Đúng/Sai nhiều dòng (Câu ${qNum})`,
          });
          i += matchedSubLines;
          continue;
        }
      }

      const tfMatch = workLine.match(
        /^(?:Câu\s*)?(\d{1,4})\s*[:.\-)]\s*(?:a\s*[-:.)]?\s*(Đ(?:úng)?|S(?:ai)?|T(?:rue)?|F(?:alse)?)[\s,;]+b\s*[-:.)]?\s*(Đ(?:úng)?|S(?:ai)?|T(?:rue)?|F(?:alse)?)(?:[\s,;]+c\s*[-:.)]?\s*(Đ(?:úng)?|S(?:ai)?|T(?:rue)?|F(?:alse)?))?(?:[\s,;]+d\s*[-:.)]?\s*(Đ(?:úng)?|S(?:ai)?|T(?:rue)?|F(?:alse)?))?)/i
      );
      if (tfMatch) {
        const qNum = Number(tfMatch[1]);
        const vals = [tfMatch[2], tfMatch[3], tfMatch[4], tfMatch[5]]
          .filter(Boolean)
          .map((v) => /^[ĐT]/i.test(v!.trim()));
        if (vals.length >= 2) {
          storeKey(qNum, {
            tfAnswers: vals,
            answerLocation: defaultLoc,
            evidence: `Tìm thấy trong bảng đáp án Đúng/Sai (Câu ${qNum})`,
          });
          continue;
        }
      }

      const tfCompactMatch = workLine.match(
        /^(?:Câu\s*)?(\d{1,4})\s*[:.\-)]\s*([ĐSđs](?:[\s,\-\/]*[ĐSđs]){1,3}|(?:Đúng|Sai)(?:[\s,\-\/]+(?:Đúng|Sai)){1,3})\s*$/i
      );
      if (tfCompactMatch) {
        const qNum = Number(tfCompactMatch[1]);
        const tokens = tfCompactMatch[2].match(/(?:Đúng|Sai|[ĐS])/gi) || [];
        if (tokens.length >= 2) {
          storeKey(qNum, {
            tfAnswers: tokens.slice(0, 4).map((t) => /^đ/i.test(t.trim())),
            answerLocation: defaultLoc,
            evidence: `Tìm thấy trong bảng đáp án Đúng/Sai (Câu ${qNum}: ${tokens.join('-')})`,
          });
          continue;
        }
      }

      // 3b: Tách nhiều đáp án viết trên cùng 1 dòng: "Câu 1: Chọn A; Câu 2: Đáp án B. Vì..." hoặc "Câu 1: 12; Câu 2: 24,5 cm"
      const splitMultiItems = workLine
        .split(/(?=(?:^|[\s;|])\s*(?:Câu\s*)?\d{1,4}\s*[:.\-)])/gi)
        .map((s) => s.replace(/^[\s;|]+/, '').trim())
        .filter(Boolean);

      for (const seg of splitMultiItems) {
        const mcSeg =
          seg.match(/^(?:Câu\s*)?(\d{1,4})\s*[:.\-)]\s*([A-F])\s*(?:$|[.)(]|[-–:]\s*)/i) ||
          seg.match(/^(?:Câu\s*)?(\d{1,4})\s*[:.\-)]\s*(?:Chọn(?:\s+đáp\s+án)?|Đáp\s*án(?:\s+đúng)?(?:\s+là)?|ĐA|Key)\s*[:=\->]?\s*([A-F])(?=$|[\s.,;:()])/i);
        if (mcSeg) {
          const qNum = Number(mcSeg[1]);
          const opt = mcSeg[2].toUpperCase() as OptionKey;
          storeKey(qNum, {
            mcOption: opt,
            answerLocation: defaultLoc,
            evidence: `Tìm thấy trong mục Đáp án (Câu ${qNum}: ${opt})`,
          });
          continue;
        }

        // Nếu có "Câu 3: Hướng dẫn giải: ... Đáp số: 24,5 cm" -> lấy phần sau "Đáp số:"
        const nestedAnsMatch = seg.match(
          /^(?:Câu\s*)?(\d{1,4})\s*[:.\-)]\s*[\s\S]*?\b(?:Đáp\s*án|Đáp\s*số|KQ|Kết\s*quả)\s*[:=\->]\s*([^\n]+)$/i
        );
        const shortMatch = seg.match(/^(?:Câu\s*)?(\d{1,4})\s*[:.\-)]\s*(.{1,400})$/i);
        if (nestedAnsMatch || shortMatch) {
          const qNum = Number((nestedAnsMatch || shortMatch)![1]);
          let rawVal = (nestedAnsMatch ? nestedAnsMatch[2] : shortMatch![2])
            .replace(/[;|]+$/, '')
            .trim();
          rawVal = rawVal.replace(/^(?:Đáp\s*án|Đáp\s*số|Trả\s*lời|KQ|Kết\s*quả)\s*[:=\->]\s*/i, '').trim();
          if (qNum > 0 && rawVal && !/^[A-F]$/i.test(rawVal)) {
            const norm = normalizeShortAnswerCandidates(rawVal);
            if (norm.acceptedAnswers.length > 0) {
              storeKey(qNum, {
                shortAnswers: norm.acceptedAnswers,
                acceptedUnit: norm.acceptedUnit,
                numericTolerance: norm.numericTolerance,
                answerLocation: defaultLoc,
                evidence: `Tìm thấy trong mục Đáp án (Câu ${qNum}: ${rawVal})`,
              });
            }
          }
        }
      }
    }
  }

  return {
    bySectionAndNumber,
    byPageAndNumber,
    byTypeAndNumber,
    globalByNumber,
    sectionCount: maxSectionSeen,
  };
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
  answerKeyByPageKey: Map<string, DiscoveredAnswerEntry>;
  answerKeyByTypeKey: Map<string, DiscoveredAnswerEntry>;
  answerKeyByNumber: Map<number, DiscoveredAnswerEntry>;
  sectionCount: number;
  scanPagesPendingOcr: number[];
} {
  const { bySectionAndNumber, byPageAndNumber, byTypeAndNumber, globalByNumber, sectionCount } =
    extractScopedDocumentAnswerKeys(annotatedText);
  const lines = preprocessAnnotatedLines(annotatedText);
  const cleanAllText = stripFormattingMarkers(annotatedText);
  const docHasExplicitCau = /\bC[aâ]u(?:\s+s[oố])?\s*\d+/i.test(cleanAllText);

  const blocks: SourceQuestionBlock[] = [];
  const blocksByScopedKey = new Map<string, SourceQuestionBlock>();
  const blocksByNumber = new Map<number, SourceQuestionBlock>();
  const scanPagesPendingOcr: number[] = [];

  let currentPage = 'Trang 1';
  let currentPageNumber = 1;
  let currentSectionIndex = 1;
  let seenQuestionInCurrentSection = false;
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
  let currentStartPageNumber = 1;
  let currentEndPage = 'Trang 1';

  const buildSectionTitle = (): string => {
    const parts = [currentChapterTitle, currentLessonTitle].filter(Boolean);
    return parts.length > 0 ? parts.join(' · ') : currentSectionTitle;
  };

  const flushBlock = () => {
    if (currentLines.length === 0) return;
    const rawExcerpt = currentLines.join('\n').trim();
    if (!rawExcerpt) return;

    const {
      markedOptions,
      markedStatements,
      markingDetails,
      answerSourceHint,
      answerLocationHint,
      inlineAnswer,
    } = inspectDeterministicOptionsFromBlock(rawExcerpt);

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

    const spansMultiplePages = Boolean(currentEndPage && currentEndPage !== currentStartPage);
    const pageLabel = spansMultiplePages
      ? `${currentStartPage}–${currentEndPage.replace(/^(Trang|Slide)\s+/i, '')}`
      : currentStartPage;

    const block: SourceQuestionBlock = {
      sectionIndex: currentSectionIndex,
      sectionTitle: buildSectionTitle(),
      orderNumber: currentOrder,
      pageNumber: currentStartPageNumber,
      pageLabel,
      endPageLabel: spansMultiplePages ? currentEndPage : undefined,
      spansMultiplePages,
      rawExcerpt,
      sharedContext,
      typeHint: currentTypeHint,
      markedOptions,
      markedStatements,
      markingDetails,
      answerSourceHint,
      answerLocationHint,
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
      if (/(?:^|\s|\||;)(?:\*{1,2}|[✓✔])?\s*(?:\([A-Fa-d]\)|[A-Fa-d]\s*[.):])\s+\S+/.test(nxt)) {
        return true;
      }
      if (/^(?:Đáp\s*án(?:\s*đúng)?|Đáp\s*số|ĐA|Key|Kết\s*quả|KQ|Trả\s*lời)\s*(?:[:=\->]|$)/i.test(nxt)) {
        return true;
      }
    }
    return false;
  };

  const currentBlockHasOptionsOrAnswer = (): boolean =>
    currentLines.some((l) => {
      const cl = stripFormattingMarkers(l).trim();
      return (
        /^(?:\*{1,2}|[✓✔])?\s*(?:\([A-F]\)|[A-F]\s*[.):])\s*\S+/.test(cl) ||
        STANDALONE_ANSWER_LABEL_REGEX.test(cl) ||
        /^(?:Đáp\s*án(?:\s*đúng)?|Đáp\s*số|ĐA|Đ\/a|Key|Kết\s*quả|KQ|Trả\s*lời)\s*[:=\->]/i.test(cl)
      );
    });

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const trimmed = lines[lineIdx];
    const pageMatch = trimmed.match(PAGE_HEADER_REGEX);
    if (pageMatch) {
      currentPageNumber = Number(pageMatch[2]) || currentPageNumber;
      currentPage = `${pageMatch[1]} ${pageMatch[2]}`;
      if (currentLines.length > 0) {
        currentEndPage = currentPage;
      }
      if (pageMatch[3] && /SCAN_NO_TEXT_LAYER/i.test(pageMatch[3])) {
        const pNum = Number(pageMatch[2]);
        if (Number.isFinite(pNum) && !scanPagesPendingOcr.includes(pNum)) {
          scanPagesPendingOcr.push(pNum);
        }
      }
      continue;
    }

    const cleanLine = stripFormattingMarkers(trimmed).trim();
    if (!cleanLine || cleanPageFooterLine(cleanLine)) continue;

    // 1. Bảng đáp án (cuối trang, từng bài hoặc toàn cục) — KHÔNG cắt câu trả lời ngắn có nhãn "Đáp án\n<nội dung>"
    if (
      isDocumentAnswerSectionHeader(cleanLine, {
        insideOpenQuestion: currentLines.length > 0,
        lines,
        lineIdx,
      })
    ) {
      flushBlock();
      collectingSharedContext = false;
      inAnswerSection = true;
      continue;
    }

    // 2. Chương / Phần lớn (đồng bộ chính xác sectionIndex với extractScopedDocumentAnswerKeys)
    if (CHAPTER_OR_PART_REGEX.test(cleanLine) || PART_ROMAN_REGEX.test(cleanLine)) {
      if (inAnswerSection && PART_ROMAN_REGEX.test(cleanLine) && nextLinesLookLikeKeyTable(lines, lineIdx)) {
        continue;
      }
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
      if (seenQuestionInCurrentSection) {
        currentSectionIndex += 1;
        seenQuestionInCurrentSection = false;
      }
      if (CHAPTER_OR_PART_REGEX.test(cleanLine)) {
        currentChapterTitle = cleanLine;
        currentLessonTitle = '';
      } else {
        currentSectionTitle = cleanLine;
        const partHint = detectSectionTypeHintFromTitle(cleanLine);
        if (partHint) currentTypeHint = partHint;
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
        if (seenQuestionInCurrentSection) {
          currentSectionIndex += 1;
          seenQuestionInCurrentSection = false;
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

    const bareNumVal = bareNumMatch ? Number(bareNumMatch[1]) : undefined;
    const insideSubListOfExplicitQ = Boolean(
      docHasExplicitCau &&
        currentLines.length > 0 &&
        currentOrder !== undefined &&
        !hasInlineOpts &&
        !(currentBlockHasOptionsOrAnswer() && bareNumVal === currentOrder + 1)
    );

    const bareIsSafeQuestion = Boolean(
      bareNumMatch &&
        bareNumVal !== undefined &&
        bareNumVal >= 1 &&
        bareNumVal <= 2000 &&
        !insideSubListOfExplicitQ &&
        (!collectingSharedContext || upcomingOpts || hasInlineOpts) &&
        (currentLines.length === 0 ||
          currentOrder === undefined ||
          bareNumVal === currentOrder + 1 ||
          upcomingOpts ||
          hasInlineOpts ||
          (/\bA\s*[.)]\s+/.test(cleanLine) ||
            (bareNumVal > currentOrder && bareNumVal <= currentOrder + 5 && /\?\s*$/.test(cleanLine))))
    );

    const detectedQNum = explicitQMatch
      ? Number(explicitQMatch[1])
      : baiQMatch
      ? Number(baiQMatch[1])
      : bareIsSafeQuestion && bareNumMatch
      ? bareNumVal
      : undefined;

    if (inAnswerSection) {
      const restAfterExplicit = explicitQMatch ? cleanLine.slice(explicitQMatch[0].length).trim() : '';
      const isCompactKeyLine = Boolean(
        explicitQMatch &&
          (/^[A-F]$/i.test(restAfterExplicit) ||
            /^[ĐS][\s,\-\/]+[ĐS]/i.test(restAfterExplicit) ||
            (/^-?\d+(?:[.,]\d+)?(?:\s*[a-z°%μΩ²³\/]+)?[;,]?$/i.test(restAfterExplicit) &&
              !hasInlineOpts &&
              !upcomingOpts &&
              !/\?\s*$/.test(cleanLine)))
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
      seenQuestionInCurrentSection = true;
      currentStartPage = currentPage;
      currentStartPageNumber = currentPageNumber;
      currentEndPage = currentPage;
      currentLines = [trimmed];
    } else if (currentLines.length > 0) {
      currentEndPage = currentPage;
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
    answerKeyByPageKey: byPageAndNumber,
    answerKeyByTypeKey: byTypeAndNumber,
    answerKeyByNumber: globalByNumber,
    sectionCount,
    scanPagesPendingOcr,
  };
}

interface SplitQuestionTail {
  bodyText: string;
  answerText: string;
  explanationText: string;
}

const LINE_ANSWER_HEADER_REGEX =
  /^(?:Đáp\s*án(?:\s+(?:đúng|tham\s+khảo|gợi\s+ý|chi\s+tiết))?|Đáp\s*số|Gợi\s*ý(?:\s+trả\s+lời)?|Trả\s*lời|Kết\s*quả|ĐA|Đ\/a|KQ|Key)\s*[:=\->]\s*([\s\S]*)$/i;
const LINE_EXPLANATION_HEADER_REGEX =
  /^(?:Lời\s+giải(?:\s+chi\s+tiết)?|Hướng\s+dẫn(?:\s+(?:giải|trả\s+lời|chấm))?|Giải\s+thích)\s*(?:[:=\->]\s*([\s\S]*)|$)$/i;

/**
 * Tách phần đề bài/phương án khỏi phần Đáp án + Lời giải đi kèm bên dưới câu
 * (hỗ trợ cả "Đáp án: ..." trên 1 dòng lẫn "Đáp án\n<nội dung nhiều dòng bên dưới>" dài >100 ký tự).
 */
export function splitInlineAnswerAndExplanation(rawText: string): SplitQuestionTail {
  const lines = rawText.split(/\r?\n/);
  let answerStartIdx = -1;
  let explanationStartIdx = -1;
  const answerLines: string[] = [];
  const explanationLines: string[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cleanLine = stripFormattingMarkers(lines[i]).trim();
    if (!cleanLine) {
      if (explanationStartIdx >= 0) explanationLines.push('');
      else if (answerStartIdx >= 0) answerLines.push('');
      continue;
    }

    const expMatch = cleanLine.match(LINE_EXPLANATION_HEADER_REGEX);
    if (expMatch && explanationStartIdx === -1) {
      explanationStartIdx = i;
      const inlineExp = (expMatch[1] || '').trim();
      if (inlineExp) explanationLines.push(inlineExp);
      continue;
    }

    if (explanationStartIdx >= 0 && answerStartIdx === -1) {
      // Nếu đang trong Lời giải nhưng sau đó có dòng "Đáp số: ..." / "Đáp án: ..."
      const ansInExp = cleanLine.match(LINE_ANSWER_HEADER_REGEX);
      if (ansInExp && ansInExp[1].trim()) {
        answerStartIdx = i;
        answerLines.push(ansInExp[1].trim());
        continue;
      }
      explanationLines.push(cleanLine);
      continue;
    }

    if (explanationStartIdx >= 0) {
      explanationLines.push(cleanLine);
      continue;
    }

    if (answerStartIdx === -1) {
      if (STANDALONE_ANSWER_LABEL_REGEX.test(cleanLine)) {
        answerStartIdx = i;
        continue;
      }
      const inlineAnsMatch = cleanLine.match(LINE_ANSWER_HEADER_REGEX);
      if (inlineAnsMatch) {
        answerStartIdx = i;
        if (inlineAnsMatch[1].trim()) answerLines.push(inlineAnsMatch[1].trim());
        continue;
      }
      // Dạng "Đáp án 12,5 cm" hoặc "Đáp án là 12,5 cm" hoặc "Đáp số 50" (không có dấu ":" ở đầu dòng)
      const spaceAnsMatch = cleanLine.match(/^(?:Đáp\s*án(?:\s+đúng)?|Đáp\s*số)\s+(?:là\s+)?([^\n]+)$/i);
      if (
        spaceAnsMatch &&
        !/^(?:nào|gì|sau\s+đây|trên|dưới|của|là\s+đúng)\b/i.test(spaceAnsMatch[1].trim()) &&
        !/\?\s*$/.test(cleanLine)
      ) {
        answerStartIdx = i;
        answerLines.push(spaceAnsMatch[1].trim());
        continue;
      }
    } else {
      answerLines.push(cleanLine);
    }
  }

  let bodyEndIdx = lines.length;
  if (answerStartIdx >= 0) bodyEndIdx = Math.min(bodyEndIdx, answerStartIdx);
  if (explanationStartIdx >= 0) bodyEndIdx = Math.min(bodyEndIdx, explanationStartIdx);

  let bodyText = lines.slice(0, bodyEndIdx).join('\n').trim();
  let answerText = answerLines.join('\n').trim();
  const explanationText = explanationLines.join('\n').trim();

  // Hỗ trợ đáp án viết cuối dòng duy nhất: "Câu 5: Tính x? (Đáp án: 5)" hoặc "... | Đáp án: 5" hoặc "Câu 5: x=?   Đáp án: 5"
  if (!answerText) {
    const parenEnd = bodyText.match(
      /^(.*?)\(\s*(?:Đáp\s*án|Đáp\s*số|KQ|Key)\s*[:=\->]\s*([^)\n]{1,120})\s*\)\s*$/is
    );
    if (parenEnd && stripFormattingMarkers(parenEnd[1]).trim().length >= 3) {
      bodyText = parenEnd[1].trim();
      answerText = stripFormattingMarkers(parenEnd[2]).trim();
    } else {
      const pipeOrTabEnd = bodyText.match(
        /^([\s\S]*?)(?:\s{2,}|\||\t)\s*(?:Đáp\s*án(?:\s*đúng)?|Đáp\s*số|ĐA|Đ\/a|Key|Kết\s*quả|KQ|Trả\s*lời)\s*[:=\->]\s*([^\n]+)$/i
      );
      if (pipeOrTabEnd && stripFormattingMarkers(pipeOrTabEnd[1]).trim().length >= 3) {
        bodyText = pipeOrTabEnd[1].trim();
        answerText = stripFormattingMarkers(pipeOrTabEnd[2]).trim();
      }
    }
  }

  // Fallback nếu chỉ có Lời giải và bên trong có dòng kết luận "=> ..." / "Vậy ..."
  if (!answerText && explanationText) {
    const lastExpLine = explanationText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() || '';
    const arrowMatch = lastExpLine.match(/(?:=>|Suy\s+ra|Vậy)\s*(?:đáp\s*(?:án|số)\s*(?:là|:)?\s*)?([^\n;]{1,80}?)[.!]?\s*$/i);
    if (arrowMatch) {
      answerText = arrowMatch[1].trim();
    }
  }

  return { bodyText, answerText, explanationText };
}

interface OptionBoundaryMatch {
  key: OptionKey;
  index: number;
  textStart: number;
  strongBoundary: boolean;
  precededByGeometryOrNoun: boolean;
}

const GEOMETRY_OR_NOUN_BEFORE_OPT_REGEX =
  /\b(?:điểm|đoạn|cạnh|góc|mặt|đỉnh|tia|tại|từ|đến|qua|nhóm|hạng|mục|loại|vitamin|chất|hình|hệ|bảng|phần|câu|bài|chữ|tên|cột|hàng|dòng|lớp|phân\s+nhóm)\s*$/i;

/**
 * Tìm dãy ranh giới phương án A..F (hoặc a..d) đáng tin cậy nhất,
 * tránh bắt nhầm "điểm A. Tính...", "vitamin A. Khi..." ở giữa câu hỏi.
 */
function findBestOptionBoundaries(
  text: string,
  options: { caseMode: 'upper' | 'both' | 'lower'; enforceOrder: boolean; allowParens?: boolean }
): OptionBoundaryMatch[] {
  const keyClass =
    options.caseMode === 'upper'
      ? '[A-F]'
      : options.caseMode === 'lower'
      ? '[a-d]'
      : '[A-Fa-d]';

  // Hỗ trợ: A. text, A) text, (A) text, [A] text, và A.text ở đầu dòng/sau '|'
  const tokenRegex = new RegExp(
    `(^|\\r?\\n|\\||;|\\t|\\s{2,}|\\s)(?:\\*{1,2}|[✓✔])?\\s*(?:([(\\[])(${keyClass})[)\\]]\\s*(?:[.):]\\s*)?|(${keyClass})\\s*[.):](?:\\s+|(?=[A-ZÀ-Ỹ0-9(\"'“\\-])))`,
    'gm'
  );

  const rawMatches: OptionBoundaryMatch[] = [];
  let m: RegExpExecArray | null;
  while ((m = tokenRegex.exec(text)) !== null) {
    const leadSep = m[1] || '';
    const keyChar = (m[3] || m[4] || '').toUpperCase() as OptionKey;
    if (!keyChar) continue;
    const matchStart = m.index + leadSep.length;
    const textStart = m.index + m[0].length;
    const strongBoundary =
      matchStart === 0 ||
      leadSep === '\n' ||
      leadSep === '\r\n' ||
      leadSep === '|' ||
      leadSep === ';' ||
      leadSep === '\t' ||
      leadSep.length >= 2 ||
      Boolean(m[2]); // (A) / [A]

    // Nếu không có dấu cách sau dấu chấm (VD: "A.Hà Nội"), chỉ nhận tại ranh giới mạnh đầu dòng / '|'
    if (!/\s/.test(m[0].slice(-1)) && !strongBoundary) continue;

    const beforeCtx = text.slice(Math.max(0, matchStart - 24), matchStart);
    const precededByGeometryOrNoun = !strongBoundary && GEOMETRY_OR_NOUN_BEFORE_OPT_REGEX.test(beforeCtx);

    rawMatches.push({
      key: keyChar,
      index: matchStart,
      textStart,
      strongBoundary,
      precededByGeometryOrNoun,
    });
  }

  const startCandidates = rawMatches
    .map((rm, idx) => ({ rm, idx }))
    .filter((entry) => entry.rm.key === 'A');

  if (startCandidates.length === 0) return [];

  let bestSeq: OptionBoundaryMatch[] = [];
  let bestScore = -Infinity;

  for (const cand of startCandidates) {
    const seq: OptionBoundaryMatch[] = [cand.rm];
    for (let j = cand.idx + 1; j < rawMatches.length; j++) {
      const nxt = rawMatches[j];
      if (seq.some((s) => s.key === nxt.key)) continue;
      if ((nxt.key === 'E' || nxt.key === 'F') && !seq.some((s) => s.key === 'D')) continue;
      if (options.enforceOrder) {
        const prev = seq[seq.length - 1];
        if (OPTION_ORDER[nxt.key] < OPTION_ORDER[prev.key]) continue;
      }
      // Tránh gộp nếu một mục phía sau nằm trong câu hỏi trước? Đã chọn startIdx = A nên A->B->C->D
      seq.push(nxt);
    }

    if (seq.length < 2) continue;
    // Ngăn câu tự luận ngắn như "Cho điểm A. Nếu điểm B. Tính AB?" biến nhầm thành trắc nghiệm 2 phương án A/B
    if (
      seq.length === 2 &&
      (seq[0].precededByGeometryOrNoun || seq[1].precededByGeometryOrNoun || (!seq[0].strongBoundary && !seq[1].strongBoundary))
    ) {
      continue;
    }

    const strongCount = seq.filter((s) => s.strongBoundary).length;
    const hasABCD = ['A', 'B', 'C', 'D'].every((k) => seq.some((s) => s.key === k));
    const nounPenalty = seq.filter((s) => s.precededByGeometryOrNoun).length * 30;
    const allStrongBonus = strongCount === seq.length ? 25 : strongCount * 4;
    const score =
      seq.length * 12 +
      allStrongBonus +
      (hasABCD ? 18 : 0) -
      nounPenalty +
      cand.rm.index * 0.001; // nếu cùng chất lượng, ưu tiên cụm phương án thực sự thay vì ký tự lạc đầu câu

    if (score > bestScore) {
      bestScore = score;
      bestSeq = seq;
    }
  }

  return bestSeq;
}

/**
 * Tách một đoạn câu hỏi thành các vùng phương án A, B, C, D (hỗ trợ nhiều dòng, 1 dòng, hoặc trong bảng " | ")
 * rồi tìm MỌI dấu gạch chân (đen/đỏ), chữ đỏ, chữ màu nhấn, tô sáng nằm bên trong từng phương án.
 * Tuyệt đối KHÔNG coi chữ in đậm hay phần gạch chân nằm ở ĐỀ BÀI (trước phương án A.) là đáp án.
 */
export function inspectDeterministicOptionsFromBlock(rawExcerpt: string): {
  markedOptions: Array<OptionKey>;
  markedStatements: Array<'a' | 'b' | 'c' | 'd'>;
  markingDetails: string[];
  answerSourceHint?: AnswerSource;
  answerLocationHint?: AnswerLocation;
  inlineAnswer?: DiscoveredAnswerEntry;
} {
  const foundSet = new Set<OptionKey>();
  const strongSet = new Set<OptionKey>(); // Gạch chân / Chữ đỏ / Tô sáng / Ký hiệu * ✓
  const weakColorSet = new Set<OptionKey>(); // CHỮ_MÀU khác đen
  const markingDetails: string[] = [];
  let primarySource: AnswerSource | undefined;
  let primaryLocation: AnswerLocation | undefined;

  const { bodyText: rawBodyExcerpt, answerText: rawInlineAnswerText } =
    splitInlineAnswerAndExplanation(rawExcerpt);

  // Hỗ trợ cả [[GẠCH_CHÂN:A.]] Nội dung lẫn [[GẠCH_CHÂN:A. Nội dung]] lẫn A. Nội dung
  const optionLabelRegex =
    /(?:(?:^|[\s\n|;])(?:\*{1,2}|[✓✔])?\s*(?:\[\[(?:GẠCH_CHÂN_ĐỎ|GẠCH_CHÂN|CHỮ_ĐỎ|CHỮ_MÀU|TÔ_SÁNG|TÔ_ĐỎ)(?:\+[^:]+)?:\s*)?|\[\[(?:GẠCH_CHÂN_ĐỎ|GẠCH_CHÂN|CHỮ_ĐỎ|CHỮ_MÀU|TÔ_SÁNG|TÔ_ĐỎ)(?:\+[^:]+)?:\s*)([A-F])(?:\]\])?\s*[.):](?:\]\])?\s*/gm;

  const rawBounds: Array<{ key: OptionKey; index: number; prefixHadStar: boolean; strong: boolean }> = [];
  let optMatch: RegExpExecArray | null;
  while ((optMatch = optionLabelRegex.exec(rawBodyExcerpt)) !== null) {
    const key = optMatch[1].toUpperCase() as OptionKey;
    const prefixHadStar = /[*✓✔]/.test(optMatch[0]);
    const lead = optMatch[0][0] || '';
    const strong =
      optMatch.index === 0 || lead === '\n' || lead === '|' || lead === ';' || optMatch[0].startsWith('[[');
    rawBounds.push({ key, index: optMatch.index, prefixHadStar, strong });
  }

  // Chọn chuỗi bắt đầu từ 'A' có ranh giới sạch nhất (tránh "điểm A. Tính")
  let boundaries: Array<{ key: OptionKey; index: number; prefixHadStar: boolean }> = [];
  let bestBoundScore = -Infinity;
  for (let i = 0; i < rawBounds.length; i++) {
    if (rawBounds[i].key !== 'A') continue;
    const seq: Array<{ key: OptionKey; index: number; prefixHadStar: boolean; strong: boolean }> = [rawBounds[i]];
    for (let j = i + 1; j < rawBounds.length; j++) {
      const k = rawBounds[j].key;
      if ((k === 'E' || k === 'F') && !seq.some((b) => b.key === 'D')) continue;
      if (seq.some((b) => b.key === k)) continue;
      seq.push(rawBounds[j]);
    }
    const sc = seq.length * 10 + seq.filter((b) => b.strong).length * 6;
    if (sc > bestBoundScore) {
      bestBoundScore = sc;
      boundaries = seq.map(({ key, index, prefixHadStar }) => ({ key, index, prefixHadStar }));
    }
  }

  for (let i = 0; i < boundaries.length; i++) {
    const start = boundaries[i].index;
    const end = i + 1 < boundaries.length ? boundaries[i + 1].index : rawBodyExcerpt.length;
    const span = rawBodyExcerpt.slice(start, end);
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
          primaryLocation =
            anyTag === 'TÔ_SÁNG'
              ? 'inline_highlight'
              : anyTag === 'CHỮ_ĐỎ' || anyTag === 'TÔ_ĐỎ'
              ? 'inline_color'
              : 'inline_underline';
        }
      } else {
        weakColorSet.add(key);
        markingDetails.push(`${key} có màu chữ nhấn ("${snippet}")`);
      }
    } else if (boundaries[i].prefixHadStar) {
      strongSet.add(key);
      foundSet.add(key);
      markingDetails.push(`${key} được đánh dấu * / ✓ trực tiếp trong đề`);
      if (!primarySource) {
        primarySource = 'teacher_symbol';
        primaryLocation = 'inline_symbol';
      }
    } else if (/\((?:đúng|chọn)\)|\[(?:đúng|x)\]/i.test(span)) {
      strongSet.add(key);
      foundSet.add(key);
      markingDetails.push(`${key} có ghi chú (Đúng)`);
      if (!primarySource) {
        primarySource = 'teacher_symbol';
        primaryLocation = 'inline_symbol';
      }
    }
  }

  // Fallback: chỉ nhận dấu mạnh khi CHỮ_MÀU xuất hiện ở 1 phương án duy nhất
  if (strongSet.size === 0 && weakColorSet.size === 1) {
    const [onlyColorKey] = Array.from(weakColorSet);
    foundSet.add(onlyColorKey);
    primarySource = primarySource || 'teacher_color';
    primaryLocation = primaryLocation || 'inline_color';
  } else if (strongSet.size === 0 && weakColorSet.size === 2 && boundaries.length >= 3) {
    for (const k of weakColorSet) foundSet.add(k);
    primarySource = 'teacher_color';
    primaryLocation = 'inline_color';
  }

  // Fallback bổ sung cho thẻ [[GẠCH_CHÂN:A. Nội dung]] / [[GẠCH_CHÂN:A.]] thiếu khoảng trắng sau dấu chấm
  const searchFrom = boundaries.length > 0 ? boundaries[0].index : 0;
  const optionRegion = rawBodyExcerpt.slice(searchFrom);
  const directMarkerRegex = new RegExp(MARKER_REGEX.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = directMarkerRegex.exec(optionRegion)) !== null) {
    const tag = m[1];
    if (tag === 'CHỮ_MÀU') continue;
    const inside = m[2].trim();
    const beforeSnippet = optionRegion.slice(Math.max(0, m.index - 20), m.index);

    const optInside = inside.match(/^\s*([A-F])\s*[.)]/i);
    const optSingle = inside.match(/^\s*([A-F])\s*$/i);
    const optBefore = beforeSnippet.match(/(?:^|[\s\n|])([A-F])\s*[.):]\s*$/i);

    const detected = (optInside?.[1] || optSingle?.[1] || optBefore?.[1])?.toUpperCase() as
      | OptionKey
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
        primaryLocation =
          tag === 'TÔ_SÁNG'
            ? 'inline_highlight'
            : tag === 'CHỮ_ĐỎ' || tag === 'TÔ_ĐỎ'
            ? 'inline_color'
            : 'inline_underline';
      }
    }
  }

  // Kiểm tra đánh dấu định dạng trên các nhận định Đúng/Sai dạng a) b) c) d)
  const markedStmtSet = new Set<'a' | 'b' | 'c' | 'd'>();
  const tfSpanRegex = /(?:^|[\s\n|])(?:\[\[(?:GẠCH_CHÂN_ĐỎ|GẠCH_CHÂN|CHỮ_ĐỎ|CHỮ_MÀU|TÔ_SÁNG|TÔ_ĐỎ)(?:\+[^:]+)?:\s*)?([a-d])(?:\]\])?\s*[).:](?:\]\])?\s+/gm;
  const tfBounds: Array<{ key: 'a' | 'b' | 'c' | 'd'; index: number }> = [];
  let tfb: RegExpExecArray | null;
  while ((tfb = tfSpanRegex.exec(rawBodyExcerpt)) !== null) {
    const k = tfb[1].toLowerCase() as 'a' | 'b' | 'c' | 'd';
    if (tfBounds.length === 0 && k !== 'a') continue;
    if (tfBounds.some((b) => b.key === k)) continue;
    const prevKey = tfBounds.length > 0 ? tfBounds[tfBounds.length - 1].key : undefined;
    if (prevKey && k.charCodeAt(0) < prevKey.charCodeAt(0)) continue;
    tfBounds.push({ key: k, index: tfb.index });
  }
  for (let i = 0; i < tfBounds.length; i++) {
    const start = tfBounds[i].index;
    const end = i + 1 < tfBounds.length ? tfBounds[i + 1].index : rawBodyExcerpt.length;
    const span = rawBodyExcerpt.slice(start, end);
    const hasStrong = Array.from(span.matchAll(new RegExp(MARKER_REGEX.source, 'g'))).some(
      (mr) => mr[1] !== 'CHỮ_MÀU'
    );
    if (hasStrong) {
      markedStmtSet.add(tfBounds[i].key);
    }
  }

  const cleanExcerpt = stripFormattingMarkers(rawExcerpt);
  let inlineAnswer: DiscoveredAnswerEntry | undefined;

  if (rawInlineAnswerText) {
    const ansTrimmed = rawInlineAnswerText.trim();
    // 1. Đáp án trắc nghiệm (VD: "B", "Chọn B", "B. Hà Nội", "Đáp án B")
    const mcInline =
      ansTrimmed.match(/^(?:(?:Chọn|Đáp\s*án(?:\s*đúng)?(?:\s*là)?)\s*[:=\->]?\s*)?([A-F])(?:\s*$|\s*[.)(]|\s*[-–:]\s*)/i);
    if (mcInline && boundaries.length >= 2) {
      const opt = mcInline[1].toUpperCase() as OptionKey;
      inlineAnswer = {
        mcOption: opt,
        answerLocation: 'below_question',
        evidence: `Tìm thấy ghi chú đáp án ngay bên dưới câu: "${ansTrimmed.slice(0, 60)}"`,
      };
    } else {
      // 2. Đáp án Đúng/Sai ngay dưới câu (VD: "a-Đ, b-S, c-Đ, d-S" hoặc "Đ S Đ S" hoặc nhiều dòng a) Đúng...)
      const tfLineMatches = Array.from(
        ansTrimmed.matchAll(/(?:^|[\s,;\n|])([abcd])\s*[:.\-\/)]?\s*(Đ(?:úng)?|S(?:ai)?|T(?:rue)?|F(?:alse)?)(?=$|[\s,;\n|.])/gi)
      );
      if (tfLineMatches.length >= 2) {
        const arr: Array<boolean | null> = [null, null, null, null];
        for (const tm of tfLineMatches) {
          const idx = tm[1].toLowerCase().charCodeAt(0) - 97;
          if (idx >= 0 && idx < 4) arr[idx] = /^[ĐT]/i.test(tm[2].trim());
        }
        if (arr.filter((v) => v !== null).length >= 2) {
          inlineAnswer = {
            tfAnswers: arr,
            answerLocation: 'below_question',
            evidence: `Tìm thấy đáp án Đúng/Sai ngay dưới câu: "${ansTrimmed.slice(0, 60)}"`,
          };
        }
      } else if (/^[ĐSđs](?:[\s,\-\/]*[ĐSđs]){1,3}$|^(?:Đúng|Sai)(?:[\s,\-\/]+(?:Đúng|Sai)){1,3}$/i.test(ansTrimmed)) {
        const tokens = ansTrimmed.match(/(?:Đúng|Sai|[ĐS])/gi) || [];
        if (tokens.length >= 2) {
          inlineAnswer = {
            tfAnswers: tokens.slice(0, 4).map((t) => /^đ/i.test(t.trim())),
            answerLocation: 'below_question',
            evidence: `Tìm thấy đáp án Đúng/Sai ngay dưới câu: "${ansTrimmed}"`,
          };
        }
      }

      // 3. Đáp án Trả lời ngắn ngay dưới câu (1 hoặc nhiều dòng, KHÔNG giới hạn 100 ký tự)
      if (!inlineAnswer) {
        const norm = normalizeShortAnswerCandidates(ansTrimmed, cleanExcerpt);
        if (norm.acceptedAnswers.length > 0) {
          inlineAnswer = {
            shortAnswers: norm.acceptedAnswers,
            acceptedUnit: norm.acceptedUnit,
            numericTolerance: norm.numericTolerance,
            answerLocation: 'below_question',
            evidence: `Tìm thấy đáp án ngay dưới câu: "${ansTrimmed.slice(0, 120)}${ansTrimmed.length > 120 ? '...' : ''}"`,
          };
        }
      }
    }
  }

  return {
    markedOptions: Array.from(foundSet).sort((a, b) => OPTION_ORDER[a] - OPTION_ORDER[b]),
    markedStatements: Array.from(markedStmtSet),
    markingDetails,
    answerSourceHint: primarySource,
    answerLocationHint: primaryLocation,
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
  markedOptions: Array<OptionKey>,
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

export function isAnswerEntryCompatibleWithType(
  entry: DiscoveredAnswerEntry | undefined,
  type: QuestionType
): boolean {
  if (!entry) return false;
  if (type === 'multiple_choice') return Boolean(entry.mcOption);
  if (type === 'true_false') return Boolean(entry.tfAnswers && entry.tfAnswers.length > 0);
  return Boolean(entry.shortAnswers && entry.shortAnswers.length > 0);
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
  const multiSectionDoc = inventory.sectionCount > 1 || new Set(inventory.blocks.map((b) => b.sectionIndex)).size > 1;

  // Đếm số section dùng cùng 1 loại câu hỏi để tránh fall-back globalByNumber sai sang Bài/Phần khác
  const sectionsByDetectedKind = new Map<QuestionType, Set<number>>();
  for (const blk of inventory.blocks) {
    const clean = stripFormattingMarkers(blk.rawExcerpt);
    const { bodyText } = splitInlineAnswerAndExplanation(clean);
    const mcOpts = findBestOptionBoundaries(bodyText, { caseMode: 'upper', enforceOrder: false });
    const tfOpts = findBestOptionBoundaries(bodyText, { caseMode: 'lower', enforceOrder: true });
    const kind: QuestionType =
      blk.typeHint === 'true_false' || tfOpts.length >= 2
        ? 'true_false'
        : mcOpts.length >= 2
        ? 'multiple_choice'
        : 'short_answer';
    if (!sectionsByDetectedKind.has(kind)) sectionsByDetectedKind.set(kind, new Set());
    sectionsByDetectedKind.get(kind)!.add(blk.sectionIndex);
  }

  const resolveKeyForBlock = (
    blk: SourceQuestionBlock,
    targetType: QuestionType
  ): DiscoveredAnswerEntry | undefined => {
    if (blk.orderNumber === undefined) return undefined;
    const scopedKey = `${blk.sectionIndex}:${blk.orderNumber}`;
    const pageScopedKey =
      blk.pageNumber !== undefined ? `${blk.pageNumber}:${blk.orderNumber}` : '';
    const typeScopedKey = `${targetType}:${blk.orderNumber}`;

    const pageHit = pageScopedKey ? inventory.answerKeyByPageKey.get(pageScopedKey) : undefined;
    if (isAnswerEntryCompatibleWithType(pageHit, targetType)) return pageHit;

    const secHit = inventory.answerKeyByScopedKey.get(scopedKey);
    if (isAnswerEntryCompatibleWithType(secHit, targetType)) return secHit;

    // Nếu không có scoped key theo Bài/Phần, kiểm tra key theo Dạng câu hỏi (chỉ fallback khi loại câu này chỉ nằm ở 1 phần duy nhất)
    const distinctSectionsForType = sectionsByDetectedKind.get(targetType)?.size ?? 1;
    if (distinctSectionsForType <= 1) {
      const typeHit = inventory.answerKeyByTypeKey.get(typeScopedKey);
      if (isAnswerEntryCompatibleWithType(typeHit, targetType)) return typeHit;
    }

    // Fallback globalByNumber / providedAnswerKeys: chỉ dùng khi đúng loại VÀ không đụng độ nhiều phần
    const providedHit = providedAnswerKeys?.get(blk.orderNumber);
    if (isAnswerEntryCompatibleWithType(providedHit, targetType)) {
      if (!multiSectionDoc || distinctSectionsForType <= 1) {
        return providedHit;
      }
    }

    const globalHit = inventory.answerKeyByNumber.get(blk.orderNumber);
    if (isAnswerEntryCompatibleWithType(globalHit, targetType) && !multiSectionDoc) {
      return globalHit;
    }
    return undefined;
  };

  for (let bIdx = 0; bIdx < inventory.blocks.length; bIdx++) {
    const blk = inventory.blocks[bIdx];
    const cleanRaw = stripFormattingMarkers(blk.rawExcerpt);
    const { bodyText: cleanBody, explanationText } = splitInlineAnswerAndExplanation(cleanRaw);

    const {
      markedOptions,
      markedStatements = [],
      markingDetails,
      answerSourceHint,
      answerLocationHint,
      inlineAnswer,
    } = blk;
    const tempId = `det-s${blk.sectionIndex}-${blk.orderNumber ?? bIdx}-${bIdx}`;
    const isTrueFalseMarkedBlock =
      blk.typeHint === 'true_false' ||
      /\[TF4\]/i.test(cleanBody) ||
      /(?:trong\s+mỗi\s+ý\s*[a-d]|chọn\s+đúng\s*(?:hoặc|hay)\s*sai|trắc\s+nghiệm\s+đúng\s*[-–\/]?\s*sai|xác\s+định\s+(?:tính\s+)?đúng\s*\/?\s*sai|các\s+(?:mệnh\s+đề|phát\s+biểu|nhận\s+định)\s+sau\s+đúng\s*(?:hay|hoặc)\s*sai)/i.test(
        cleanBody.slice(0, 400)
      );

    // 0. Nếu là câu Đúng/Sai dạng [TF4] hoặc có câu dẫn Đúng/Sai dùng A., B., C., D.
    if (isTrueFalseMarkedBlock) {
      const tfFlexBounds = findBestOptionBoundaries(cleanBody, {
        caseMode: 'both',
        enforceOrder: true,
      });

      if (tfFlexBounds.length >= 2) {
        const keyEntry = resolveKeyForBlock(blk, 'true_false');
        const resolvedTfAnswers = keyEntry?.tfAnswers || inlineAnswer?.tfAnswers;
        const prompt = cleanBody.slice(0, tfFlexBounds[0].index).trim();
        const markedSet = new Set<string>([
          ...markedOptions.map((m) => m.toLowerCase()),
          ...markedStatements,
        ]);
        const hasAnyMarked = markedSet.size > 0 && markedSet.size < tfFlexBounds.length;
        const allMarkedConflict = markedSet.size >= tfFlexBounds.length && !resolvedTfAnswers;
        const statements: TrueFalseStatement[] = tfFlexBounds.map((pos, idx) => {
          const end = idx + 1 < tfFlexBounds.length ? tfFlexBounds[idx + 1].index : cleanBody.length;
          const rawSt = cleanBody.slice(pos.textStart, end).trim();
          const lowerKey = pos.key.toLowerCase() as 'a' | 'b' | 'c' | 'd';
          let isTrue: boolean | null = resolvedTfAnswers?.[idx] ?? null;
          if (isTrue === null && !allMarkedConflict) {
            if (/\(\s*Đ(?:úng)?\s*\)|\[\s*Đ(?:úng)?\s*\]|\-\s*Đ(?:úng)?\s*$/i.test(rawSt)) isTrue = true;
            else if (/\(\s*S(?:ai)?\s*\)|\[\s*S(?:ai)?\s*\]|\-\s*S(?:ai)?\s*$/i.test(rawSt)) isTrue = false;
            else if (hasAnyMarked) {
              isTrue = markedSet.has(lowerKey);
            }
          }
          const cleanedSt = rawSt
            .replace(/\(\s*(?:Đ(?:úng)?|S(?:ai)?)\s*\)|\[\s*(?:Đ(?:úng)?|S(?:ai)?)\s*\]/gi, '')
            .replace(/\|\s*$/, '')
            .trim();
          return { key: lowerKey, text: cleanedSt, isTrue };
        });

        const hasNull = statements.some((s) => s.isTrue === null);
        const teacherOriginalTf = hasNull
          ? null
          : statements.map((s) => `${s.key}-${s.isTrue ? 'Đ' : 'S'}`).join(', ');
        const tfSourceEntry = keyEntry || (inlineAnswer?.tfAnswers ? inlineAnswer : undefined);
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
          crossPageMerged: blk.spansMultiplePages,
          markingEvidence: allMarkedConflict
            ? 'Cảnh báo: tất cả nhận định đều có dấu đánh dấu định dạng, chưa rõ Đúng/Sai.'
            : tfSourceEntry?.evidence ||
              (hasAnyMarked
                ? `Câu Đúng/Sai: dấu đánh dấu ý đúng (${Array.from(markedSet).join(', ')})`
                : hasNull
                ? 'Chưa xác định đủ Đúng/Sai'
                : 'Nhận diện Đúng/Sai từ tài liệu'),
          teacherOriginalAnswer: teacherOriginalTf,
          answerSource: allMarkedConflict || hasNull
            ? 'none'
            : keyEntry
            ? 'document_answer_key'
            : hasAnyMarked
            ? answerSourceHint || 'teacher_underline'
            : 'teacher_symbol',
          answerOrigin: allMarkedConflict || hasNull ? 'unverified' : 'official_doc',
          answerLocation: allMarkedConflict || hasNull
            ? 'none'
            : tfSourceEntry?.answerLocation || answerLocationHint || 'inline_symbol',
          answerConfidence: allMarkedConflict || hasNull ? 'low' : 'high',
          issueCategory: allMarkedConflict ? 'conflict' : hasNull ? 'unanswered' : undefined,
          reviewStatus: allMarkedConflict ? 'needs_review' : hasNull ? 'unanswered' : 'identified',
          needsReview: allMarkedConflict || hasNull,
          reviewReason: allMarkedConflict
            ? 'Tất cả nhận định Đúng/Sai đều được tô/gạch chân nên cần QTV xác nhận lại.'
            : hasNull
            ? 'Có nhận định a/b/c/d chưa rõ Đúng hay Sai.'
            : undefined,
        };
        const baseExpl = buildAlgorithmicBaselineExplanation(tfItem, sourceDocName);
        tfItem.explanation = baseExpl && explanationText
          ? { ...baseExpl, recognitionCue: `${explanationText} · ${baseExpl.recognitionCue}` }
          : baseExpl;
        drafts.push(tfItem);
        continue;
      }
    }

    // 1. Thử tách dạng Trắc nghiệm A, B, C, D (và E, F nếu có) — CHỈ xét phần body trước "Đáp án / Lời giải"
    const optPositions = findBestOptionBoundaries(cleanBody, {
      caseMode: 'upper',
      enforceOrder: false,
    });

    if (optPositions.length >= 2) {
      const keyEntry = resolveKeyForBlock(blk, 'multiple_choice');
      const prompt = cleanBody.slice(0, optPositions[0].index).trim();
      const rawOptions = optPositions.map((pos, idx) => {
        const end = idx + 1 < optPositions.length ? optPositions[idx + 1].index : cleanBody.length;
        let text = cleanBody.slice(pos.textStart, end).replace(/\|\s*$/, '').trim();
        text = text
          .replace(/(?:^|\n)\s*(?:Đáp\s*án(?:\s*đúng)?\s*[:=\->]|Đáp\s*án\s*đúng\b|ĐA\s*[:=\->]|Key\s*[:=\->])\s*[A-F]\b.*$/is, '')
          .replace(/\n(?:Trang\s+\d+\s*(?:\/\s*\d+)?|Page\s+\d+|-\s*\d+\s*-)\s*$/i, '')
          .trim();
        return { key: pos.key, text };
      });
      // Đưa phương án từ layout 2 cột (A | C \n B | D) về đúng thứ tự chuẩn A, B, C, D, [E, F]
      const options = [...rawOptions].sort((a, b) => OPTION_ORDER[a.key] - OPTION_ORDER[b.key]);

      const availableKeys = new Set(options.map((o) => o.key));
      let correctOption: OptionKey | null = null;
      let reviewStatus: QuestionReviewStatus = 'unanswered';
      let needsReview = true;
      let markingEvidence = 'Chưa thấy dấu gạch chân đen/đỏ, chữ màu, tô sáng hoặc bảng đáp án.';
      let reviewReason: string | undefined = 'Chưa xác định được đáp án đúng từ tài liệu gốc.';
      let answerSource: AnswerSource = 'none';
      let answerOrigin: AnswerOrigin = 'unverified';
      let answerLocation: AnswerLocation = 'none';
      let answerConfidence: 'high' | 'medium' | 'low' = 'low';
      let suspectedConflictReason: string | undefined;
      let issueCategory: ExtractionDraftItem['issueCategory'] = 'unanswered';

      const teacherOriginalAnswer = formatTeacherOriginalMc(markedOptions, inlineAnswer, keyEntry);

      if (markedOptions.length > 1) {
        reviewStatus = 'needs_review';
        needsReview = true;
        answerSource = answerSourceHint || 'teacher_underline';
        answerOrigin = 'unverified';
        answerLocation = answerLocationHint || 'inline_underline';
        answerConfidence = 'low';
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
          answerOrigin = 'unverified';
          answerLocation = answerLocationHint || 'inline_underline';
          suspectedConflictReason = `Dấu đánh dấu chỉ phương án ${markKey} nhưng câu chỉ có ${Array.from(availableKeys).join(', ')}.`;
          reviewReason = suspectedConflictReason;
          issueCategory = 'structure_anomaly';
        } else if (keyEntry?.mcOption && keyEntry.mcOption !== markKey) {
          reviewStatus = 'needs_review';
          needsReview = true;
          answerSource = answerSourceHint || 'teacher_underline';
          answerOrigin = 'unverified';
          answerLocation = answerLocationHint || 'inline_underline';
          markingEvidence = `${markingDetails[0]} · nhưng Bảng đáp án ghi ${keyEntry.mcOption}`;
          suspectedConflictReason = `Mâu thuẫn giữa đánh dấu trong đề (${markKey}) và bảng đáp án (${keyEntry.mcOption}).`;
          reviewReason = suspectedConflictReason;
          issueCategory = 'conflict';
        } else {
          correctOption = markKey;
          reviewStatus = 'identified';
          needsReview = false;
          answerSource = answerSourceHint || 'teacher_underline';
          answerOrigin = 'official_doc';
          answerLocation = answerLocationHint || 'inline_underline';
          answerConfidence = 'high';
          markingEvidence = markingDetails[0];
          reviewReason = undefined;
          issueCategory = undefined;
        }
      } else if (inlineAnswer?.mcOption) {
        if (keyEntry?.mcOption && keyEntry.mcOption !== inlineAnswer.mcOption) {
          reviewStatus = 'needs_review';
          needsReview = true;
          answerSource = 'teacher_symbol';
          answerOrigin = 'unverified';
          answerLocation = 'below_question';
          suspectedConflictReason = `Ghi chú trong câu (${inlineAnswer.mcOption}) mâu thuẫn bảng đáp án (${keyEntry.mcOption}).`;
          reviewReason = suspectedConflictReason;
          markingEvidence = `${inlineAnswer.evidence} · ${keyEntry.evidence}`;
          issueCategory = 'conflict';
        } else {
          correctOption = inlineAnswer.mcOption;
          reviewStatus = 'identified';
          needsReview = false;
          answerSource = 'teacher_symbol';
          answerOrigin = 'official_doc';
          answerLocation = 'below_question';
          answerConfidence = 'high';
          markingEvidence = inlineAnswer.evidence;
          reviewReason = undefined;
          issueCategory = undefined;
        }
      } else if (keyEntry?.mcOption) {
        if (!availableKeys.has(keyEntry.mcOption)) {
          reviewStatus = 'needs_review';
          needsReview = true;
          answerSource = 'document_answer_key';
          answerOrigin = 'unverified';
          answerLocation = keyEntry.answerLocation || 'doc_end_key';
          suspectedConflictReason = `Bảng đáp án ghi ${keyEntry.mcOption} nhưng không khớp các phương án hiện có.`;
          reviewReason = suspectedConflictReason;
          markingEvidence = keyEntry.evidence;
          issueCategory = 'conflict';
        } else {
          correctOption = keyEntry.mcOption;
          reviewStatus = 'identified';
          needsReview = false;
          answerSource = 'document_answer_key';
          answerOrigin = 'official_doc';
          answerLocation = keyEntry.answerLocation || 'doc_end_key';
          answerConfidence = 'high';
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
        crossPageMerged: blk.spansMultiplePages,
        markingEvidence,
        teacherOriginalAnswer,
        answerSource,
        answerOrigin,
        answerLocation,
        answerConfidence,
        suspectedConflictReason,
        issueCategory,
        reviewStatus,
        needsReview,
        reviewReason,
      };
      const baseExpl = buildAlgorithmicBaselineExplanation(item, sourceDocName);
      item.explanation = baseExpl && explanationText
        ? { ...baseExpl, recognitionCue: `${explanationText} · ${baseExpl.recognitionCue}` }
        : baseExpl;
      drafts.push(item);
      continue;
    }

    // 2. Thử tách dạng Đúng / Sai (a), b), c), d)) — CHỈ xét phần body trước "Đáp án / Lời giải"
    const tfPositions = findBestOptionBoundaries(cleanBody, {
      caseMode: 'lower',
      enforceOrder: true,
    });

    if (tfPositions.length >= 2) {
      const keyEntry = resolveKeyForBlock(blk, 'true_false');
      const resolvedTfAnswers = keyEntry?.tfAnswers || inlineAnswer?.tfAnswers;
      const prompt = cleanBody.slice(0, tfPositions[0].index).trim();
      const markedSet = new Set<'a' | 'b' | 'c' | 'd'>(markedStatements);
      const hasAnyMarked = markedSet.size > 0 && markedSet.size < tfPositions.length;
      const allMarkedConflict = markedSet.size >= tfPositions.length && !resolvedTfAnswers;
      const statements: TrueFalseStatement[] = tfPositions.map((pos, idx) => {
        const end = idx + 1 < tfPositions.length ? tfPositions[idx + 1].index : cleanBody.length;
        const rawSt = cleanBody.slice(pos.textStart, end).trim();
        const lowerKey = pos.key.toLowerCase() as 'a' | 'b' | 'c' | 'd';
        let isTrue: boolean | null = resolvedTfAnswers?.[idx] ?? null;
        if (isTrue === null && !allMarkedConflict) {
          if (/\(\s*Đ(?:úng)?\s*\)|\[\s*Đ(?:úng)?\s*\]|\-\s*Đ(?:úng)?\s*$/i.test(rawSt)) isTrue = true;
          else if (/\(\s*S(?:ai)?\s*\)|\[\s*S(?:ai)?\s*\]|\-\s*S(?:ai)?\s*$/i.test(rawSt)) isTrue = false;
          else if (hasAnyMarked) {
            isTrue = markedSet.has(lowerKey);
          }
        }
        const cleanedSt = rawSt
          .replace(/\(\s*(?:Đ(?:úng)?|S(?:ai)?)\s*\)|\[\s*(?:Đ(?:úng)?|S(?:ai)?)\s*\]/gi, '')
          .replace(/\|\s*$/, '')
          .trim();
        return { key: lowerKey, text: cleanedSt, isTrue };
      });

      const hasNull = statements.some((s) => s.isTrue === null);
      const teacherOriginalTf = hasNull
        ? null
        : statements.map((s) => `${s.key}-${s.isTrue ? 'Đ' : 'S'}`).join(', ');
      const tfSourceEntry = keyEntry || (inlineAnswer?.tfAnswers ? inlineAnswer : undefined);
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
        crossPageMerged: blk.spansMultiplePages,
        markingEvidence: allMarkedConflict
          ? 'Cảnh báo: tất cả nhận định đều có dấu đánh dấu định dạng, chưa rõ Đúng/Sai.'
          : tfSourceEntry?.evidence ||
            (hasAnyMarked
              ? `Nhận diện dấu đánh dấu ý Đúng (${Array.from(markedSet).join(', ')})`
              : hasNull
              ? 'Chưa xác định đủ Đúng/Sai'
              : 'Nhận diện Đúng/Sai từ tài liệu'),
        teacherOriginalAnswer: teacherOriginalTf,
        answerSource:
          allMarkedConflict || hasNull
            ? 'none'
            : keyEntry
            ? 'document_answer_key'
            : hasAnyMarked
            ? answerSourceHint || 'teacher_underline'
            : 'teacher_symbol',
        answerOrigin: allMarkedConflict || hasNull ? 'unverified' : 'official_doc',
        answerLocation:
          allMarkedConflict || hasNull
            ? 'none'
            : tfSourceEntry?.answerLocation || answerLocationHint || 'inline_symbol',
        answerConfidence: allMarkedConflict || hasNull ? 'low' : 'high',
        issueCategory: allMarkedConflict ? 'conflict' : hasNull ? 'unanswered' : undefined,
        reviewStatus: allMarkedConflict ? 'needs_review' : hasNull ? 'unanswered' : 'identified',
        needsReview: allMarkedConflict || hasNull,
        reviewReason: allMarkedConflict
          ? 'Tất cả nhận định Đúng/Sai đều có dấu đánh dấu nên cần QTV kiểm tra lại.'
          : hasNull
          ? 'Có nhận định a/b/c/d chưa rõ Đúng hay Sai.'
          : undefined,
      };
      const baseExpl = buildAlgorithmicBaselineExplanation(item, sourceDocName);
      item.explanation = baseExpl && explanationText
        ? { ...baseExpl, recognitionCue: `${explanationText} · ${baseExpl.recognitionCue}` }
        : baseExpl;
      drafts.push(item);
      continue;
    }

    // 3. Dạng Trả lời ngắn / Tự luận ngắn (đã tách sạch toàn bộ phần "Đáp án\n..." & "Lời giải" ra khỏi prompt)
    const keyEntry = resolveKeyForBlock(blk, 'short_answer');
    const promptClean = cleanBody.trim();
    const resolvedShort = inlineAnswer?.shortAnswers?.length
      ? inlineAnswer
      : keyEntry?.shortAnswers?.length
      ? keyEntry
      : undefined;
    const shortAnswers = resolvedShort?.shortAnswers || [];
    const parsedGivens = extractGivensSummary(promptClean);
    const promptTolerance = inferRoundingTolerance(promptClean);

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
        acceptedUnit: resolvedShort?.acceptedUnit,
        numericTolerance: resolvedShort?.numericTolerance ?? promptTolerance,
        parsedGivens,
        sourcePage: blk.pageLabel || defaultPageLabel,
        sourceExcerpt: blk.rawExcerpt,
        crossPageMerged: blk.spansMultiplePages,
        markingEvidence:
          inlineAnswer?.evidence ||
          keyEntry?.evidence ||
          'Chưa tìm thấy đáp án trả lời ngắn trong tài liệu',
        teacherOriginalAnswer: hasAns ? shortAnswers[0] : null,
        answerSource: hasAns
          ? inlineAnswer?.shortAnswers?.length
            ? 'teacher_symbol'
            : 'document_answer_key'
          : 'none',
        answerOrigin: hasAns ? 'official_doc' : 'unverified',
        answerLocation: hasAns
          ? resolvedShort?.answerLocation || (inlineAnswer ? 'below_question' : 'doc_end_key')
          : 'none',
        answerConfidence: hasAns ? 'high' : 'low',
        issueCategory: hasAns ? undefined : 'unanswered',
        reviewStatus: hasAns ? 'identified' : 'unanswered',
        needsReview: !hasAns,
        reviewReason: hasAns ? undefined : 'Chưa xác định đáp án cho câu hỏi trả lời ngắn.',
      };
      const baseExpl = buildAlgorithmicBaselineExplanation(item, sourceDocName);
      item.explanation = baseExpl && explanationText
        ? { ...baseExpl, recognitionCue: `${explanationText} · ${baseExpl.recognitionCue}` }
        : baseExpl;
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
  sourceDocName = 'Đề cương môn học',
  answerKeyByPageMap?: Map<string, DiscoveredAnswerEntry>,
  answerKeyByTypeMap?: Map<string, DiscoveredAnswerEntry>
): ExtractionDraftItem[] {
  const multiSection = new Set(items.map((i) => i.sectionIndex ?? 1)).size > 1;
  const sectionsPerType = new Map<QuestionType, Set<number>>();
  for (const it of items) {
    if (!sectionsPerType.has(it.type)) sectionsPerType.set(it.type, new Set());
    sectionsPerType.get(it.type)!.add(it.sectionIndex ?? 1);
  }

  return items.map((item) => {
    const orderNumber = item.orderNumber ?? extractLeadingQuestionNumber(item.prompt);
    const secIdx = item.sectionIndex ?? 1;
    const scopedKey = orderNumber !== undefined ? `${secIdx}:${orderNumber}` : '';

    const rawMatchedBlock =
      (scopedKey ? (blocksOrScopedMap as Map<string, SourceQuestionBlock>).get(scopedKey) : undefined) ||
      (orderNumber !== undefined
        ? (blocksOrScopedMap as Map<number, SourceQuestionBlock>).get(orderNumber)
        : undefined);
    const promptStub = normalizePromptKey(item.prompt).slice(0, 20);
    const sourceBlock =
      rawMatchedBlock &&
      (!item.sourcePage ||
        rawMatchedBlock.pageLabel === item.sourcePage ||
        !promptStub ||
        normalizePromptKey(rawMatchedBlock.rawExcerpt).includes(promptStub))
        ? rawMatchedBlock
        : undefined;

    const itemPageMatch = (item.sourcePage || '').match(/(\d+)/);
    const resolvedPageNum = itemPageMatch ? Number(itemPageMatch[1]) : sourceBlock?.pageNumber;
    const pageScopedKey =
      orderNumber !== undefined && resolvedPageNum !== undefined
        ? `${resolvedPageNum}:${orderNumber}`
        : '';

    const candidatePage =
      pageScopedKey && answerKeyByPageMap ? answerKeyByPageMap.get(pageScopedKey) : undefined;
    const candidateScoped =
      scopedKey && answerKeyOrScopedMap
        ? (answerKeyOrScopedMap as Map<string, DiscoveredAnswerEntry>).get(scopedKey)
        : undefined;
    const candidateType =
      orderNumber !== undefined &&
      answerKeyByTypeMap &&
      (sectionsPerType.get(item.type)?.size ?? 1) <= 1
        ? answerKeyByTypeMap.get(`${item.type}:${orderNumber}`)
        : undefined;
    const candidateGlobal =
      orderNumber !== undefined && answerKeyOrScopedMap && !multiSection
        ? (answerKeyOrScopedMap as Map<number, DiscoveredAnswerEntry>).get(orderNumber)
        : undefined;

    const docKeyEntry =
      (isAnswerEntryCompatibleWithType(candidatePage, item.type) ? candidatePage : undefined) ||
      (isAnswerEntryCompatibleWithType(candidateScoped, item.type) ? candidateScoped : undefined) ||
      (isAnswerEntryCompatibleWithType(candidateType, item.type) ? candidateType : undefined) ||
      (isAnswerEntryCompatibleWithType(candidateGlobal, item.type) ? candidateGlobal : undefined);

    let reviewStatus: QuestionReviewStatus = item.reviewStatus || 'identified';
    let needsReview = Boolean(item.needsReview);
    let reviewReason = item.reviewReason;
    let correctOption = item.correctOption ?? null;
    let statements = item.statements;
    let acceptedAnswers = item.acceptedAnswers;
    let acceptedUnit = item.acceptedUnit;
    let numericTolerance = item.numericTolerance;
    let markingEvidence = item.markingEvidence || '';
    let teacherOriginalAnswer = item.teacherOriginalAnswer ?? null;
    let answerSource = item.answerSource || 'none';
    let answerOrigin = item.answerOrigin;
    let answerLocation = item.answerLocation;
    let answerConfidence = item.answerConfidence;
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
        answerOrigin = 'unverified';
        answerLocation = sourceBlock.answerLocationHint || 'inline_underline';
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
          answerOrigin = 'unverified';
          answerLocation = sourceBlock.answerLocationHint || 'inline_underline';
          teacherOriginalAnswer =
            item.teacherOriginalAnswer ?? `${docKey} (đề) vs ${docKeyEntry.mcOption} (bảng)`;
          markingEvidence = `${sourceBlock.markingDetails[0]} · nhưng Bảng đáp án ghi ${docKeyEntry.mcOption}`;
          suspectedConflictReason = `Mâu thuẫn giữa đánh dấu trong đề (${docKey}) và bảng đáp án (${docKeyEntry.mcOption}).`;
          reviewReason = suspectedConflictReason;
          issueCategory = 'conflict';
        } else if (correctOption && correctOption !== docKey && item.confirmedBy === undefined) {
          reviewStatus = 'needs_review';
          needsReview = true;
          answerOrigin = 'unverified';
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
          answerOrigin = 'official_doc';
          answerLocation = sourceBlock.answerLocationHint || 'inline_underline';
          answerConfidence = 'high';
          markingEvidence = sourceBlock.markingDetails[0] || `Phương án ${docKey} được đánh dấu trong đề gốc`;
        }
      } else if (!correctOption && reviewStatus !== 'confirmed' && reviewStatus !== 'published') {
        const fallbackOpt = sourceBlock?.inlineAnswer?.mcOption || docKeyEntry?.mcOption;
        if (fallbackOpt) {
          correctOption = fallbackOpt;
          teacherOriginalAnswer = teacherOriginalAnswer ?? fallbackOpt;
          answerSource = sourceBlock?.inlineAnswer ? 'teacher_symbol' : 'document_answer_key';
          answerOrigin = 'official_doc';
          answerLocation = sourceBlock?.inlineAnswer
            ? 'below_question'
            : docKeyEntry?.answerLocation || 'doc_end_key';
          answerConfidence = 'high';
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
        answerOrigin = item.aiProposedAnswer ? 'ai_proposed' : 'unverified';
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
        answerOrigin = item.aiProposedAnswer ? 'ai_proposed' : 'unverified';
        issueCategory = 'unanswered';
        reviewReason = reviewReason || 'Có nhận định a/b/c/d chưa xác định rõ Đúng hay Sai.';
      } else if (docKeyEntry?.tfAnswers) {
        needsReview = false;
        reviewStatus = reviewStatus === 'confirmed' ? 'confirmed' : 'identified';
        reviewReason = undefined;
        issueCategory = undefined;
        answerSource = answerSource === 'none' ? 'document_answer_key' : answerSource;
        answerOrigin = 'official_doc';
        answerLocation = docKeyEntry.answerLocation || answerLocation || 'doc_end_key';
        answerConfidence = 'high';
        markingEvidence = markingEvidence || docKeyEntry.evidence;
      }
    } else if (item.type === 'short_answer') {
      if (!acceptedAnswers || acceptedAnswers.length === 0) {
        const foundEntry = sourceBlock?.inlineAnswer?.shortAnswers?.length
          ? sourceBlock.inlineAnswer
          : docKeyEntry?.shortAnswers?.length
          ? docKeyEntry
          : undefined;
        const foundShort = foundEntry?.shortAnswers;
        if (foundShort && foundShort.length > 0) {
          acceptedAnswers = foundShort;
          acceptedUnit = acceptedUnit || foundEntry?.acceptedUnit;
          numericTolerance = numericTolerance ?? foundEntry?.numericTolerance;
          teacherOriginalAnswer = teacherOriginalAnswer ?? foundShort[0];
          answerSource = sourceBlock?.inlineAnswer ? 'teacher_symbol' : 'document_answer_key';
          answerOrigin = 'official_doc';
          answerLocation = foundEntry?.answerLocation || (sourceBlock?.inlineAnswer ? 'below_question' : 'doc_end_key');
          answerConfidence = 'high';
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
        answerOrigin = item.aiProposedAnswer ? 'ai_proposed' : 'unverified';
        issueCategory = 'unanswered';
        reviewReason = reviewReason || 'Chưa xác định đáp án cho câu hỏi trả lời ngắn.';
      }
    }

    if (!needsReview && reviewStatus !== 'confirmed' && reviewStatus !== 'published') {
      reviewStatus = 'identified';
    }
    if (!answerOrigin) {
      answerOrigin = item.confirmedBy
        ? 'admin_manual'
        : !needsReview
        ? 'official_doc'
        : item.aiProposedAnswer
        ? 'ai_proposed'
        : 'unverified';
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
      acceptedUnit,
      numericTolerance,
      parsedGivens: item.parsedGivens || extractGivensSummary(item.prompt),
      sourcePage,
      sourceExcerpt,
      crossPageMerged: item.crossPageMerged ?? sourceBlock?.spansMultiplePages,
      markingEvidence,
      teacherOriginalAnswer,
      answerSource,
      answerOrigin,
      answerLocation: answerLocation || 'none',
      answerConfidence: answerConfidence || (needsReview ? 'low' : 'high'),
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
      const scopedOrderKey = `${secIdx}:${item.orderNumber}:${promptKey}`;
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

  const extractFirstPageNum = (sourcePage?: string): number | undefined => {
    if (!sourcePage) return undefined;
    const m = sourcePage.match(/(\d+)/);
    return m ? Number(m[1]) : undefined;
  };

  return result
    .sort((a, b) => {
      const secDiff = (a.sectionIndex ?? 1) - (b.sectionIndex ?? 1);
      if (secDiff !== 0) return secDiff;
      const pageA = extractFirstPageNum(a.sourcePage);
      const pageB = extractFirstPageNum(b.sourcePage);
      if (pageA !== undefined && pageB !== undefined && pageA !== pageB) {
        return pageA - pageB;
      }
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
