import type {
  Question,
  SavedQuizSession,
} from '../types/index';

const SAVED_SESSIONS_STORAGE_KEY = '10b4_saved_quiz_sessions_v1';

export type SavedQuizSessionsMap = Record<string, SavedQuizSession>;

function buildStorageKey(profileKey?: string): string {
  const safe = (profileKey || 'default_10b4').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${SAVED_SESSIONS_STORAGE_KEY}_${safe}`;
}

export function loadSavedQuizSessions(profileKey?: string): SavedQuizSessionsMap {
  try {
    const raw = localStorage.getItem(buildStorageKey(profileKey));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: SavedQuizSessionsMap = {};
    for (const [subjectId, entry] of Object.entries(parsed)) {
      if (
        entry &&
        typeof entry === 'object' &&
        Array.isArray((entry as SavedQuizSession).questionIds) &&
        (entry as SavedQuizSession).questionIds.length > 0 &&
        typeof (entry as SavedQuizSession).subjectId === 'string'
      ) {
        clean[subjectId] = entry as SavedQuizSession;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function persistSavedQuizSessions(
  sessions: SavedQuizSessionsMap,
  profileKey?: string
): void {
  try {
    const keys = Object.keys(sessions);
    if (keys.length === 0) {
      localStorage.removeItem(buildStorageKey(profileKey));
      return;
    }
    localStorage.setItem(buildStorageKey(profileKey), JSON.stringify(sessions));
  } catch {
    // ignore storage quota errors gracefully
  }
}

export function upsertSavedQuizSession(
  sessions: SavedQuizSessionsMap,
  session: SavedQuizSession
): SavedQuizSessionsMap {
  return {
    ...sessions,
    [session.subjectId]: {
      ...session,
      updatedAt: session.updatedAt || new Date().toISOString(),
    },
  };
}

export function removeSavedQuizSession(
  sessions: SavedQuizSessionsMap,
  subjectId: string
): SavedQuizSessionsMap {
  if (!sessions[subjectId]) return sessions;
  const next = { ...sessions };
  delete next[subjectId];
  return next;
}

export function getMostRecentSavedSession(
  sessions: SavedQuizSessionsMap
): SavedQuizSession | null {
  const list = Object.values(sessions).filter(
    (s) => s && s.questionIds.length > 0 && s.answeredLogs.length < s.questionIds.length
  );
  if (list.length === 0) return null;
  list.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  return list[0];
}

export interface RehydratedQuizSession {
  questions: Question[];
  displayNumbers: number[];
  currentIndex: number;
  elapsedSec: number;
  answerStates: SavedQuizSession['answerStates'];
  answeredLogs: Array<{
    question: Question;
    isCorrect: boolean;
    studentAnswerText: string;
    correctAnswerText: string;
  }>;
}

export function rehydrateSavedQuizSession(
  saved: SavedQuizSession,
  allPublishedQuestions: Question[]
): RehydratedQuizSession | null {
  const byId = new Map<string, Question>();
  for (const q of allPublishedQuestions) {
    if (q.published) byId.set(q.id, q);
  }

  const questions: Question[] = [];
  const displayNumbers: number[] = [];
  const originalCurrentId = saved.questionIds[saved.currentIndex];
  let remappedCurrentIndex = -1;

  for (let i = 0; i < saved.questionIds.length; i++) {
    const qId = saved.questionIds[i];
    const q = byId.get(qId);
    if (!q) continue;
    if (qId === originalCurrentId) {
      remappedCurrentIndex = questions.length;
    }
    questions.push(q);
    const num = saved.displayNumbers?.[i];
    displayNumbers.push(typeof num === 'number' && num >= 1 ? num : i + 1);
  }

  if (questions.length === 0) return null;

  const safeIndex =
    remappedCurrentIndex >= 0
      ? remappedCurrentIndex
      : Math.max(0, Math.min(saved.currentIndex, questions.length - 1));

  const hydratedLogs = saved.answeredLogs
    .map((entry) => {
      const q = byId.get(entry.questionId);
      if (!q) return null;
      return {
        question: q,
        isCorrect: entry.isCorrect,
        studentAnswerText: entry.studentAnswerText,
        correctAnswerText: entry.correctAnswerText,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  return {
    questions,
    displayNumbers,
    currentIndex: safeIndex,
    elapsedSec: Math.max(0, Math.floor(saved.elapsedSec || 0)),
    answerStates: saved.answerStates || {},
    answeredLogs: hydratedLogs,
  };
}

/**
 * Tách tiền tố "Câu 85: " ở đầu prompt khi hiển thị để tránh gây nhầm lẫn
 * với số thứ tự liên tục trong bộ lọc (VD: vị trí 200/304 nhưng đề gốc là Câu 85).
 */
export function stripLeadingQuestionPrefix(prompt: string): {
  body: string;
  originalLabelNumber: number | null;
} {
  const trimmed = prompt.trim();
  const match = trimmed.match(
    /^(?:\[|\()?\s*(?:C[aâ]u(?:\s+s[oố])?|Question|Q)\s*\.?\s*(\d{1,4})\s*(?:\]|\))?\s*(?:[:.\-]\s*|\s+(?=\[|[A-ZÀ-Ỹ]))/i
  );
  if (!match) {
    return { body: trimmed, originalLabelNumber: null };
  }
  const num = Number.parseInt(match[1], 10);
  const body = trimmed.slice(match[0].length).trim();
  if (!body) {
    return { body: trimmed, originalLabelNumber: Number.isFinite(num) ? num : null };
  }
  return {
    body,
    originalLabelNumber: Number.isFinite(num) && num >= 1 ? num : null,
  };
}

export function getFirstUnansweredPosition(
  pool: Question[],
  statsByQuestion: Record<string, { attempts?: number } | undefined>
): number | null {
  for (let i = 0; i < pool.length; i++) {
    const st = statsByQuestion[pool[i].id];
    if (!st || !st.attempts) {
      return i + 1;
    }
  }
  return null;
}

export interface RangePresetChunk {
  label: string;
  sublabel: string;
  start: number;
  end: number;
  kind: 'section' | 'chunk' | 'all' | 'resume_unanswered';
}

/**
 * Tạo các nút chọn nhanh khoảng câu dễ hiểu cho học sinh:
 * - Tất cả (1–N)
 * - Từng Phần/Chương nếu tài liệu có nhiều sectionIndex (VD: Phần 1: 1–115, Phần 2: 116–224...)
 * - Hoặc chia theo từng cụm 50 câu (1–50, 51–100, ...)
 */
export function buildQuickRangePresets(
  pool: Question[],
  chunkSize = 50
): RangePresetChunk[] {
  const total = pool.length;
  if (total <= 1) return [];

  const presets: RangePresetChunk[] = [];

  // 1. Detect contiguous multi-section blocks (e.g. Lịch sử: Phần 1 = 1..115, Phần 2 = 116..224, Phần 3 = 225..304)
  const docGroups = new Map<string, Set<number>>();
  for (const q of pool) {
    const dKey = q.documentId || 'default';
    if (!docGroups.has(dKey)) docGroups.set(dKey, new Set());
    docGroups.get(dKey)!.add(q.sectionIndex ?? 1);
  }
  const hasSingleDocMultiSection =
    docGroups.size === 1 && Array.from(docGroups.values())[0].size > 1;

  if (hasSingleDocMultiSection) {
    let runStart = 1;
    let currentSec = pool[0].sectionIndex ?? 1;
    let currentTitle = (pool[0].sectionTitle || '').trim();

    for (let i = 1; i <= total; i++) {
      const nextSec = i < total ? (pool[i].sectionIndex ?? 1) : -1;
      if (nextSec !== currentSec) {
        const count = i - runStart + 1;
        const shortTitle =
          currentTitle && currentTitle.length <= 28 && !/^nội dung chung$/i.test(currentTitle)
            ? currentTitle
            : `Phần ${currentSec}`;
        presets.push({
          label: `${shortTitle}`,
          sublabel: `Vị trí ${runStart}–${i} (${count} câu)`,
          start: runStart,
          end: i,
          kind: 'section',
        });
        if (i < total) {
          runStart = i + 1;
          currentSec = nextSec;
          currentTitle = (pool[i].sectionTitle || '').trim();
        }
      }
    }
  }

  // 2. Fixed-size chunks (useful for any large subject > chunkSize)
  if (total > chunkSize) {
    for (let start = 1; start <= total; start += chunkSize) {
      const end = Math.min(total, start + chunkSize - 1);
      presets.push({
        label: `${start}–${end}`,
        sublabel: `${end - start + 1} câu`,
        start,
        end,
        kind: 'chunk',
      });
    }
  }

  return presets;
}

export function describeQuestionPosition(
  q: Question,
  continuousPosition: number
): string {
  const { originalLabelNumber } = stripLeadingQuestionPrefix(q.prompt);
  const docOrder = q.orderNumber ?? originalLabelNumber;
  const sectionText =
    q.sectionIndex && q.sectionIndex > 1
      ? `Phần ${q.sectionIndex}`
      : q.sectionTitle && !/^nội dung chung$/i.test(q.sectionTitle.trim())
      ? q.sectionTitle.trim()
      : undefined;

  const parts: string[] = [];
  if (sectionText) parts.push(sectionText);
  if (docOrder !== null && docOrder !== undefined && docOrder !== continuousPosition) {
    parts.push(`Đề gốc: Câu ${docOrder}`);
  }
  return parts.join(' · ');
}
