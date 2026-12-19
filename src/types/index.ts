// Shared Domain Types for 10B4 Hòn Gai Online Study Platform

export type QuestionType = 'multiple_choice' | 'true_false' | 'short_answer';

export type QuestionReviewStatus =
  | 'identified'
  | 'needs_review'
  | 'unanswered'
  | 'confirmed'
  | 'published';

export interface Subject {
  id: string;
  name: string;
  code: string;
  teacher?: string;
  description: string;
  accentColor: string;
  orderIndex: number;
  createdAt: string;
}

export interface Topic {
  id: string;
  subjectId: string;
  title: string;
  description?: string;
  orderIndex: number;
  createdAt: string;
}

export type AnswerSource =
  | 'teacher_underline'
  | 'teacher_color'
  | 'teacher_highlight'
  | 'teacher_symbol'
  | 'document_answer_key'
  | 'ai_proposed'
  | 'admin_manual'
  | 'none';

export type IssueCategory =
  | 'ocr_error'
  | 'structure_anomaly'
  | 'duplicate_risk'
  | 'missing_sequence'
  | 'missing_options'
  | 'missing_content'
  | 'conflict'
  | 'unanswered';

export type QuestionModerationCategory =
  | 'verified'
  | 'needs_check'
  | 'missing_answer'
  | 'missing_content'
  | 'duplicate_question'
  | 'unidentified_answer';

export interface RevisionHistoryEntry {
  at: string;
  actor: string;
  action: string;
  previousAnswer?: string;
  newAnswer?: string;
  note?: string;
}

export interface DocumentSectionSummary {
  sectionIndex: number;
  sectionTitle: string;
  sectionKind: 'chapter' | 'lesson' | 'questions' | 'theory' | 'answer_key';
  questionCount: number;
  expectedMinOrder?: number;
  expectedMaxOrder?: number;
  missingNumbers: number[];
  duplicateNumbers: number[];
}

export interface ExtractionProgressState {
  totalChunks: number;
  completedChunks: number;
  isComplete: boolean;
  expectedSourceCount: number;
  lastError?: string;
}

export interface ExtractionIntegrityReport {
  expectedSourceCount: number;
  extractedCount: number;
  completeAnswersCount?: number;
  classifiedCounts: {
    multiple_choice: number;
    true_false: number;
    short_answer: number;
  };
  statusCounts: Record<QuestionReviewStatus, number>;
  missingNumbers: number[];
  duplicateNumbers: number[];
  outOfOrderNumbers: number[];
  structuralIssues: Array<{
    tempId?: string;
    orderNumber?: number;
    issue: string;
  }>;
  sectionsSummary?: DocumentSectionSummary[];
  duplicateRiskItems?: Array<{
    tempId: string;
    orderNumber?: number;
    sectionTitle?: string;
    duplicateOfTempId: string;
    reason: string;
  }>;
  ocrOrStructureIssues?: Array<{
    tempId?: string;
    orderNumber?: number;
    page?: string;
    issue: string;
  }>;
  scanPagesPendingOcr?: number[];
  processingDurationMs?: number;
  engineMode?: 'algorithmic_zero_ai' | 'hybrid_ai_assisted';
  contentHash?: string;
  allowMissingOverride?: boolean;
  canPublish: boolean;
  blockingReasons: string[];
}

export interface StudyDocument {
  id: string;
  subjectId: string;
  topicId?: string;
  title: string;
  editionLabel: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  fileUrl: string;
  contentHash?: string;
  status: 'draft' | 'published';
  extractionSummary?: string;
  draftQuestions?: ExtractionDraftItem[];
  extractionProgress?: ExtractionProgressState;
  integrityReport?: ExtractionIntegrityReport;
  uploadedAt: string;
}

export interface TrueFalseStatement {
  key: 'a' | 'b' | 'c' | 'd';
  text: string;
  isTrue: boolean | null;
}

export type AnswerOrigin = 'official_doc' | 'ai_proposed' | 'admin_manual' | 'unverified';

