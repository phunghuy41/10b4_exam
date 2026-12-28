import crypto from 'node:crypto';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface ParsedDocumentPayload {
  kind: 'annotated_text' | 'multimodal_binary';
  annotatedText?: string;
  mimeType?: string;
  base64Data?: string;
  rawBuffer?: Buffer;
  pageCountEstimate?: number;
  scanPagesPendingOcr?: number[];
  contentHash?: string;
  notes: string;
}

export interface TextChunk {
  index: number;
  label: string;
  text: string;
  startPage: number;
  endPage: number;
}

export interface PdfChunk {
  index: number;
  label: string;
  startPage: number;
  endPage: number;
  base64Data: string;
  mimeType: 'application/pdf';
}

export function computeContentHash(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

const NAMED_RED_COLORS = new Set([
  'red',
  'darkred',
  'crimson',
  'firebrick',
  'maroon',
  'indianred',
  'orangered',
  'tomato',
]);

const NAMED_EMPHASIS_COLORS = new Set([
  'blue',
  'darkblue',
  'navy',
  'royalblue',
  'dodgerblue',
  'mediumblue',
  'green',
  'darkgreen',
  'forestgreen',
  'seagreen',
  'teal',
  'darkcyan',
  'purple',
  'darkmagenta',
  'magenta',
  'violet',
  'orange',
  'darkorange',
  'chocolate',
  'sienna',
]);

function parseRgbFromColorString(color?: string | null): { r: number; g: number; b: number } | null {
  if (!color) return null;
  const raw = color.trim();
  const rgbMatch = raw.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
  if (rgbMatch) {
    return {
      r: Math.min(255, Number(rgbMatch[1])),
      g: Math.min(255, Number(rgbMatch[2])),
      b: Math.min(255, Number(rgbMatch[3])),
    };
  }
  let clean = raw.replace(/^#/, '').toUpperCase();
  if (/^[0-9A-F]{3}$/.test(clean)) {
    clean = `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`;
  }
  if (!/^[0-9A-F]{6}$/.test(clean)) return null;
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

/**
 * Kiểm tra mã màu hex hoặc tên màu có phải tông ĐỎ hay không (giáo viên hay tô đỏ hoặc gạch đỏ đáp án đúng).
 */
export function isReddishHex(color?: string | null): boolean {
  if (!color) return false;
  const raw = color.trim().toLowerCase();
  if (NAMED_RED_COLORS.has(raw)) return true;

  const rgb = parseRgbFromColorString(color);
  if (!rgb) return false;
  const { r, g, b } = rgb;
  // Đỏ rõ rệt: kênh R vượt trội so với G và B (hỗ trợ cả đỏ đậm #8B0000/#C00000 và đỏ tươi #FF0000/#E53935)
  return r >= 120 && r - g >= 45 && r - b >= 45;
}

/**
 * Nhận diện màu nhấn khác đen/xám trung tính (xanh dương đậm, xanh lá, cam, tím...) mà giáo viên dùng để đánh dấu đáp án.
 * Tuyệt đối bỏ qua đen (#000000), auto, trắng (#FFFFFF) và xám trung tính.
 */
export function isDistinctEmphasisColorHex(color?: string | null): boolean {
  if (!color) return false;
  const raw = color.trim().toLowerCase();
  if (raw === 'auto' || raw === 'black' || raw === 'white' || raw === 'gray' || raw === 'grey') {
    return false;
  }
  if (NAMED_RED_COLORS.has(raw) || NAMED_EMPHASIS_COLORS.has(raw)) return true;

  const rgb = parseRgbFromColorString(color);
  if (!rgb) return false;
  const { r, g, b } = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;

  // Màu quá tối (gần đen) hoặc xám nhạt / trắng không có độ bão hòa màu -> không phải màu nhấn
  if (max < 75) return false;
  if (chroma < 38) return false;
  // Tránh chữ trắng/rất nhạt trên nền tối
  if (r > 235 && g > 235 && b > 235) return false;
  return true;
}

function isDistinctHighlightFill(color?: string | null): boolean {
  if (!color) return false;
  const raw = color.trim().toLowerCase();
  if (!raw || raw === 'auto' || raw === 'none' || raw === 'white' || raw === 'transparent') {
    return false;
  }
  const rgb = parseRgbFromColorString(color);
  if (!rgb) return false;
  const { r, g, b } = rgb;
  // Bỏ qua nền trắng hoặc xám rất nhạt hay đen
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max > 240 && min > 240) return false;
  if (max < 50) return false;
  // Màu nền tô sáng (vàng, xanh lá non, xanh lơ, hồng, đỏ nhạt...) có độ lệch màu rõ
  return max - min >= 35;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    });
}

function stripParagraphAndTableBorders(xml: string): string {
  // Loại bỏ thẻ viền bảng / viền đoạn văn / tô nền ô bảng (tcPr/shd) để không bao giờ nhầm viền bảng hoặc nền ô bảng với đáp án
  return xml
    .replace(/<w:tblBorders\b[\s\S]*?<\/w:tblBorders>/g, '')
    .replace(/<w:tcBorders\b[\s\S]*?<\/w:tcBorders>/g, '')
    .replace(/<w:pBdr\b[\s\S]*?<\/w:pBdr>/g, '');
}

interface StyleFormatting {
  hasUnderline: boolean;
  isRedUnderline: boolean;
  isRedText: boolean;
  isColoredText: boolean;
  isHighlighted: boolean;
}

