import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Clock,
  ExternalLink,
  FileText,
  Layers,
  Play,
  RotateCcw,
  Search,
  Shuffle,
  Sparkles,
} from 'lucide-react';
import type {
  PracticeMode,
  Question,
  QuestionType,
  StudentProgressState,
  StudyDocument,
  Subject,
  Topic,
} from '../types/index';
import { computeSubjectProgress } from '../utils/quizLogic';

export interface PracticeLaunchConfig {
  subjectId: string;
  mode: PracticeMode;
  topicId?: string;
  questionType?: QuestionType;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  examMinutes?: number;
}

interface SubjectDetailViewProps {
  subject: Subject;
  topics: Topic[];
  documents: StudyDocument[];
  questions: Question[];
  progress: StudentProgressState;
  onBack: () => void;
  onLaunchPractice: (config: PracticeLaunchConfig) => void;
}

export function SubjectDetailView({
  subject,
  topics,
  documents,
  questions,
  progress,
  onBack,
  onLaunchPractice,
}: SubjectDetailViewProps) {
  const [selectedTopicId, setSelectedTopicId] = useState<string>('all');
  const [selectedType, setSelectedType] = useState<'all' | QuestionType>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);

  const subjectTopics = useMemo(
    () => topics.filter((t) => t.subjectId === subject.id).sort((a, b) => a.orderIndex - b.orderIndex),
    [topics, subject.id]
  );

  const subjectDocs = useMemo(
    () => documents.filter((d) => d.subjectId === subject.id),
    [documents, subject.id]
  );

  const subjectQuestions = useMemo(
    () => questions.filter((q) => q.subjectId === subject.id && q.published),
    [questions, subject.id]
  );

  const stats = useMemo(
    () => computeSubjectProgress(subject.id, questions, progress.statsByQuestion),
    [subject.id, questions, progress.statsByQuestion]
  );

  const filteredQuestions = useMemo(() => {
    return subjectQuestions.filter((q) => {
      if (selectedTopicId !== 'all' && q.topicId !== selectedTopicId) return false;
      if (selectedType !== 'all' && q.type !== selectedType) return false;
      if (searchTerm.trim() && !q.prompt.toLowerCase().includes(searchTerm.trim().toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [subjectQuestions, selectedTopicId, selectedType, searchTerm]);

  const countsByType = useMemo(() => {
    return {
      mc: subjectQuestions.filter((q) => q.type === 'multiple_choice').length,
      tf: subjectQuestions.filter((q) => q.type === 'true_false').length,
      sa: subjectQuestions.filter((q) => q.type === 'short_answer').length,
    };
  }, [subjectQuestions]);

  const launch = (mode: PracticeMode, examMinutes?: number) => {
    onLaunchPractice({
      subjectId: subject.id,
      mode,
      topicId: selectedTopicId !== 'all' ? selectedTopicId : undefined,
      questionType: selectedType !== 'all' ? selectedType : undefined,
      shuffleQuestions,
      shuffleOptions,
      examMinutes,
    });
  };

  return (
    <div className="space-y-7 md:space-y-9">
      {/* Back + Editorial Subject Header */}
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] px-3 -ml-3 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-white/10 inline-flex items-center gap-2 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Tất cả môn học</span>
        </button>

        <section className="p-6 sm:p-8 rounded-[30px] liquid-glass border border-white/85 dark:border-white/10 space-y-6">
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-6">
            <div className="space-y-2">
              <p className="font-mono text-xs font-semibold text-blue-600 dark:text-cyan-400 tracking-wide">
                {subject.code}
                {subject.teacher ? ` · ${subject.teacher}` : ''}
              </p>
              <h1 className="display-font text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                {subject.name}
              </h1>
              {subject.description && (
                <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
                  {subject.description}
                </p>
              )}
            </div>

            {/* Unboxed Hairline Metrics */}
            <div className="flex items-center gap-7 sm:gap-9 shrink-0 pt-3 md:pt-0 border-t md:border-t-0 border-slate-200/70 dark:border-white/10">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Tổng câu</p>
                <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {stats.totalPublished}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Chính xác</p>
                <p className="font-mono text-2xl font-bold text-teal-600 dark:text-emerald-400 tabular-nums mt-0.5">
                  {stats.accuracyRate}%
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Cần ôn lại</p>
                <p className="font-mono text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
                  {stats.wrongPendingCount}
                </p>
              </div>
            </div>
          </div>

          {stats.weakTopicIds.length > 0 && (
            <div className="pt-4 border-t border-slate-200/70 dark:border-white/10 flex items-start gap-2.5 text-sm text-amber-800 dark:text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <div>
                <span className="font-semibold">Chủ đề cần lưu ý: </span>
                {stats.weakTopicIds
                  .map((tid) => subjectTopics.find((t) => t.id === tid)?.title)
                  .filter(Boolean)
                  .join(', ')}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Practice Modes & Filter Controls */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h2 className="display-font text-xl font-bold text-slate-900 dark:text-white">
            Bắt đầu luyện tập
          </h2>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="min-h-[40px] px-3.5 py-1.5 rounded-xl liquid-glass border border-white/85 dark:border-white/10 flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={shuffleQuestions}
                onChange={(e) => setShuffleQuestions(e.target.checked)}
                className="w-4 h-4 rounded accent-blue-600"
              />
              <Shuffle className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              <span>Trộn câu hỏi</span>
            </label>

            <label className="min-h-[40px] px-3.5 py-1.5 rounded-xl liquid-glass border border-white/85 dark:border-white/10 flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={shuffleOptions}
                onChange={(e) => setShuffleOptions(e.target.checked)}
                className="w-4 h-4 rounded accent-blue-600"
              />
              <span>Đảo đáp án A/B/C/D</span>
            </label>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="p-4 rounded-2xl liquid-glass border border-white/85 dark:border-white/10 flex flex-col md:flex-row gap-3">
          <div className="flex-1">
            <label htmlFor="topic-filter" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              Lọc theo chương / chủ đề
            </label>
            <select
              id="topic-filter"
              value={selectedTopicId}
              onChange={(e) => setSelectedTopicId(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/85 dark:bg-slate-900/90 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">Tất cả chuyên đề ({subjectQuestions.length} câu)</option>
              {subjectTopics.map((t) => {
                const count = subjectQuestions.filter((q) => q.topicId === t.id).length;
                return (
                  <option key={t.id} value={t.id}>
                    {t.title} ({count} câu)
                  </option>
                );
              })}
            </select>
          </div>

          <div className="md:w-auto">
            <span className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              Dạng bài tập
            </span>
            <div className="flex items-center gap-1 p-1 bg-slate-200/65 dark:bg-white/[0.06] rounded-xl overflow-x-auto">
              {[
                { id: 'all', label: `Tất cả (${subjectQuestions.length})` },
                { id: 'multiple_choice', label: `ABCD (${countsByType.mc})` },
                { id: 'true_false', label: `Đúng/Sai (${countsByType.tf})` },
                { id: 'short_answer', label: `Trả lời ngắn (${countsByType.sa})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSelectedType(tab.id as 'all' | QuestionType)}
                  className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                    selectedType === tab.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Mode Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
          <button
            type="button"
            disabled={subjectQuestions.length === 0}
            onClick={() => launch('smart_review')}
            className="text-left p-5 rounded-[24px] liquid-btn-primary disabled:opacity-45 disabled:cursor-not-allowed text-white space-y-2.5 transition-all active:scale-[0.98]"
          >
            <div className="flex items-center justify-between">
              <Sparkles className="w-5 h-5" aria-hidden="true" />
              <span className="text-xs font-medium opacity-90">Ưu tiên</span>
            </div>
            <h3 className="display-font text-lg font-bold">Ôn tập thông minh</h3>
            <p className="text-xs text-blue-50/90 leading-relaxed">
              Tự động xếp câu hay nhầm và câu chưa làm lên trước.
            </p>
          </button>

          <button
            type="button"
            disabled={filteredQuestions.length === 0}
            onClick={() => launch(selectedTopicId !== 'all' ? 'topic_focus' : 'full_outline')}
            className="text-left p-5 rounded-[24px] liquid-glass border border-white/85 dark:border-white/10 hover:border-blue-400 dark:hover:border-cyan-400 disabled:opacity-45 disabled:cursor-not-allowed space-y-2.5 transition-colors"
          >
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
              <Layers className="w-5 h-5 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
              <span className="font-mono text-xs font-semibold tabular-nums">
                {filteredQuestions.length} câu
              </span>
            </div>
            <h3 className="display-font text-lg font-bold text-slate-900 dark:text-white">
              Làm theo bộ lọc
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Ôn đúng chuyên đề và dạng bài tập bạn đã chọn.
            </p>
          </button>

          <button
            type="button"
            disabled={subjectQuestions.length === 0}
            onClick={() => launch('exam_sim', 15)}
            className="text-left p-5 rounded-[24px] liquid-glass border border-white/85 dark:border-white/10 hover:border-teal-400 dark:hover:border-emerald-400 disabled:opacity-45 disabled:cursor-not-allowed space-y-2.5 transition-colors"
          >
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
              <Clock className="w-5 h-5 text-teal-600 dark:text-emerald-400" aria-hidden="true" />
              <span className="font-mono text-xs font-semibold tabular-nums">15 phút</span>
            </div>
            <h3 className="display-font text-lg font-bold text-slate-900 dark:text-white">
              Kiểm tra mô phỏng
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Bấm giờ 15 phút và tổng kết điểm ngay khi nộp bài.
            </p>
          </button>

          <button
            type="button"
            disabled={stats.wrongPendingCount === 0}
            onClick={() => launch('wrong_only')}
            className="text-left p-5 rounded-[24px] liquid-glass border border-white/85 dark:border-white/10 hover:border-amber-400 dark:hover:border-amber-400 disabled:opacity-45 disabled:cursor-not-allowed space-y-2.5 transition-colors"
          >
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
              <RotateCcw className="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span className="font-mono text-xs font-semibold tabular-nums">
                {stats.wrongPendingCount} câu
              </span>
            </div>
            <h3 className="display-font text-lg font-bold text-slate-900 dark:text-white">
              Làm lại câu sai
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Sửa dứt điểm những câu trả lời chưa đúng trước đó.
            </p>
          </button>
        </div>
      </section>

      {/* Documents */}
      <section className="space-y-3">
        <h2 className="display-font text-lg font-bold text-slate-900 dark:text-white">
          Tài liệu đề cương ({subjectDocs.length})
        </h2>

        {subjectDocs.length === 0 ? (
          <p className="py-4 text-sm text-slate-500 dark:text-slate-400 border-t border-slate-200/70 dark:border-white/10">
            Chưa có tệp đề cương nào được xuất bản cho môn này.
          </p>
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-white/10 rounded-[24px] liquid-glass border border-white/85 dark:border-white/10 overflow-hidden">
            {subjectDocs.map((doc) => (
              <div
                key={doc.id}
                className="p-4 sm:px-6 flex items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-cyan-950/60 flex items-center justify-center shrink-0">
                    <FileText className="w-5 h-5 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {doc.editionLabel} · {doc.fileName}
                    </p>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {doc.title}
                    </h3>
                    {doc.extractionSummary && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                        {doc.extractionSummary}
                      </p>
                    )}
                  </div>
                </div>

                {doc.fileUrl && (
                  <a
                    href={doc.fileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/60 dark:bg-white/[0.04] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/10 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span>Mở tệp</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Question Bank Preview */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h2 className="display-font text-lg font-bold text-slate-900 dark:text-white">
            Danh sách câu hỏi ({filteredQuestions.length})
          </h2>
          <div className="relative w-full sm:w-72">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <label htmlFor="subject-question-search" className="sr-only">
              Tìm câu hỏi trong môn {subject.name}
            </label>
            <input
              id="subject-question-search"
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Tìm câu hỏi trong môn này..."
              className="w-full h-10 pl-10 pr-3 rounded-xl liquid-glass border border-white/85 dark:border-white/10 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {filteredQuestions.length === 0 ? (
          <div className="p-8 rounded-2xl liquid-glass border border-white/85 dark:border-white/10 text-center space-y-2">
            <BookOpen className="w-8 h-8 text-slate-400 mx-auto" aria-hidden="true" />
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Chưa có câu hỏi nào khớp với bộ lọc hiện tại.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-white/10 rounded-[26px] liquid-glass border border-white/85 dark:border-white/10 overflow-hidden">
            {filteredQuestions.slice(0, 30).map((q, idx) => {
              const typeLabel =
                q.type === 'multiple_choice'
                  ? 'Trắc nghiệm ABCD'
                  : q.type === 'true_false'
                  ? 'Đúng – Sai'
                  : 'Trả lời ngắn';
              const stat = progress.statsByQuestion[q.id];
              return (
                <div
                  key={q.id}
                  className="p-4 sm:px-6 flex items-start justify-between gap-4 hover:bg-white/40 dark:hover:bg-white/[0.03] transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Câu {idx + 1} · {typeLabel} · {q.sourcePage || 'Đề cương'}
                      {stat && (
                        <>
                          {' · '}
                          <span
                            className={
                              stat.lastResult === 'correct'
                                ? 'text-teal-600 dark:text-emerald-400 font-semibold'
                                : 'text-amber-600 dark:text-amber-400 font-semibold'
                            }
                          >
                            {stat.lastResult === 'correct' ? 'Đã làm đúng' : 'Cần ôn lại'}
                          </span>
                        </>
                      )}
                    </p>
                    <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                      {q.prompt}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => launch('topic_focus')}
                    aria-label={`Luyện từ câu ${idx + 1}`}
                    className="min-h-[42px] min-w-[42px] rounded-xl border border-slate-200/80 dark:border-white/15 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-cyan-950/60 dark:hover:text-cyan-300 shrink-0 transition-colors"
                  >
                    <Play className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