export type AnswerLocation =
  | 'inline_underline'
  | 'inline_color'
  | 'inline_highlight'
  | 'inline_symbol'
  | 'below_question'
  | 'page_footer'
  | 'section_end'
  | 'doc_end_key'
  | 'table_key'
  | 'none';

export type OptionKey = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

export interface Question {
  id: string;
  subjectId: string;
  topicId?: string;
  documentId?: string;
  orderNumber?: number;
  sortIndex?: number;
  sectionIndex?: number;
  sectionTitle?: string;
  sharedContext?: string;
  type: QuestionType;
  prompt: string;
  options?: { key: OptionKey; text: string }[];
  correctOption?: OptionKey | null;
  statements?: TrueFalseStatement[];
  acceptedAnswers?: string[];
  numericTolerance?: number;
  acceptedUnit?: string;
  parsedGivens?: string;
  sourceDocName?: string;
  sourcePage?: string;
  sourceExcerpt?: string;
  markingEvidence?: string;
  teacherOriginalAnswer?: string | null;
  aiProposedAnswer?: string | null;
  aiProposedReason?: string;
  answerSource?: AnswerSource;
  answerOrigin?: AnswerOrigin;
  answerLocation?: AnswerLocation;
  answerConfidence?: 'high' | 'medium' | 'low';
  crossPageMerged?: boolean;
  suspectedConflictReason?: string;
  issueCategory?: IssueCategory;
  confirmedBy?: string;
  revisionHistory?: RevisionHistoryEntry[];
  reviewStatus?: QuestionReviewStatus;
  needsReview: boolean;
  reviewReason?: string;
  published: boolean;
  explanation?: QuestionExplanation;
  createdAt: string;
  updatedAt: string;
}

export interface QuestionExplanation {
  officialAnswerNote?: string;
  teacherConflictWarning?: string;
  correctAnswerSummary: string;
  whyWrong?: string;
  recognitionCue: string;
  keywords: string[];
  memoryTip?: string;
  commonMistake?: string;
  curriculumReference: string;
}

export type QuestionReportReason =
  | 'wrong_answer'
  | 'typo_content'
  | 'missing_options'
  | 'missing_image_formula'
  | 'other';

export type QuestionReportStatus = 'open' | 'in_progress' | 'resolved';

export interface QuestionReport {
  id: string;
  questionId: string;
  subjectId: string;
  documentId?: string;
  documentTitle?: string;
  questionPrompt: string;
  reporterName: string;
  profileKey?: string;
  deviceId?: string;
  reasonCategory: QuestionReportReason;
  description: string;
  status: QuestionReportStatus;
  adminNote?: string;
  createdAt: string;
  resolvedAt?: string;
}

export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  coverUrl: string;
  audioUrl: string;
  durationSec: number;
  isBuiltIn?: boolean;
  createdAt: string;
}

export interface QuestionAttemptStats {
  questionId: string;
  subjectId: string;
  topicId?: string;
  attempts: number;
  wrongCount: number;
  correctStreak: number;
  lastAttemptAt: string;
  lastResult: 'correct' | 'wrong';
  nextReviewAt: string;
}

export interface WrongQuestionRecord {
  questionId: string;
  selectedAnswerText: string;
  correctAnswerText: string;
  wrongAt: string;
  resolved?: boolean;
}

export interface AttemptLogEntry {
  questionId: string;
  subjectId: string;
  topicId?: string;
  documentId?: string;
  isCorrect: boolean;
  at: string;
}

export interface PracticeSessionRecord {
  id: string;
  subjectId: string;
  subjectName: string;
  documentId?: string;
  mode: PracticeMode;
  totalQuestions: number;
  correctCount: number;
  durationSec: number;
  completedAt: string;
}