function extractFormattingFromRPr(rPr: string): StyleFormatting {
  const uMatch = rPr.match(/<w:u\b([^>]*?)(?:\/>|>[\s\S]*?<\/w:u>)/);
  const uAttrs = uMatch ? uMatch[1] : '';
  const hasUnderline = Boolean(uMatch && !/w:val\s*=\s*["']none["']/i.test(uAttrs));
  const uColorMatch = uAttrs.match(/w:color\s*=\s*["']([^"']+)["']/i);
  const isRedUnderline = hasUnderline && isReddishHex(uColorMatch?.[1]);

  const colorMatch = rPr.match(/<w:color\b[^>]*w:val\s*=\s*["']([^"']+)["']/i);
  const colorVal = colorMatch?.[1];
  const isRedTextColor = isReddishHex(colorVal);
  const isColoredText = !isRedTextColor && isDistinctEmphasisColorHex(colorVal);

  const hlMatch = rPr.match(/<w:highlight\b[^>]*w:val\s*=\s*["']([^"']+)["']/i);
  const hlVal = hlMatch?.[1];
  const isRedHighlight = Boolean(hlVal && /^(red|darkRed)$/i.test(hlVal));
  const isOtherHighlight = Boolean(hlVal && !/^(none|white|black|lightGray|darkGray)$/i.test(hlVal) && !isRedHighlight);

  const rShdMatch = rPr.match(/<w:shd\b[^>]*w:fill\s*=\s*["']([^"']+)["']/i);
  const hasRunShadingHighlight = isDistinctHighlightFill(rShdMatch?.[1]);

  return {
    hasUnderline,
    isRedUnderline,
    isRedText: isRedTextColor || isRedHighlight,
    isColoredText,
    isHighlighted: isOtherHighlight || hasRunShadingHighlight,
  };
}

interface WordStyleInfo {
  formatting: StyleFormatting;
  numId?: string;
  ilvl?: number;
}

function parseWordStylesMap(stylesXml?: string): Map<string, WordStyleInfo> {
  const map = new Map<string, WordStyleInfo>();
  if (!stylesXml) return map;
  const styleRegex = /<w:style\b[^>]*w:styleId\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/w:style>/g;
  let match: RegExpExecArray | null;
  while ((match = styleRegex.exec(stylesXml)) !== null) {
    const styleId = match[1];
    const body = match[2];
    const rPrMatch = body.match(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/);
    const numPrMatch = body.match(/<w:numPr\b[^>]*>([\s\S]*?)<\/w:numPr>/);
    const numId = numPrMatch?.[1].match(/<w:numId\b[^>]*w:val\s*=\s*["']([^"']+)["']/i)?.[1];
    const ilvlStr = numPrMatch?.[1].match(/<w:ilvl\b[^>]*w:val\s*=\s*["'](\d+)["']/i)?.[1];
    map.set(styleId, {
      formatting: rPrMatch
        ? extractFormattingFromRPr(rPrMatch[1])
        : { hasUnderline: false, isRedUnderline: false, isRedText: false, isColoredText: false, isHighlighted: false },
      numId,
      ilvl: ilvlStr !== undefined ? Number(ilvlStr) : undefined,
    });
  }
  return map;
}

interface NumberingLevelDef {
  start: number;
  numFmt: string;
  lvlText: string;
}

interface WordNumberingContext {
  numToAbstract: Map<string, string>;
  numOverrides: Map<string, Map<number, number>>;
  abstractLevels: Map<string, Map<number, NumberingLevelDef>>;
  counters: Map<string, number>;
}

function parseWordNumberingXml(numberingXml?: string): WordNumberingContext | undefined {
  if (!numberingXml) return undefined;
  const numToAbstract = new Map<string, string>();
  const numOverrides = new Map<string, Map<number, number>>();
  const abstractLevels = new Map<string, Map<number, NumberingLevelDef>>();

  const absRegex = /<w:abstractNum\b[^>]*w:abstractNumId\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/w:abstractNum>/g;
  let am: RegExpExecArray | null;
  while ((am = absRegex.exec(numberingXml)) !== null) {
    const absId = am[1];
    const lvlMap = new Map<number, NumberingLevelDef>();
    const lvlRegex = /<w:lvl\b[^>]*w:ilvl\s*=\s*["'](\d+)["'][^>]*>([\s\S]*?)<\/w:lvl>/g;
    let lm: RegExpExecArray | null;
    while ((lm = lvlRegex.exec(am[2])) !== null) {
      const ilvl = Number(lm[1]);
      const start = Number(lm[2].match(/<w:start\b[^>]*w:val\s*=\s*["'](\d+)["']/i)?.[1] ?? 1);
      const numFmt = lm[2].match(/<w:numFmt\b[^>]*w:val\s*=\s*["']([^"']+)["']/i)?.[1] || 'decimal';
      const lvlText = decodeXmlEntities(
        lm[2].match(/<w:lvlText\b[^>]*w:val\s*=\s*["']([^"']*)["']/i)?.[1] || '%1.'
      );
      lvlMap.set(ilvl, { start, numFmt, lvlText });
    }
    abstractLevels.set(absId, lvlMap);
  }

  const numRegex = /<w:num\b[^>]*w:numId\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/w:num>/g;
  let nm: RegExpExecArray | null;
  while ((nm = numRegex.exec(numberingXml)) !== null) {
    const numId = nm[1];
    const absId = nm[2].match(/<w:abstractNumId\b[^>]*w:val\s*=\s*["']([^"']+)["']/i)?.[1];
    if (absId) numToAbstract.set(numId, absId);

    const ovrRegex = /<w:lvlOverride\b[^>]*w:ilvl\s*=\s*["'](\d+)["'][^>]*>([\s\S]*?)<\/w:lvlOverride>/g;
    let om: RegExpExecArray | null;
    while ((om = ovrRegex.exec(nm[2])) !== null) {
      const ilvl = Number(om[1]);
      const startOvr = om[2].match(/<w:startOverride\b[^>]*w:val\s*=\s*["'](\d+)["']/i)?.[1];
      if (startOvr !== undefined) {
        if (!numOverrides.has(numId)) numOverrides.set(numId, new Map());
        numOverrides.get(numId)!.set(ilvl, Number(startOvr));
      }
    }
  }

  return { numToAbstract, numOverrides, abstractLevels, counters: new Map() };
}

function formatNumberingToken(val: number, fmt: string): string {
  if (fmt === 'upperLetter') {
    return String.fromCharCode(64 + Math.max(1, Math.min(26, val)));
  }
  if (fmt === 'lowerLetter') {
    return String.fromCharCode(96 + Math.max(1, Math.min(26, val)));
  }
  if (fmt === 'bullet') return '';
  return String(val);
}

function resetLetterNumberingCounters(numbering?: WordNumberingContext): void {
  if (!numbering) return;
  for (const key of Array.from(numbering.counters.keys())) {
    const [numId, ilvlStr] = key.split(':');
    const absId = numbering.numToAbstract.get(numId);
    const fmt = absId ? numbering.abstractLevels.get(absId)?.get(Number(ilvlStr))?.numFmt : undefined;
    if (fmt === 'upperLetter' || fmt === 'lowerLetter') {
      numbering.counters.delete(key);
    }
  }
}

function resolveParagraphAutoNumberPrefix(
  pXml: string,
  numbering?: WordNumberingContext,
  styleInfo?: WordStyleInfo
): string {
  if (!numbering) return '';
  const numPrMatch = pXml.match(/<w:numPr\b[^>]*>([\s\S]*?)<\/w:numPr>/);
  const numId =
    numPrMatch?.[1].match(/<w:numId\b[^>]*w:val\s*=\s*["']([^"']+)["']/i)?.[1] || styleInfo?.numId;
  if (!numId || numId === '0') return '';
  const ilvlAttr = numPrMatch?.[1].match(/<w:ilvl\b[^>]*w:val\s*=\s*["'](\d+)["']/i)?.[1];
  const ilvl = ilvlAttr !== undefined ? Number(ilvlAttr) : styleInfo?.ilvl ?? 0;
  const absId = numbering.numToAbstract.get(numId);
  const lvlDef = absId ? numbering.abstractLevels.get(absId)?.get(ilvl) : undefined;
  if (!lvlDef || lvlDef.numFmt === 'bullet') return '';

  // Khi tăng mức cha (VD ilvl=0 là Câu N), reset toàn bộ mức con (ilvl=1 là A, B, C, D) của cùng numId
  for (const key of Array.from(numbering.counters.keys())) {
    if (key.startsWith(`${numId}:`)) {
      const kLvl = Number(key.split(':')[1]);
      if (kLvl > ilvl) numbering.counters.delete(key);
    }
  }

  const counterKey = `${numId}:${ilvl}`;
  const startVal = numbering.numOverrides.get(numId)?.get(ilvl) ?? lvlDef.start;
  const prev = numbering.counters.get(counterKey);
  const nextVal = prev === undefined ? startVal : prev + 1;
  numbering.counters.set(counterKey, nextVal);

  const token = formatNumberingToken(nextVal, lvlDef.numFmt);
  if (!token) return '';
  const rendered = lvlDef.lvlText.replace(new RegExp(`%${ilvl + 1}`, 'g'), token).trim();
  return rendered ? `${rendered} ` : '';
}

interface AnnotatedSegment {
  markerKey: string; // '' nếu không có dấu, hoặc 'GẠCH_CHÂN', 'GẠCH_CHÂN_ĐỎ+CHỮ_ĐỎ', 'CHỮ_MÀU', 'TÔ_SÁNG'...
  text: string;
}

function mergeAndSerializeSegments(segments: AnnotatedSegment[]): string {
  const merged: AnnotatedSegment[] = [];
  for (const seg of segments) {
    if (!seg.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.markerKey === seg.markerKey) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }

  let out = '';
  for (const seg of merged) {
    const trimmed = seg.text.trim();
    const isPureBlankLine = /^_+$/.test(trimmed);
    if (seg.markerKey && trimmed.length > 0 && !isPureBlankLine) {
      out += `[[${seg.markerKey}:${seg.text}]]`;
    } else {
      out += seg.text;
    }
  }
  return out.trim();
}

/**
 * Phân tích 1 đoạn văn bản Word (<w:p>) giữ nguyên dấu GẠCH CHÂN (đen/đỏ/mọi kiểu nét gạch),
 * CHỮ TÔ ĐỎ, CHỮ MÀU KHÁC ĐEN, TÔ SÁNG (<w:highlight>), công thức toán (<m:oMath>) và auto-numbering (<w:numPr>).
 * Tuyệt đối KHÔNG coi chữ in đậm (<w:b/>) hay tô nền ô bảng (<w:tcPr><w:shd/>) là đáp án đúng.
 */
function parseWordParagraphRuns(
  pXml: string,
  stylesMap?: Map<string, WordStyleInfo>,
  numbering?: WordNumberingContext
): string {
  const pStyleId = pXml.match(/<w:pStyle\b[^>]*w:val\s*=\s*["']([^"']+)["']/i)?.[1];
  const pRPrMatch = pXml.match(/<w:pPr\b[^>]*>[\s\S]*?<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>[\s\S]*?<\/w:pPr>/);
  const pStyleInfo = pStyleId ? stylesMap?.get(pStyleId) : undefined;
  const pInherited = pStyleInfo?.formatting;
  const pRPrFmt = pRPrMatch ? extractFormattingFromRPr(pRPrMatch[1]) : undefined;

  // Duyệt theo thứ tự xuất hiện cả <w:r> lẫn <m:oMath> để giữ nguyên công thức toán học nằm xen kẽ văn bản
  const tokenRegex = /<m:oMath\b[^>]*>[\s\S]*?<\/m:oMath>|<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g;
  let match: RegExpExecArray | null;
  const segments: AnnotatedSegment[] = [];

  while ((match = tokenRegex.exec(pXml)) !== null) {
    const fullMatch = match[0];

    if (fullMatch.startsWith('<m:oMath')) {
      const mathTexts: string[] = [];
      const mtRegex = /<m:t\b[^>]*>([\s\S]*?)<\/m:t>/g;
      let mt: RegExpExecArray | null;
      while ((mt = mtRegex.exec(fullMatch)) !== null) {
        mathTexts.push(decodeXmlEntities(mt[1]));
      }
      const mathJoined = mathTexts.join('');
      if (mathJoined) {
        segments.push({ markerKey: '', text: mathJoined });
      }
      continue;
    }

    const runContent = match[1];
    const rPrMatch = runContent.match(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/);
    const rPr = rPrMatch ? rPrMatch[1] : '';

    const textParts: string[] = [];
    const tRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b(?![^>]*w:type\s*=\s*["']page["'])[^>]*\/>/gi;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(runContent)) !== null) {
      if (tMatch[1] !== undefined) {
        textParts.push(decodeXmlEntities(tMatch[1]));
      } else {
        textParts.push(' ');
      }
    }

    const rawText = textParts.join('');
    if (!rawText) continue;

    const rStyleId = rPr.match(/<w:rStyle\b[^>]*w:val\s*=\s*["']([^"']+)["']/i)?.[1];
    const rStyleFmt = rStyleId ? stylesMap?.get(rStyleId)?.formatting : undefined;
    const runFmt = extractFormattingFromRPr(rPr);

    const hasExplicitNoUnderline = /<w:u\b[^>]*w:val\s*=\s*["']none["']/i.test(rPr);
    const explicitColorVal = rPr.match(/<w:color\b[^>]*w:val\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    const hasExplicitNeutralColor = explicitColorVal === '000000' || explicitColorVal === 'auto';
    const hasUnderline = hasExplicitNoUnderline
      ? false
      : runFmt.hasUnderline || Boolean(rStyleFmt?.hasUnderline) || Boolean(pRPrFmt?.hasUnderline) || Boolean(pInherited?.hasUnderline);
    const isRedUnderline =
      runFmt.isRedUnderline ||
      (hasUnderline && (Boolean(rStyleFmt?.isRedUnderline) || Boolean(pRPrFmt?.isRedUnderline) || Boolean(pInherited?.isRedUnderline)));
    const isRedText = hasExplicitNeutralColor
      ? false
      : runFmt.isRedText || Boolean(rStyleFmt?.isRedText) || Boolean(pRPrFmt?.isRedText) || Boolean(pInherited?.isRedText);
    // Không coi màu xanh mặc định của paragraph style (Heading/Title) là đánh dấu đáp án
    const isColoredText = hasExplicitNeutralColor
      ? false
      : !isRedText &&
        (runFmt.isColoredText || Boolean(rStyleFmt?.isColoredText) || Boolean(pRPrFmt?.isColoredText));
    const isHighlighted =
      runFmt.isHighlighted || Boolean(rStyleFmt?.isHighlighted) || Boolean(pRPrFmt?.isHighlighted) || Boolean(pInherited?.isHighlighted);

    const markers: string[] = [];
    if (isRedUnderline) {
      markers.push('GẠCH_CHÂN_ĐỎ');
    } else if (hasUnderline) {
      markers.push('GẠCH_CHÂN');
    }
    if (isRedText) {
      markers.push('CHỮ_ĐỎ');
    } else if (isColoredText) {
      markers.push('CHỮ_MÀU');
    }
    if (isHighlighted) {
      markers.push('TÔ_SÁNG');
    }

    segments.push({
      markerKey: markers.join('+'),
      text: rawText,
    });
  }

  const serialized = mergeAndSerializeSegments(segments);
  if (!serialized) return '';

  const plainTrimmed = serialized.replace(/\[\[(?:[^\]:]+):([\s\S]*?)\]\]/g, '$1').trim();
  if (/^(?:C[aâ]u(?:\s+s[oố])?|Question|Q)\s*\.?\s*\d+\b/i.test(plainTrimmed)) {
    resetLetterNumberingCounters(numbering);
  }

  const autoNumPrefix = resolveParagraphAutoNumberPrefix(pXml, numbering, pStyleInfo);
  if (autoNumPrefix) {
    const alreadyNumbered =
      /^(?:C[aâ]u(?:\s+s[oố])?\s*\.?\s*\d+|B[aà]i\s*\.?\s*\d+|Question\s*\d+|Q\s*\.?\s*\d+|\d+\s*[.)]\s|[A-Da-d]\s*[.)]\s)/i.test(
        plainTrimmed
      );
    if (!alreadyNumbered) {
      return `${autoNumPrefix}${serialized}`;
    }
  }
  return serialized;
}

/**
 * Tách các khối cấp cao nhất (<w:tbl>, <w:p>) có xét độ sâu lồng nhau để không bị cắt ngang khi gặp <w:txbxContent>.
 */
function extractTopLevelWordBlocks(bodyXml: string): string[] {
  const blocks: string[] = [];
  let pos = 0;
  const openTagRegex = /<(w:tbl|w:p)(?:\s|>)/g;
  while (pos < bodyXml.length) {
    openTagRegex.lastIndex = pos;
    const m = openTagRegex.exec(bodyXml);
    if (!m) break;
    const tagName = m[1];
    const startIdx = m.index;
    const tagFinder = new RegExp(`<(\\/?)${tagName}(?:\\s|>|\\/)`, 'g');
    tagFinder.lastIndex = startIdx;
    let depth = 0;
    let endIdx = -1;
    let tm: RegExpExecArray | null;
    while ((tm = tagFinder.exec(bodyXml)) !== null) {
      const fullSlice = bodyXml.slice(tm.index, tm.index + 80);
      const isClosing = tm[1] === '/';
      if (!isClosing && /^<[^>]+\/>/.test(fullSlice)) {
        if (depth === 0) {
          endIdx = tm.index + fullSlice.indexOf('/>') + 2;
          break;
        }
        continue;
      }
      if (isClosing) {
        depth -= 1;
        if (depth <= 0) {
          endIdx = tm.index + tagName.length + 3;
          break;
        }
      } else {
        depth += 1;
      }
    }
    if (endIdx > startIdx) {
      blocks.push(bodyXml.slice(startIdx, endIdx));
      pos = endIdx;
    } else {
      pos = startIdx + tagName.length + 2;
    }
  }
  return blocks;
}

/**
 * Phân tích XML của file Word (.docx):
 * - Bảo toàn bảng biểu (<w:tbl>) thành các dòng phân tách " | ", KHÔNG làm lệch cột khi có ô trống
 * - Tách các ô chứa cả khối câu hỏi nhiều dòng (hoặc bảng câu hỏi 2 cột) giữ nguyên từng dòng câu/A/B/C/D/Đáp án
 * - Theo dõi dấu ngắt trang (<w:br w:type="page"/> / <w:lastRenderedPageBreak/>) -> "--- Trang N ---"
 */
export function parseWordDocumentXml(
  xml: string,
  stylesXml?: string,
  numberingXml?: string
): string {
  const cleanXml = stripParagraphAndTableBorders(xml);
  const stylesMap = parseWordStylesMap(stylesXml);
  const numbering = parseWordNumberingXml(numberingXml);
  let pageNumber = 1;
  const outputLines: string[] = ['--- Trang 1 ---'];

  const bodyMatch = cleanXml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/);
  const bodyXml = bodyMatch ? bodyMatch[1] : cleanXml;
  const blocks = extractTopLevelWordBlocks(bodyXml);

  for (const block of blocks) {
    if (block.startsWith('<w:tbl')) {
      const rowRegex = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
      let rowMatch: RegExpExecArray | null;
      while ((rowMatch = rowRegex.exec(block)) !== null) {
        const cellLineLists: string[][] = [];
        const cellRegex = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
        let cellMatch: RegExpExecArray | null;
        while ((cellMatch = cellRegex.exec(rowMatch[1])) !== null) {
          const cellParagraphs = cellMatch[1].match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) || [];
          const cellLines = cellParagraphs
            .map((cp) => parseWordParagraphRuns(cp, stylesMap, numbering))
            .filter(Boolean);
          cellLineLists.push(cellLines);
        }
        if (!cellLineLists.some((cl) => cl.length > 0)) continue;

        const hasMultiLineQuestionCell = cellLineLists.some(
          (cl) =>
            cl.length > 1 &&
            cl.some((l) =>
              /^(?:\[\[[^\]:]+:\s*)?(?:C[aâ]u(?:\s+s[oố])?\s*\d+|[A-F]\s*[.):]|Đáp\s*án|Đáp\s*số|Trả\s*lời)/i.test(
                l.replace(/\[\[(?:[^\]:]+):([\s\S]*?)\]\]/g, '$1').trim()
              )
            )
        );

        if (hasMultiLineQuestionCell) {
          for (const cl of cellLineLists) {
            for (const line of cl) outputLines.push(line);
          }
        } else {
          // Giữ nguyên vị trí cột (kể cả ô trống) để không đẩy lệch đáp án sang câu kế bên
          const rowLine = cellLineLists.map((cl) => cl.join(' ')).join(' | ');
          if (rowLine.replace(/\|/g, '').trim()) {
            outputLines.push(rowLine);
          }
        }
      }
      continue;
    }

    const hasPageBreak =
      /<w:br\b[^>]*w:type\s*=\s*["']page["'][^>]*\/>/i.test(block) ||
      /<w:lastRenderedPageBreak\b[^>]*\/>/i.test(block);
    if (hasPageBreak) {
      pageNumber += 1;
      outputLines.push(`--- Trang ${pageNumber} ---`);
    }

    const parsedLine = parseWordParagraphRuns(block, stylesMap, numbering);
    if (parsedLine) {
      outputLines.push(parsedLine);
    }
  }

  return outputLines.join('\n');
}

// ============================================================================
// PDF MULTI-LAYER TEXT + COLOR + UNDERLINE + TABLE EXTRACTOR (0 AI CALLS)
// ============================================================================

type Matrix2D = [number, number, number, number, number, number];

function multiplyMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
}

function applyMatrixPoint(m: Matrix2D, x: number, y: number): { x: number; y: number } {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

function normalizePdfColorArg(args: unknown[]): string {
  if (!args || args.length === 0) return '#000000';
  if (typeof args[0] === 'string') return args[0];
  if (
    args.length >= 3 &&
    typeof args[0] === 'number' &&
    typeof args[1] === 'number' &&
    typeof args[2] === 'number'
  ) {
    const scale = args[0] <= 1 && args[1] <= 1 && args[2] <= 1 ? 255 : 1;
    const r = Math.round(Math.max(0, Math.min(255, args[0] * scale)));
    const g = Math.round(Math.max(0, Math.min(255, args[1] * scale)));
    const b = Math.round(Math.max(0, Math.min(255, args[2] * scale)));
    return `rgb(${r},${g},${b})`;
  }
  return '#000000';
}

function cmykToCssRgb(c: number, m: number, y: number, k: number): string {
  const r = Math.round(255 * (1 - c) * (1 - k));
  const g = Math.round(255 * (1 - m) * (1 - k));
  const b = Math.round(255 * (1 - y) * (1 - k));
  return `rgb(${r},${g},${b})`;
}

interface PdfVectorUnderline {
  x1: number;
  x2: number;
  y: number;
  color: string;
}

interface PdfHighlightBox {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
  color: string;
}

interface PdfTextColorHint {
  x: number;
  y: number;
  text: string;
  color: string;
}

export interface PdfPositionedRun {
  x: number;
  y: number;
  width: number;
  height?: number;
  str: string;
  markerKey: string;
}

export function serializePdfPageRuns(runs: PdfPositionedRun[]): string[] {
  const serializeRunBand = (bandRuns: PdfPositionedRun[]): string[] => {
    const isTinyScriptCandidate = (run: PdfPositionedRun) =>
      run.str.trim().length > 0 &&
      run.str.trim().length <= 4 &&
      run.width <= 22 &&
      (run.height === undefined || run.height <= 9.5);

    const mainRuns = bandRuns.filter((r) => !isTinyScriptCandidate(r));
    const scriptRuns = bandRuns.filter((r) => isTinyScriptCandidate(r));

    const sortRuns = (arr: PdfPositionedRun[]) =>
      [...arr].sort((a, b) => {
        if (Math.abs(a.y - b.y) > 4.2) return b.y - a.y;
        return a.x - b.x;
      });

    const linesOut: Array<{ baseY: number; runs: PdfPositionedRun[] }> = [];
    for (const run of sortRuns(mainRuns)) {
      const tol = Math.max(4.5, (run.height || 11) * 0.45);
      const targetLine = linesOut.find((l) => Math.abs(l.baseY - run.y) <= tol);
      if (!targetLine) {
        linesOut.push({ baseY: run.y, runs: [run] });
      } else {
        targetLine.runs.push(run);
      }
    }

    for (const run of sortRuns(scriptRuns)) {
      const strictLine = linesOut.find((l) => Math.abs(l.baseY - run.y) <= 4.5);
      if (strictLine) {
        strictLine.runs.push(run);
        continue;
      }
      const subSuperLine = linesOut.find((l) => {
        if (Math.abs(l.baseY - run.y) > Math.max(7.2, (run.height || 11) * 0.75)) return false;
        const overlaps = l.runs.some(
          (r) => Math.min(r.x + r.width, run.x + run.width) - Math.max(r.x, run.x) > 2
        );
        if (overlaps) return false;
        return l.runs.some(
          (r) => Math.abs(run.x - (r.x + r.width)) <= 24 || Math.abs(r.x - (run.x + run.width)) <= 24
        );
      });
      if (subSuperLine) {
        subSuperLine.runs.push(run);
      } else {
        linesOut.push({ baseY: run.y, runs: [run] });
      }
    }
    linesOut.sort((a, b) => b.baseY - a.baseY);
    const rendered: string[] = [];
    for (const lineGroup of linesOut) {
      const rowRuns = lineGroup.runs.sort((a, b) => a.x - b.x);
      const segments: AnnotatedSegment[] = [];
      for (let idx = 0; idx < rowRuns.length; idx++) {
        const curr = rowRuns[idx];
        if (idx > 0) {
          const prev = rowRuns[idx - 1];
          const gap = curr.x - (prev.x + prev.width);
          if (gap > 22) {
            segments.push({ markerKey: '', text: ' | ' });
          } else if (gap > 2 && !prev.str.endsWith(' ') && !curr.str.startsWith(' ')) {
            segments.push({ markerKey: '', text: ' ' });
          }
        }
        segments.push({ markerKey: curr.markerKey, text: curr.str });
      }
      const lineStr = mergeAndSerializeSegments(segments).trim();
      if (lineStr && !/^(?:Trang\s+\d+\s*(?:\/\s*\d+)?|Page\s+\d+(?:\s+of\s+\d+)?|-\s*\d+\s*-)$/i.test(lineStr)) {
        rendered.push(lineStr);
      }
    }
    return rendered;
  };

  if (runs.length >= 4) {
    const minX = Math.min(...runs.map((r) => r.x));
    const maxX = Math.max(...runs.map((r) => r.x + r.width));
    const spanX = maxX - minX;
    if (spanX > 260) {
      const midX = minX + spanX * 0.49;
      const spanningRuns = runs.filter((r) => r.x < midX - 24 && r.x + r.width > midX + 24);
      const colRuns = runs.filter((r) => !(r.x < midX - 24 && r.x + r.width > midX + 24));
      const leftRuns = colRuns.filter((r) => r.x + r.width / 2 < midX);
      const rightRuns = colRuns.filter((r) => r.x + r.width / 2 >= midX);
      const leftLines = serializeRunBand(leftRuns);
      const rightLines = serializeRunBand(rightRuns);
      const qHeadRegex = /^(?:\[\[[^\]]+:\s*)?(?:Câu(?:\s+số)?|Question)\s*\.?\s*\d{1,4}\s*[:.)\-]/i;
      const leftQCount = leftLines.filter((l) => qHeadRegex.test(l)).length;
      const rightQCount = rightLines.filter((l) => qHeadRegex.test(l)).length;

      if (leftQCount >= 1 && rightQCount >= 1 && colRuns.length >= runs.length * 0.65) {
        const minColY = Math.min(...colRuns.map((r) => r.y));
        const maxColY = Math.max(...colRuns.map((r) => r.y));
        const topHeaderRuns = spanningRuns.filter((r) => r.y >= maxColY - 2);
        const bottomFooterRuns = spanningRuns.filter((r) => r.y < minColY - 2);
        if (spanningRuns.length <= 2 || spanningRuns.length === topHeaderRuns.length + bottomFooterRuns.length) {
          return [
            ...serializeRunBand(topHeaderRuns),
            ...leftLines,
            ...rightLines,
            ...serializeRunBand(bottomFooterRuns),
          ];
        }
      }
    }
  }

  return serializeRunBand(runs);
}

export async function extractPdfStructuredText(buffer: Buffer): Promise<{
  annotatedText: string;
  totalPages: number;
  textPagesCount: number;
  scanPagesPendingOcr: number[];
}> {
  const OPS = pdfjsLib.OPS;
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    verbosity: 0,
    disableFontFace: true,
    useSystemFonts: false,
  });
  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages || 1;
  const pageBlocks: string[] = [];
  let textPagesCount = 0;
  const scanPagesPendingOcr: number[] = [];

  for (let pNum = 1; pNum <= totalPages; pNum++) {
    const page = await pdfDoc.getPage(pNum);
    const viewport = page.getViewport({ scale: 1 });
    const pageWidth = viewport.width || 595;

    const textContent = await page.getTextContent();
    const opList = await page.getOperatorList();

    interface GfxState {
      ctm: Matrix2D;
      fillColor: string;
      strokeColor: string;
    }

    const stateStack: GfxState[] = [
      { ctm: [1, 0, 0, 1, 0, 0], fillColor: '#000000', strokeColor: '#000000' },
    ];
    const curState = () => stateStack[stateStack.length - 1];

    let textMatrix: Matrix2D = [1, 0, 0, 1, 0, 0];
    let textLineMatrix: Matrix2D = [1, 0, 0, 1, 0, 0];
    let textLeading = 0;
    let hasImageOps = false;

    const underlines: PdfVectorUnderline[] = [];
    const highlights: PdfHighlightBox[] = [];
    const textColorHints: PdfTextColorHint[] = [];

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = (opList.argsArray[i] || []) as unknown[];

      if (fn === OPS.save) {
        const s = curState();
        stateStack.push({
          ctm: [...s.ctm] as Matrix2D,
          fillColor: s.fillColor,
          strokeColor: s.strokeColor,
        });
      } else if (fn === OPS.restore) {
        if (stateStack.length > 1) stateStack.pop();
      } else if (fn === OPS.transform && args.length >= 6) {
        const m: Matrix2D = [
          Number(args[0]),
          Number(args[1]),
          Number(args[2]),
          Number(args[3]),
          Number(args[4]),
          Number(args[5]),
        ];
        curState().ctm = multiplyMatrix(m, curState().ctm);
      } else if (fn === OPS.setFillRGBColor) {
        curState().fillColor = normalizePdfColorArg(args);
      } else if (fn === OPS.setStrokeRGBColor) {
        curState().strokeColor = normalizePdfColorArg(args);
      } else if (fn === OPS.setFillGray && typeof args[0] === 'number') {
        const v = Math.round(Math.max(0, Math.min(255, args[0] * 255)));
        curState().fillColor = `rgb(${v},${v},${v})`;
      } else if (fn === OPS.setStrokeGray && typeof args[0] === 'number') {
        const v = Math.round(Math.max(0, Math.min(255, args[0] * 255)));
        curState().strokeColor = `rgb(${v},${v},${v})`;
      } else if (fn === OPS.setFillCMYKColor && args.length >= 4) {
        curState().fillColor = cmykToCssRgb(
          Number(args[0]),
          Number(args[1]),
          Number(args[2]),
          Number(args[3])
        );
      } else if (fn === OPS.setStrokeCMYKColor && args.length >= 4) {
        curState().strokeColor = cmykToCssRgb(
          Number(args[0]),
          Number(args[1]),
          Number(args[2]),
          Number(args[3])
        );
      } else if (fn === OPS.beginText) {
        textMatrix = [1, 0, 0, 1, 0, 0];
        textLineMatrix = [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.setTextMatrix && args[0] && typeof args[0] === 'object') {
        const tm = args[0] as Record<number, number>;
        textMatrix = [tm[0] ?? 1, tm[1] ?? 0, tm[2] ?? 0, tm[3] ?? 1, tm[4] ?? 0, tm[5] ?? 0];
        textLineMatrix = [...textMatrix] as Matrix2D;
      } else if (fn === OPS.moveText && args.length >= 2) {
        const m: Matrix2D = [1, 0, 0, 1, Number(args[0]), Number(args[1])];
        textLineMatrix = multiplyMatrix(m, textLineMatrix);
        textMatrix = [...textLineMatrix] as Matrix2D;
      } else if (fn === OPS.setLeadingMoveText && args.length >= 2) {
        textLeading = -Number(args[1]);
        const m: Matrix2D = [1, 0, 0, 1, Number(args[0]), Number(args[1])];
        textLineMatrix = multiplyMatrix(m, textLineMatrix);
        textMatrix = [...textLineMatrix] as Matrix2D;
      } else if (fn === OPS.nextLine) {
        const m: Matrix2D = [1, 0, 0, 1, 0, -textLeading];
        textLineMatrix = multiplyMatrix(m, textLineMatrix);
        textMatrix = [...textLineMatrix] as Matrix2D;
      } else if ((fn === OPS.showText || fn === OPS.showSpacedText) && Array.isArray(args[0])) {
        const color = curState().fillColor;
        if (isReddishHex(color) || isDistinctEmphasisColorHex(color)) {
          const glyphs = args[0] as Array<{ unicode?: string } | number>;
          const str = glyphs
            .map((g) => (typeof g === 'object' && g?.unicode ? g.unicode : ''))
            .join('')
            .trim();
          if (str) {
            const tr = multiplyMatrix(textMatrix, curState().ctm);
            textColorHints.push({
              x: tr[4],
              y: tr[5],
              text: str,
              color,
            });
          }
        }
      } else if (fn === OPS.constructPath && args.length >= 3) {
        const paintOp = Number(args[0]);
        const minMax = args[2] as Record<number, number> | undefined;
        if (minMax && typeof minMax[0] === 'number') {
          const p1 = applyMatrixPoint(curState().ctm, minMax[0], minMax[1]);
          const p2 = applyMatrixPoint(curState().ctm, minMax[2], minMax[3]);
          const x1 = Math.min(p1.x, p2.x);
          const x2 = Math.max(p1.x, p2.x);
          const y1 = Math.min(p1.y, p2.y);
          const y2 = Math.max(p1.y, p2.y);
          const w = x2 - x1;
          const h = y2 - y1;

          const isStrokeOp =
            paintOp === OPS.stroke ||
            paintOp === OPS.closeStroke ||
            paintOp === OPS.fillStroke ||
            paintOp === OPS.eoFillStroke;
          const isFillOp =
            paintOp === OPS.fill ||
            paintOp === OPS.eoFill ||
            paintOp === OPS.fillStroke ||
            paintOp === OPS.eoFillStroke;

          // Nét gạch chân: đường mảnh nằm ngang (cao <= 2.6pt, rộng 6..pageWidth*0.58)
          if (h <= 2.6 && w >= 6 && w <= pageWidth * 0.58) {
            const lineColor = isStrokeOp ? curState().strokeColor : curState().fillColor;
            underlines.push({
              x1,
              x2,
              y: (y1 + y2) / 2,
              color: lineColor,
            });
          } else if (isFillOp && h >= 7 && h <= 28 && w >= 8 && w <= pageWidth * 0.65) {
            if (isDistinctHighlightFill(curState().fillColor)) {
              highlights.push({
                x1,
                x2,
                y1,
                y2,
                color: curState().fillColor,
              });
            }
          }
        }
      } else if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintImageMaskXObject
      ) {
        hasImageOps = true;
      }
    }

    // Tổng hợp các item văn bản từ getTextContent và gắn dấu GẠCH_CHÂN / CHỮ_ĐỎ / CHỮ_MÀU / TÔ_SÁNG
    interface PositionedRun {
      x: number;
      y: number;
      width: number;
      height: number;
      str: string;
      markerKey: string;
    }

    const runs: PositionedRun[] = [];
    for (const rawItem of textContent.items) {
      if (!('str' in rawItem) || !rawItem.str) continue;
      const str = rawItem.str;
      const x = rawItem.transform[4];
      const y = rawItem.transform[5];
      const width = Math.max(1, rawItem.width || str.length * 4);
      const height = Math.max(8, rawItem.height || Math.abs(rawItem.transform[3]) || 11);

      const matchedUnderline = underlines.find((u) => {
        const dy = y - u.y;
        const verticalOk = dy >= -2.5 && dy <= Math.max(5.5, height * 0.45);
        if (!verticalOk) return false;
        const overlap = Math.min(x + width, u.x2) - Math.max(x, u.x1);
        return overlap >= Math.min(width, u.x2 - u.x1) * 0.35;
      });

      const matchedColorHint = textColorHints.find(
        (c) => Math.abs(c.y - y) <= 4 && Math.abs(c.x - x) <= Math.max(24, width)
      );

      const matchedHighlight = highlights.find((hl) => {
        const verticalOk = y >= hl.y1 - 4 && y <= hl.y2 + 4;
        if (!verticalOk) return false;
        const overlap = Math.min(x + width, hl.x2) - Math.max(x, hl.x1);
        return overlap >= width * 0.4;
      });

      const markers: string[] = [];
      if (matchedUnderline) {
        markers.push(isReddishHex(matchedUnderline.color) ? 'GẠCH_CHÂN_ĐỎ' : 'GẠCH_CHÂN');
      }
      if (matchedColorHint) {
        if (isReddishHex(matchedColorHint.color)) markers.push('CHỮ_ĐỎ');
        else if (isDistinctEmphasisColorHex(matchedColorHint.color)) markers.push('CHỮ_MÀU');
      }
      if (matchedHighlight) {
        markers.push('TÔ_SÁNG');
      }

      runs.push({
        x,
        y,
        width,
        height,
        str,
        markerKey: markers.join('+'),
      });
    }

    const totalReadableChars = runs.reduce((sum, r) => sum + r.str.trim().length, 0);
    if (totalReadableChars < 15) {
      if (hasImageOps) {
        scanPagesPendingOcr.push(pNum);
        pageBlocks.push(`--- Trang ${pNum} [SCAN_NO_TEXT_LAYER] ---`);
      } else {
        pageBlocks.push(`--- Trang ${pNum} ---`);
      }
      continue;
    }

    textPagesCount += 1;

    const pageBodyLines = serializePdfPageRuns(runs);
    const pageLines: string[] = [`--- Trang ${pNum} ---`, ...pageBodyLines];
    pageBlocks.push(pageLines.join('\n'));
  }

  return {
    annotatedText: pageBlocks.join('\n'),
    totalPages,
    textPagesCount,
    scanPagesPendingOcr,
  };
}

/**
 * Phân tích XML từng slide của file PowerPoint (.pptx) giữ nguyên GẠCH CHÂN (đen/đỏ), CHỮ ĐỎ và CHỮ MÀU.
 */
export function parsePowerPointSlideXml(xml: string, slideNumber: number): string {
  const paragraphs = xml.split(/<\/a:p>/g);
  const lines: string[] = [];

  for (const p of paragraphs) {
    const runRegex = /<a:r\b[^>]*>([\s\S]*?)<\/a:r>/g;
    let match: RegExpExecArray | null;
    const segments: AnnotatedSegment[] = [];

    while ((match = runRegex.exec(p)) !== null) {
      const runContent = match[1];
      const rPrMatch = runContent.match(/<a:rPr\b([^>]*)>([\s\S]*?)<\/a:rPr>|<a:rPr\b([^>]*)\/>/);
      const rPrAttrs = rPrMatch ? rPrMatch[1] || rPrMatch[3] || '' : '';
      const rPrBody = rPrMatch ? rPrMatch[2] || '' : '';

      const tMatch = runContent.match(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/);
      const rawText = tMatch ? decodeXmlEntities(tMatch[1]) : '';
      if (!rawText) continue;

      const uAttr = rPrAttrs.match(/\bu\s*=\s*["']([^"']+)["']/i);
      const hasUnderline = Boolean(uAttr && uAttr[1].toLowerCase() !== 'none');

      const uFillColor = rPrBody.match(/<a:uFill\b[\s\S]*?<a:srgbClr\b[^>]*val\s*=\s*["']([^"']+)["']/i);
      const isRedUnderline = hasUnderline && isReddishHex(uFillColor?.[1]);

      const solidFillMatch = rPrBody.match(
        /^(?:(?!<a:uFill)[\s\S])*?<a:solidFill\b[^>]*>[\s\S]*?<a:srgbClr\b[^>]*val\s*=\s*["']([^"']+)["']/i
      );
      const colorVal = solidFillMatch?.[1];
      const isRedText = isReddishHex(colorVal);
      const isColoredText = !isRedText && isDistinctEmphasisColorHex(colorVal);

      const hlColor = rPrBody.match(/<a:highlight\b[\s\S]*?<a:srgbClr\b[^>]*val\s*=\s*["']([^"']+)["']/i);
      const isHighlighted = Boolean(hlColor && isDistinctHighlightFill(hlColor[1]));

      const markers: string[] = [];
      if (isRedUnderline) markers.push('GẠCH_CHÂN_ĐỎ');
      else if (hasUnderline) markers.push('GẠCH_CHÂN');
      if (isRedText) markers.push('CHỮ_ĐỎ');
      else if (isColoredText) markers.push('CHỮ_MÀU');
      if (isHighlighted) markers.push('TÔ_SÁNG');

      segments.push({
        markerKey: markers.join('+'),
        text: rawText,
      });
    }

    const cleaned = mergeAndSerializeSegments(segments);
    if (cleaned) {
      lines.push(cleaned);
    }
  }

  if (lines.length === 0) return '';
  return `--- Slide ${slideNumber} ---\n${lines.join('\n')}`;
}

/**
 * Phân tích XML của OpenDocument (.odt) giữ nguyên gạch chân, chữ đỏ, chữ màu và tô sáng.
 */
export function parseOdtContentXml(xml: string): string {
  const styleMap = new Map<string, StyleFormatting>();
  const styleRegex = /<style:style\b[^>]*style:name\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/style:style>/g;
  let sm: RegExpExecArray | null;
  while ((sm = styleRegex.exec(xml)) !== null) {
    const name = sm[1];
    const body = sm[2];
    const hasUnderline =
      /style:text-underline-style\s*=\s*["'](?!none)[^"']+["']/i.test(body) ||
      /style:text-underline-type\s*=\s*["'](?!none)[^"']+["']/i.test(body);
    const colorMatch = body.match(/fo:color\s*=\s*["']([^"']+)["']/i);
    const bgMatch = body.match(/fo:background-color\s*=\s*["']([^"']+)["']/i);
    const isRedText = isReddishHex(colorMatch?.[1]);
    const isColoredText = !isRedText && isDistinctEmphasisColorHex(colorMatch?.[1]);
    const isHighlighted = isDistinctHighlightFill(bgMatch?.[1]);
    if (hasUnderline || isRedText || isColoredText || isHighlighted) {
      styleMap.set(name, {
        hasUnderline,
        isRedUnderline: false,
        isRedText,
        isColoredText,
        isHighlighted,
      });
    }
  }

  const lines: string[] = ['--- Trang 1 ---'];
  const pRegex = /<text:(?:p|h)\b([^>]*)>([\s\S]*?)<\/text:(?:p|h)>/g;
  let pm: RegExpExecArray | null;
  while ((pm = pRegex.exec(xml)) !== null) {
    const pAttrs = pm[1];
    const pBody = pm[2];
    const pStyle = pAttrs.match(/text:style-name\s*=\s*["']([^"']+)["']/i)?.[1];
    const pFmt = pStyle ? styleMap.get(pStyle) : undefined;

    const annotatedBody = pBody.replace(
      /<text:span\b([^>]*)>([\s\S]*?)<\/text:span>/g,
      (_m, sAttrs: string, inner: string) => {
        const sName = sAttrs.match(/text:style-name\s*=\s*["']([^"']+)["']/i)?.[1];
        const sFmt = sName ? styleMap.get(sName) : undefined;
        const cleanInner = decodeXmlEntities(inner.replace(/<[^>]+>/g, ''));
        if (!cleanInner.trim() || /^_+$/.test(cleanInner.trim())) return cleanInner;
        const markers: string[] = [];
        if (sFmt?.hasUnderline || pFmt?.hasUnderline) markers.push('GẠCH_CHÂN');
        if (sFmt?.isRedText || pFmt?.isRedText) markers.push('CHỮ_ĐỎ');
        else if (sFmt?.isColoredText || pFmt?.isColoredText) markers.push('CHỮ_MÀU');
        if (sFmt?.isHighlighted || pFmt?.isHighlighted) markers.push('TÔ_SÁNG');
        return markers.length > 0 ? `[[${markers.join('+')}:${cleanInner}]]` : cleanInner;
      }
    );

    let line = decodeXmlEntities(annotatedBody.replace(/<text:tab\b[^>]*\/>/g, ' ').replace(/<[^>]+>/g, '')).trim();
    if (line && pFmt && !line.includes('[[')) {
      const markers: string[] = [];
      if (pFmt.hasUnderline) markers.push('GẠCH_CHÂN');
      if (pFmt.isRedText) markers.push('CHỮ_ĐỎ');
      else if (pFmt.isColoredText) markers.push('CHỮ_MÀU');
      if (pFmt.isHighlighted) markers.push('TÔ_SÁNG');
      if (markers.length > 0 && !/^_+$/.test(line)) {
        line = `[[${markers.join('+')}:${line}]]`;
      }
    }
    if (line) lines.push(line);
  }
  return lines.join('\n');
}

/**
 * Phân tích tệp RTF (hoặc file .doc lưu định dạng RTF):
 * Giữ nguyên nét gạch chân (\ul) và màu chữ đỏ/màu nhấn (\cfN theo \colortbl) + tô sáng (\highlightN).
 */
export function parseRtfToAnnotatedText(rtfRaw: string): string {
  const redColorIndexes = new Set<number>();
  const emphasisColorIndexes = new Set<number>();
  const colorTblMatch = rtfRaw.match(/\{\\colortbl\s*;?([\s\S]*?)\}/);
  if (colorTblMatch) {
    const entries = colorTblMatch[1].split(';');
    const hasLeadingAuto = /\{\\colortbl\s*;/.test(rtfRaw);
    entries.forEach((entry, idx) => {
      const colorIdx = hasLeadingAuto ? idx + 1 : idx;
      const r = Number(entry.match(/\\red(\d+)/)?.[1] ?? 0);
      const g = Number(entry.match(/\\green(\d+)/)?.[1] ?? 0);
      const b = Number(entry.match(/\\blue(\d+)/)?.[1] ?? 0);
      const rgbStr = `rgb(${r},${g},${b})`;
      if (isReddishHex(rgbStr)) {
        redColorIndexes.add(colorIdx);
      } else if (isDistinctEmphasisColorHex(rgbStr)) {
        emphasisColorIndexes.add(colorIdx);
      }
    });
  }

  interface RtfState {
    underline: boolean;
    red: boolean;
    colored: boolean;
    highlight: boolean;
    skipGroup: boolean;
  }

  const stack: RtfState[] = [{ underline: false, red: false, colored: false, highlight: false, skipGroup: false }];
  const current = () => stack[stack.length - 1];
  const segments: AnnotatedSegment[] = [];

  const pushText = (txt: string) => {
    const st = current();
    if (st.skipGroup || !txt) return;
    if (txt === '\n') {
      segments.push({ markerKey: '', text: '\n' });
      return;
    }
    const markers: string[] = [];
    if (st.underline && st.red) markers.push('GẠCH_CHÂN_ĐỎ', 'CHỮ_ĐỎ');
    else if (st.underline) markers.push('GẠCH_CHÂN');
    else if (st.red) markers.push('CHỮ_ĐỎ');
    if (!st.red && st.colored) markers.push('CHỮ_MÀU');
    if (st.highlight) markers.push('TÔ_SÁNG');
    segments.push({ markerKey: markers.join('+'), text: txt });
  };

  const SKIP_DESTINATIONS = new Set([
    'fonttbl',
    'colortbl',
    'stylesheet',
    'info',
    'pict',
    'object',
    'header',
    'footer',
    'headerl',
    'headerr',
    'headerf',
    'footerl',
    'footerr',
    'footerf',
    'listtable',
    'listoverridetable',
    'xmlopen',
    'datastore',
    'themedata',
    'colorschememapping',
  ]);

  let i = 0;
  let ucSkipCount = 1;
  while (i < rtfRaw.length) {
    const ch = rtfRaw[i];
    if (ch === '{') {
      const prev = current();
      stack.push({ ...prev });
      i += 1;
      continue;
    }
    if (ch === '}') {
      if (stack.length > 1) stack.pop();
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      i += 1;
      continue;
    }
    if (ch === '\\') {
      const next = rtfRaw[i + 1];
      if (next === '\\' || next === '{' || next === '}') {
        pushText(next);
        i += 2;
        continue;
      }
      if (next === '~') {
        pushText(' ');
        i += 2;
        continue;
      }
      if (next === '*') {
        current().skipGroup = true;
        i += 2;
        continue;
      }
      if (next === '\'') {
        const hex = rtfRaw.slice(i + 2, i + 4);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          const byte = parseInt(hex, 16);
          pushText(Buffer.from([byte]).toString('latin1'));
          i += 4;
          continue;
        }
      }

      const cwMatch = rtfRaw.slice(i + 1).match(/^([a-zA-Z]+)(-?\d+)?[ ]?/);
      if (cwMatch) {
        const word = cwMatch[1];
        const param = cwMatch[2] !== undefined ? Number(cwMatch[2]) : undefined;
        i += 1 + cwMatch[0].length;

        if (SKIP_DESTINATIONS.has(word)) {
          current().skipGroup = true;
        } else if (word === 'par' || word === 'line') {
          pushText('\n');
        } else if (word === 'tab') {
          pushText(' ');
        } else if (word === 'row') {
          pushText('\n');
        } else if (word === 'cell') {
          pushText(' | ');
        } else if (word === 'uc' && param !== undefined) {
          ucSkipCount = Math.max(0, param);
        } else if (word === 'u' && param !== undefined) {
          const cp = param < 0 ? 65536 + param : param;
          pushText(String.fromCodePoint(cp));
          let skipped = 0;
          while (skipped < ucSkipCount && i < rtfRaw.length && rtfRaw[i] !== '\\' && rtfRaw[i] !== '{' && rtfRaw[i] !== '}') {
            i += 1;
            skipped += 1;
          }
          if (skipped === 0 && rtfRaw.slice(i, i + 2) === "\\'") {
            i += 4;
          }
        } else if (word === 'ulnone' || (word === 'ul' && param === 0)) {
          current().underline = false;
        } else if (word === 'ul' || word === 'uldb' || word === 'ulth' || word === 'ulw') {
          current().underline = true;
        } else if (word === 'cf' && param !== undefined) {
          current().red = redColorIndexes.has(param);
          current().colored = emphasisColorIndexes.has(param);
        } else if (word === 'highlight' && param !== undefined) {
          current().highlight = param > 0;
        } else if (word === 'plain') {
          current().underline = false;
          current().red = false;
          current().colored = false;
          current().highlight = false;
        }
        continue;
      }
    }

    pushText(ch);
    i += 1;
  }

  const lines = mergeAndSerializeSegments(segments)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return `--- Trang 1 ---\n${lines.join('\n')}`;
}

function decodeQuotedPrintable(input: string): string {
  const unfolded = input.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < unfolded.length; i++) {
    if (unfolded[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(unfolded.slice(i + 1, i + 3))) {
      bytes.push(parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(unfolded.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

/**
 * Phân tích tệp HTML / MHTML (hoặc Word lưu định dạng .doc Web Page):
 * Giữ nguyên <u>, <ins>, <mark>, style underline, tô sáng và màu chữ nhấn.
 */
export function parseHtmlToAnnotatedText(rawHtml: string): string {
  let html = rawHtml;
  if (/MIME-Version:/i.test(html) && /Content-Type:\s*text\/html/i.test(html)) {
    const qpBlock = html.match(/Content-Type:\s*text\/html[\s\S]*?\r?\n\r?\n([\s\S]*?)(?:\r?\n--[A-Za-z0-9_=-]+|$)/i);
    if (qpBlock) {
      html = /Content-Transfer-Encoding:\s*quoted-printable/i.test(rawHtml)
        ? decodeQuotedPrintable(qpBlock[1])
        : qpBlock[1];
    }
  }

  html = html
    .replace(/<head\b[\s\S]*?<\/head>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  html = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<\/(?:td|th)>/gi, ' | ');

  html = html.replace(/<(?:u|ins)\b[^>]*>([\s\S]*?)<\/(?:u|ins)>/gi, (_m, inner: string) => {
    const stripped = decodeXmlEntities(inner.replace(/<[^>]+>/g, '')).trim();
    if (!stripped || /^_+$/.test(stripped)) return stripped;
    return `[[GẠCH_CHÂN:${stripped}]]`;
  });

  html = html.replace(/<mark\b[^>]*>([\s\S]*?)<\/mark>/gi, (_m, inner: string) => {
    const stripped = decodeXmlEntities(inner.replace(/<[^>]+>/g, '')).trim();
    if (!stripped || /^_+$/.test(stripped) || stripped.includes('[[')) return inner;
    return `[[TÔ_SÁNG:${stripped}]]`;
  });

  html = html.replace(/<(span|font)\b([^>]*)>([\s\S]*?)<\/\1>/gi, (_m, _tag: string, attrs: string, inner: string) => {
    const style = attrs.match(/style\s*=\s*["']([^"']*)["']/i)?.[1] || '';
    const colorAttr = attrs.match(/color\s*=\s*["']([^"']+)["']/i)?.[1];
    const styleColor = style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i)?.[1]?.trim();
    const bgColor = style.match(/(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i)?.[1]?.trim();
    const isUnder = /text-decoration(?:-line)?\s*:\s*[^;]*underline/i.test(style);
    const resolvedColor = styleColor || colorAttr;
    const isRed = isReddishHex(resolvedColor);
    const isColored = !isRed && isDistinctEmphasisColorHex(resolvedColor);
    const isHighlight = isDistinctHighlightFill(bgColor);

    if (!isUnder && !isRed && !isColored && !isHighlight) return inner;
    const stripped = decodeXmlEntities(inner.replace(/<[^>]+>/g, '')).trim();
    if (!stripped || /^_+$/.test(stripped) || stripped.includes('[[')) return inner;

    const markers: string[] = [];
    if (isUnder && isRed) markers.push('GẠCH_CHÂN_ĐỎ', 'CHỮ_ĐỎ');
    else if (isUnder) markers.push('GẠCH_CHÂN');
    else if (isRed) markers.push('CHỮ_ĐỎ');
    else if (isColored) markers.push('CHỮ_MÀU');
    if (isHighlight) markers.push('TÔ_SÁNG');
    return `[[${markers.join('+')}:${stripped}]]`;
  });

  const plain = decodeXmlEntities(
    html
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
  );
  const lines = plain
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+\|\s+$/, '').trim())
    .filter(Boolean);
  return `--- Trang 1 ---\n${lines.join('\n')}`;
}

/**
 * Giải mã buffer văn bản linh hoạt (UTF-8, UTF-16LE, UTF-16BE) kèm hỗ trợ thẻ <u> / ++...++ trong văn bản.
 */
export function decodeTextBufferFlexibly(buffer: Buffer): string {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le');
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.alloc(buffer.length - 2);
    for (let i = 2; i + 1 < buffer.length; i += 2) {
      swapped[i - 2] = buffer[i + 1];
      swapped[i - 1] = buffer[i];
    }
    return swapped.toString('utf16le');
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString('utf8');
  }

  const sampleLen = Math.min(buffer.length, 400);
  if (sampleLen >= 20) {
    let oddZeros = 0;
    for (let i = 1; i < sampleLen; i += 2) {
      if (buffer[i] === 0) oddZeros += 1;
    }
    if (oddZeros > sampleLen / 4) {
      return buffer.toString('utf16le');
    }
  }

  const utf8 = buffer.toString('utf8');
  const badCount = (utf8.match(/\uFFFD/g) || []).length;
  if (badCount > 5 && badCount > utf8.length * 0.02) {
    return buffer.toString('latin1');
  }
  return utf8;
}

function convertInlineTextUnderlines(text: string): string {
  return text
    .replace(/<(?:u|ins)\b[^>]*>([\s\S]*?)<\/(?:u|ins)>/gi, (_m, inner: string) => {
      const t = inner.trim();
      return t && !/^_+$/.test(t) ? `[[GẠCH_CHÂN:${t}]]` : inner;
    })
    .replace(/<mark\b[^>]*>([\s\S]*?)<\/mark>/gi, (_m, inner: string) => {
      const t = inner.trim();
      return t && !/^_+$/.test(t) ? `[[TÔ_SÁNG:${t}]]` : inner;
    })
    .replace(/\+\+([^+\n]{1,160})\+\+/g, (_m, inner: string) => {
      const t = inner.trim();
      return t && !/^_+$/.test(t) ? `[[GẠCH_CHÂN:${t}]]` : inner;
    });
}

function extractReadableTextFromLegacyDoc(buffer: Buffer): string {
  const chunks: string[] = [];
  let run = '';
  for (let i = 0; i + 1 < buffer.length; i += 2) {
    const code = buffer.readUInt16LE(i);
    const isReadable =
      code === 0x0d ||
      code === 0x0a ||
      code === 0x09 ||
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0x00c0 && code <= 0x024f) ||
      (code >= 0x1e00 && code <= 0x1eff);
    if (isReadable) {
      run += code === 0x0d ? '\n' : String.fromCharCode(code);
    } else {
      if (run.trim().length >= 8 && /[a-zA-ZÀ-ỹ0-9]/.test(run)) {
        chunks.push(run.trim());
      }
      run = '';
    }
  }
  if (run.trim().length >= 8) chunks.push(run.trim());

  if (chunks.join('\n').length < 40) {
    const asciiMatches = buffer.toString('latin1').match(/[A-Za-z0-9.,:;?!()\[\]\/+\-*= \t\r\n]{16,}/g) || [];
    const filtered = asciiMatches
      .map((s) => s.trim())
      .filter((s) => s.length >= 12 && !/Root Entry|WordDocument|Microsoft|Table/i.test(s));
    return `--- Trang 1 ---\n${filtered.join('\n')}`;
  }

  return `--- Trang 1 ---\n${chunks.join('\n')}`;
}

export function splitAnnotatedTextIntoChunks(
  text: string,
  maxChars = 6500,
  maxQuestionsPerChunk = 18
): TextChunk[] {
  const lines = text.split(/\r?\n/);
  const questionStartPattern =
    /^\s*(?:\[\[(?:[^\]:]+):)?(?:Câu(?:\s+số)?|Question|Q)\s*\.?\s*\d+\s*[:.)\-]?/i;
  const pageHeaderPattern = /^---\s*(?:Trang|Slide)\s+(\d+)(?:\s*\[[^\]]+\])?\s*---$/i;

  const chunks: TextChunk[] = [];
  let currentLines: string[] = [];
  let currentChars = 0;
  let currentQCount = 0;
  let currentPage = 1;
  let chunkStartPage = 1;

  const flushChunk = () => {
    const joined = currentLines.join('\n').trim();
    if (!joined) return;
    const idx = chunks.length;
    chunks.push({
      index: idx,
      label:
        chunkStartPage === currentPage
          ? `Phần ${idx + 1} (Trang/Slide ${chunkStartPage})`
          : `Phần ${idx + 1} (Trang/Slide ${chunkStartPage}–${currentPage})`,
      text: joined,
      startPage: chunkStartPage,
      endPage: currentPage,
    });
    currentLines = [`--- Trang ${currentPage} ---`];
    currentChars = 0;
    currentQCount = 0;
    chunkStartPage = currentPage;
  };

  for (const line of lines) {
    const pageMatch = line.trim().match(pageHeaderPattern);
    if (pageMatch) {
      currentPage = Number(pageMatch[1]) || currentPage;
    }

    const isQuestionStart = questionStartPattern.test(line);
    if (
      isQuestionStart &&
      currentQCount > 0 &&
      (currentQCount >= maxQuestionsPerChunk || currentChars + line.length > maxChars)
    ) {
      flushChunk();
    } else if (!isQuestionStart && currentChars > maxChars * 1.45 && currentLines.length > 0) {
      flushChunk();
    }

    currentLines.push(line);
    currentChars += line.length + 1;
    if (isQuestionStart) {
      currentQCount += 1;
    }
  }

  flushChunk();
  return chunks.length > 0
    ? chunks
    : [{ index: 0, label: 'Phần 1', text: text.trim(), startPage: 1, endPage: 1 }];
}

export async function splitPdfBufferIntoChunks(
  buffer: Buffer,
  pagesPerChunk = 4,
  onlyPageNumbers?: number[]
): Promise<{ totalPages: number; chunks: PdfChunk[] }> {
  try {
    const srcDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const totalPages = srcDoc.getPageCount();
    if (totalPages === 0) {
      return {
        totalPages: 1,
        chunks: [
          {
            index: 0,
            label: 'Toàn bộ PDF',
            startPage: 1,
            endPage: 1,
            base64Data: buffer.toString('base64'),
            mimeType: 'application/pdf',
          },
        ],
      };
    }

    if (onlyPageNumbers && onlyPageNumbers.length > 0) {
      const validPages = Array.from(
        new Set(onlyPageNumbers.filter((p) => p >= 1 && p <= totalPages))
      ).sort((a, b) => a - b);
      const chunks: PdfChunk[] = [];
      for (let i = 0; i < validPages.length; i += pagesPerChunk) {
        const group = validPages.slice(i, i + pagesPerChunk);
        const subDoc = await PDFDocument.create();
        const copied = await subDoc.copyPages(
          srcDoc,
          group.map((p) => p - 1)
        );
        for (const page of copied) subDoc.addPage(page);
        const bytes = await subDoc.save();
        chunks.push({
          index: chunks.length,
          label:
            group.length === 1
              ? `Trang ${group[0]} (Scan)`
              : `Trang ${group[0]}–${group[group.length - 1]} (Scan)`,
          startPage: group[0],
          endPage: group[group.length - 1],
          base64Data: Buffer.from(bytes).toString('base64'),
          mimeType: 'application/pdf',
        });
      }
      return { totalPages, chunks };
    }

    if (totalPages <= pagesPerChunk) {
      return {
        totalPages,
        chunks: [
          {
            index: 0,
            label: `Trang 1–${totalPages}`,
            startPage: 1,
            endPage: totalPages,
            base64Data: buffer.toString('base64'),
            mimeType: 'application/pdf',
          },
        ],
      };
    }

    const chunks: PdfChunk[] = [];
    const step = Math.max(1, pagesPerChunk - 1);

    for (let startIdx = 0; startIdx < totalPages; startIdx += step) {
      const endIdx = Math.min(totalPages - 1, startIdx + pagesPerChunk - 1);
      const subDoc = await PDFDocument.create();
      const pageIndices: number[] = [];
      for (let p = startIdx; p <= endIdx; p++) {
        pageIndices.push(p);
      }
      const copied = await subDoc.copyPages(srcDoc, pageIndices);
      for (const page of copied) {
        subDoc.addPage(page);
      }
      const bytes = await subDoc.save();
      chunks.push({
        index: chunks.length,
        label: `Trang ${startIdx + 1}–${endIdx + 1}`,
        startPage: startIdx + 1,
        endPage: endIdx + 1,
        base64Data: Buffer.from(bytes).toString('base64'),
        mimeType: 'application/pdf',
      });

      if (endIdx >= totalPages - 1) break;
    }

    return { totalPages, chunks };
  } catch {
    return {
      totalPages: 1,
      chunks: [
        {
          index: 0,
          label: 'Toàn bộ PDF',
          startPage: 1,
          endPage: 1,
          base64Data: buffer.toString('base64'),
          mimeType: 'application/pdf',
        },
      ],
    };
  }
}

export async function splitPdfChunkIntoSinglePages(base64Data: string, startPage: number): Promise<PdfChunk[]> {
  try {
    const buf = Buffer.from(base64Data, 'base64');
    const srcDoc = await PDFDocument.load(buf, { ignoreEncryption: true });
    const count = srcDoc.getPageCount();
    if (count <= 1) return [];
    const singleChunks: PdfChunk[] = [];
    for (let i = 0; i < count; i++) {
      const subDoc = await PDFDocument.create();
      const [copied] = await subDoc.copyPages(srcDoc, [i]);
      subDoc.addPage(copied);
      const bytes = await subDoc.save();
      const pageNum = startPage + i;
      singleChunks.push({
        index: i,
        label: `Trang ${pageNum}`,
        startPage: pageNum,
        endPage: pageNum,
        base64Data: Buffer.from(bytes).toString('base64'),
        mimeType: 'application/pdf',
      });
    }
    return singleChunks;
  } catch {
    return [];
  }
}

/**
 * Tự động nhận diện cấu trúc tệp thực tế (theo magic bytes + nội dung)
 * để đọc trực tiếp DOCX, DOC, PPTX, ODT, PDF (lớp văn bản + nét gạch chân/màu sắc 0đ), RTF, HTML, TXT, CSV, MD, Ảnh.
 */
export async function parseStudyDocumentBuffer(
  buffer: Buffer,
  fileName: string,
  mimeType: string
): Promise<ParsedDocumentPayload> {
  const lower = fileName.toLowerCase();
  const contentHash = computeContentHash(buffer);
  const headAscii = buffer.subarray(0, 512).toString('latin1');
  const isZipMagic = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  const isPdfMagic = headAscii.startsWith('%PDF');
  const isRtfMagic = /^\s*\{\\rtf/i.test(headAscii);
  const isOle2Magic =
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0;
  const isPngMagic = buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  const isJpgMagic = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isWebpMagic = headAscii.startsWith('RIFF') && headAscii.includes('WEBP');

  // 1. Hình ảnh (PNG, JPG, WEBP)
  if (isPngMagic || isJpgMagic || isWebpMagic || mimeType.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(lower)) {
    const resolvedMime = isPngMagic
      ? 'image/png'
      : isWebpMagic
      ? 'image/webp'
      : isJpgMagic
      ? 'image/jpeg'
      : mimeType && mimeType.startsWith('image/')
      ? mimeType
      : 'image/jpeg';
    return {
      kind: 'multimodal_binary',
      mimeType: resolvedMime,
      base64Data: buffer.toString('base64'),
      rawBuffer: buffer,
      scanPagesPendingOcr: [1],
      contentHash,
      notes: 'Tệp hình ảnh scan/chụp đề cương (không có lớp văn bản nhúng).',
    };
  }

  // 2. PDF: trích xuất lớp văn bản + tọa độ nét gạch chân/màu sắc bằng pdfjs-dist (0 lượt API AI)
  if (isPdfMagic || lower.endsWith('.pdf') || mimeType === 'application/pdf') {
    try {
      const pdfExtracted = await extractPdfStructuredText(buffer);
      if (pdfExtracted.textPagesCount > 0) {
        const scanNotice =
          pdfExtracted.scanPagesPendingOcr.length > 0
            ? ` · Lưu ý: ${pdfExtracted.scanPagesPendingOcr.length} trang ảnh scan (${pdfExtracted.scanPagesPendingOcr.join(', ')}) chưa có lớp chữ.`
            : '';
        return {
          kind: 'annotated_text',
          annotatedText: pdfExtracted.annotatedText,
          rawBuffer: buffer,
          mimeType: 'application/pdf',
          pageCountEstimate: pdfExtracted.totalPages,
          scanPagesPendingOcr: pdfExtracted.scanPagesPendingOcr,
          contentHash,
          notes: `Đã đọc trực tiếp ${pdfExtracted.textPagesCount}/${pdfExtracted.totalPages} trang PDF (kèm màu chữ, tô sáng & nét gạch chân, 0 lượt AI)${scanNotice}`,
        };
      }
      return {
        kind: 'multimodal_binary',
        mimeType: 'application/pdf',
        base64Data: buffer.toString('base64'),
        rawBuffer: buffer,
        pageCountEstimate: pdfExtracted.totalPages,
        scanPagesPendingOcr:
          pdfExtracted.scanPagesPendingOcr.length > 0
            ? pdfExtracted.scanPagesPendingOcr
            : Array.from({ length: pdfExtracted.totalPages }, (_, i) => i + 1),
        contentHash,
        notes: `PDF scan ảnh toàn bộ (${pdfExtracted.totalPages} trang không có lớp văn bản).`,
      };
    } catch {
      return {
        kind: 'multimodal_binary',
        mimeType: 'application/pdf',
        base64Data: buffer.toString('base64'),
        rawBuffer: buffer,
        pageCountEstimate: 1,
        scanPagesPendingOcr: [1],
        contentHash,
        notes: 'PDF có cấu trúc đặc biệt chưa đọc được lớp chữ cục bộ.',
      };
    }
  }

  // 3. ZIP containers (DOCX, PPTX, ODT)
  if (isZipMagic || lower.endsWith('.docx') || lower.endsWith('.pptx') || lower.endsWith('.odt')) {
    try {
      const zip = await JSZip.loadAsync(buffer);
      const docFile = zip.file('word/document.xml');
      if (docFile) {
        const xml = await docFile.async('string');
        const stylesFile = zip.file('word/styles.xml');
        const stylesXml = stylesFile ? await stylesFile.async('string') : undefined;
        const numberingFile = zip.file('word/numbering.xml');
        const numberingXml = numberingFile ? await numberingFile.async('string') : undefined;
        const annotatedText = parseWordDocumentXml(xml, stylesXml, numberingXml);
        const pageMatches = annotatedText.match(/--- Trang \d+ ---/g);
        return {
          kind: 'annotated_text',
          annotatedText,
          pageCountEstimate: pageMatches ? pageMatches.length : 1,
          contentHash,
          notes: 'Đã trích xuất Word DOCX kèm gạch chân (đen/đỏ), chữ màu, tô sáng, đánh số tự động, công thức và bảng biểu.',
        };
      }

      const slideFiles = Object.keys(zip.files)
        .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
        .sort((a, b) => {
          const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
          const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
          return na - nb;
        });
      if (slideFiles.length > 0) {
        const slideTexts: string[] = [];
        for (const slidePath of slideFiles) {
          const slideNum = Number(slidePath.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
          const xml = await zip.file(slidePath)!.async('string');
          const parsed = parsePowerPointSlideXml(xml, slideNum);
          if (parsed) slideTexts.push(parsed);
        }
        return {
          kind: 'annotated_text',
          annotatedText: slideTexts.join('\n\n'),
          pageCountEstimate: slideFiles.length,
          contentHash,
          notes: `Đã trích xuất ${slideFiles.length} slide PPTX kèm dấu gạch chân (đen/đỏ) và màu chữ.`,
        };
      }

      const odtFile = zip.file('content.xml');
      if (odtFile) {
        const xml = await odtFile.async('string');
        const annotatedText = parseOdtContentXml(xml);
        return {
          kind: 'annotated_text',
          annotatedText,
          pageCountEstimate: 1,
          contentHash,
          notes: 'Đã trích xuất tài liệu OpenDocument (.odt) kèm định dạng gạch chân, tô sáng và màu chữ.',
        };
      }
    } catch {
      // Fallback sang RTF/HTML/Text bên dưới
    }
  }

  // 4. RTF
  if (isRtfMagic || lower.endsWith('.rtf') || mimeType.includes('rtf')) {
    const rtfUtf8 = buffer.toString('utf8');
    const rtfStr = /\uFFFD/.test(rtfUtf8) ? buffer.toString('latin1') : rtfUtf8;
    return {
      kind: 'annotated_text',
      annotatedText: parseRtfToAnnotatedText(rtfStr),
      pageCountEstimate: 1,
      contentHash,
      notes: 'Đã trích xuất tài liệu RTF kèm dấu gạch chân, tô sáng và chữ màu.',
    };
  }

  // 5. HTML / MHTML
  const decodedPreview = decodeTextBufferFlexibly(buffer);
  const looksLikeHtml =
    lower.endsWith('.html') ||
    lower.endsWith('.htm') ||
    mimeType.includes('html') ||
    /<!doctype\s+html|<html\b|<w:WordDocument|MIME-Version:/i.test(decodedPreview.slice(0, 2000));

  if (looksLikeHtml) {
    return {
      kind: 'annotated_text',
      annotatedText: parseHtmlToAnnotatedText(decodedPreview),
      pageCountEstimate: 1,
      contentHash,
      notes: 'Đã trích xuất tài liệu HTML/Web-Word kèm thẻ gạch chân, tô sáng và màu chữ.',
    };
  }

  // 6. Legacy OLE2 .doc binary
  if (isOle2Magic || lower.endsWith('.doc')) {
    const extracted = extractReadableTextFromLegacyDoc(buffer);
    return {
      kind: 'annotated_text',
      annotatedText: extracted,
      pageCountEstimate: 1,
      contentHash,
      notes: 'Đã đọc tệp Word (.doc) cũ và chuyển sang văn bản để tìm câu hỏi và bảng đáp án.',
    };
  }

  // 7. Văn bản thuần (TXT, MD, CSV...)
  const cleanText = convertInlineTextUnderlines(decodedPreview);
  if (cleanText.trim().length > 0) {
    return {
      kind: 'annotated_text',
      annotatedText: cleanText,
      pageCountEstimate: 1,
      contentHash,
      notes: 'Đã đọc nội dung văn bản linh hoạt (tự động nhận diện bảng mã UTF-8/UTF-16 và dấu gạch chân).',
    };
  }

  return {
    kind: 'annotated_text',
    annotatedText: '',
    pageCountEstimate: 1,
    contentHash,
    notes: 'Tệp trống hoặc không có văn bản đọc được.',
  };
}