export interface StudentProgressState {
  studentName: string;
  statsByQuestion: Record<string, QuestionAttemptStats>;
  recentSessions: PracticeSessionRecord[];
  notesByQuestion: Record<string, string>;
  bookmarkedIds?: string[];
  wrongRecords?: Record<string, WrongQuestionRecord>;
  attemptLog?: AttemptLogEntry[];
}

export type PracticeMode =
  | 'smart_review'
  | 'topic_focus'
  | 'full_outline'
  | 'wrong_only'
  | 'exam_sim'
  | 'type_focus';

export interface SavedQuizQuestionState {
  selectedOption: OptionKey | null;
  tfSelections: Partial<Record<'a' | 'b' | 'c' | 'd', boolean>>;
  shortInput: string;
  checkedResult: {
    isCorrect: boolean;
    studentAnswerText: string;
    correctAnswerText: string;
  } | null;
}

export interface SavedQuizSessionLog {
  questionId: string;
  isCorrect: boolean;
  studentAnswerText: string;
  correctAnswerText: string;
}

export interface SavedQuizSession {
  id: string;
  subjectId: string;
  subjectName: string;
  mode: PracticeMode;
  documentId?: string;
  topicId?: string;
  questionType?: QuestionType;
  bookmarkedOnly?: boolean;
  rangeStart?: number;
  rangeEnd?: number;
  poolTotal?: number;
  /** Vị trí liên tục 1-based trong danh sách môn/bộ lọc gốc cho từng câu trong phiên (cùng thứ tự với questionIds). */
  displayNumbers?: number[];
  shuffleQuestions?: boolean;
  shuffleOptions?: boolean;
  examMinutes?: number;
  questionIds: string[];
  currentIndex: number;
  elapsedSec: number;
  answerStates: Record<string, SavedQuizQuestionState>;
  answeredLogs: SavedQuizSessionLog[];
  updatedAt: string;
}

export interface ExtractionDraftItem {
  tempId: string;
  orderNumber?: number;
  sortIndex?: number;
  sectionIndex?: number;
  sectionTitle?: string;
  sharedContext?: string;
  type: QuestionType;
  prompt: string;
  options?: { key: OptionKey; text: string }[];
  correctOption?: OptionKey | null;
  statements?: TrueFalseStatement[];
  acceptedAnswers?: string[];
  numericTolerance?: number;
  acceptedUnit?: string;
  parsedGivens?: string;
  sourcePage?: string;
  sourceExcerpt?: string;
  markingEvidence?: string;
  teacherOriginalAnswer?: string | null;
  aiProposedAnswer?: string | null;
  aiProposedReason?: string;
  answerSource?: AnswerSource;
  answerOrigin?: AnswerOrigin;
  answerLocation?: AnswerLocation;
  answerConfidence?: 'high' | 'medium' | 'low';
  crossPageMerged?: boolean;
  suspectedConflictReason?: string;
  issueCategory?: IssueCategory;
  confirmedBy?: string;
  revisionHistory?: RevisionHistoryEntry[];
  reviewStatus: QuestionReviewStatus;
  needsReview: boolean;
  reviewReason?: string;
  explanation?: QuestionExplanation;
}

export interface DeviceVisitRecord {
  deviceId: string;
  studentName: string;
  deviceType: 'mobile' | 'tablet' | 'desktop';
  browser: string;
  os: string;
  visitCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface DeviceVisitListResponse {
  records: DeviceVisitRecord[];
  storageMode: 'supabase' | 'local';
  migrationRequired?: boolean;
  migrationMessage?: string;
}

export interface AiBudgetStatus {
  modelId: string;
  freeTierOnly: boolean;
  paidUpgradeAllowed: boolean;
  geminiConfigured: boolean;
  pausedByAdmin: boolean;
  quotaExhausted: boolean;
  quotaPausedReason?: string;
  quotaCooldownUntil?: string;
  dateKey: string;
  callsToday: number;
  dailyLimit: number;
  callsLastMinute: number;
  rpmLimit: number;
  cachedHitsToday: number;
  zeroCostLocalOpsToday: number;
}

