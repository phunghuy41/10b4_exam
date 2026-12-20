import { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  BookmarkX,
  CheckCircle2,
  NotebookPen,
  Play,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  Question,
  StudentProgressState,
  StudyDocument,
  Subject,
  Topic,
} from '../types/index';
import { sortQuestionsOriginalOrder } from '../utils/quizLogic';

interface WrongNotebookViewProps {
  subjects: Subject[];
  topics: Topic[];
  documents: StudyDocument[];
  questions: Question[];
  progress: StudentProgressState;
  initialTab?: 'wrong' | 'bookmarked';
  onPracticeQuestions: (subject: Subject, subset: Question[]) => void;
  onToggleBookmark: (questionId: string) => void;
  onMarkWrongResolved: (questionId: string) => void;
  onClearPracticeHistory: () => void;
  onNavigateSubjects?: () => void;
}

function resolveCorrectAnswerText(q: Question): string {
  if (q.type === 'multiple_choice') {
    const opt = q.options?.find((o) => o.key === q.correctOption);
    return opt ? `${opt.key}. ${opt.text}` : String(q.correctOption ?? 'Chưa rõ');
  }
  if (q.type === 'true_false') {
    return (q.statements || [])
      .map((s) => `${s.key}) ${s.isTrue ? 'Đúng' : s.isTrue === false ? 'Sai' : '?'}`)
      .join(' · ');
  }
  return (q.acceptedAnswers || []).join(' hoặc ') || 'Chưa rõ';
}

export function WrongNotebookView({
  subjects,
  topics,
  documents,
  questions,
  progress,
  initialTab = 'wrong',
  onPracticeQuestions,
  onToggleBookmark,
  onMarkWrongResolved,
  onClearPracticeHistory,
  onNavigateSubjects,
}: WrongNotebookViewProps) {
  const [activeTab, setActiveTab] = useState<'wrong' | 'bookmarked'>(initialTab);
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [documentFilter, setDocumentFilter] = useState<string>('all');
  const [topicFilter, setTopicFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const publishedQuestions = useMemo(
    () => sortQuestionsOriginalOrder(questions.filter((q) => q.published)),
    [questions]
  );

  const bookmarkedSet = useMemo(
    () => new Set(progress.bookmarkedIds || []),
    [progress.bookmarkedIds]
  );

  const allWrongQuestions = useMemo(() => {
    return publishedQuestions.filter((q) => {
      const st = progress.statsByQuestion[q.id];
      const rec = progress.wrongRecords?.[q.id];
      const hasNote = Boolean(progress.notesByQuestion[q.id]?.trim());
      if (rec && rec.resolved) return false;
      if (st && st.lastResult === 'wrong') return true;
      if (rec && !rec.resolved) return true;
      return hasNote && (!st || st.lastResult !== 'correct');
    });
  }, [publishedQuestions, progress]);

  const allBookmarkedQuestions = useMemo(() => {
    return publishedQuestions.filter((q) => bookmarkedSet.has(q.id));
  }, [publishedQuestions, bookmarkedSet]);

  const availableDocs = useMemo(() => {
    return documents.filter(
      (d) => subjectFilter === 'all' || d.subjectId === subjectFilter
    );
  }, [documents, subjectFilter]);

  const availableTopics = useMemo(() => {
    return topics.filter(
      (t) => subjectFilter === 'all' || t.subjectId === subjectFilter
    );
  }, [topics, subjectFilter]);

  const filteredItems = useMemo(() => {
    const base = activeTab === 'wrong' ? allWrongQuestions : allBookmarkedQuestions;
    const kw = searchTerm.trim().toLowerCase();
    return base.filter((q) => {
      if (subjectFilter !== 'all' && q.subjectId !== subjectFilter) return false;
      if (documentFilter !== 'all' && q.documentId !== documentFilter) return false;
      if (topicFilter !== 'all' && q.topicId !== topicFilter) return false;
      if (kw && !q.prompt.toLowerCase().includes(kw)) return false;
      return true;
    });
  }, [
    activeTab,
    allWrongQuestions,
    allBookmarkedQuestions,
    subjectFilter,
    documentFilter,
    topicFilter,
    searchTerm,
  ]);

  const groupedBySubject = useMemo(() => {
    return subjects
      .map((sub) => ({
        subject: sub,
        items: filteredItems.filter((q) => q.subjectId === sub.id),
      }))
      .filter((g) => g.items.length > 0);
  }, [subjects, filteredItems]);

  const handlePracticeAllFiltered = () => {
    if (groupedBySubject.length === 0) return;
    if (groupedBySubject.length === 1) {
      onPracticeQuestions(groupedBySubject[0].subject, groupedBySubject[0].items);
      return;
    }
    // Practice first matching subject batch cleanly or all filtered under primary subject
    onPracticeQuestions(groupedBySubject[0].subject, filteredItems);
  };

  const totalWrongCount = allWrongQuestions.length;
  const totalBookmarkedCount = allBookmarkedQuestions.length;

  return (
    <div className="space-y-6 sm:space-y-7">
      {/* Header + Segmented Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-blue-600 dark:text-cyan-400">
            Ôn tập có mục tiêu · {progress.studentName}
          </p>
          <h1 className="display-font text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            {activeTab === 'wrong' ? 'Sổ câu sai cá nhân' : 'Câu hỏi đã đánh dấu'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {activeTab === 'wrong'
              ? 'Lưu tự động các câu làm sai, đối chiếu đáp án bạn đã chọn với đáp án đúng và làm lại đến khi nắm vững.'
              : 'Danh sách các câu quan trọng bạn đã đánh dấu để ôn tập lại bất cứ lúc nào.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex p-1 rounded-2xl bg-slate-200/75 dark:bg-white/[0.06] border border-white/60 dark:border-white/10">
            <button
              type="button"
              onClick={() => setActiveTab('wrong')}
              className={`min-h-[40px] px-4 py-1.5 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap transition-all ${
                activeTab === 'wrong'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Sổ câu sai ({totalWrongCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('bookmarked')}
              className={`min-h-[40px] px-4 py-1.5 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap transition-all ${
                activeTab === 'bookmarked'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Câu đã đánh dấu ({totalBookmarkedCount})
            </button>
          </div>
        </div>
      </div>

      {/* Filters & Bulk Actions */}
      <div className="p-4 sm:p-5 rounded-2xl liquid-glass border border-white/85 dark:border-white/10 space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="notebook-subject-filter" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              Môn học
            </label>
            <select
              id="notebook-subject-filter"
              value={subjectFilter}
              onChange={(e) => {
                setSubjectFilter(e.target.value);
                setDocumentFilter('all');
                setTopicFilter('all');
              }}
              className="w-full h-11 px-3 rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/85 dark:bg-slate-900/90 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">Tất cả môn học</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="notebook-doc-filter" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              Đề cương / Tài liệu
            </label>
            <select
              id="notebook-doc-filter"
              value={documentFilter}
              onChange={(e) => setDocumentFilter(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/85 dark:bg-slate-900/90 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">Tất cả đề cương</option>
              {availableDocs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="notebook-topic-filter" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              Chủ đề
            </label>
            <select
              id="notebook-topic-filter"
              value={topicFilter}
              onChange={(e) => setTopicFilter(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/85 dark:bg-slate-900/90 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">Tất cả chủ đề</option>
              {availableTopics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="notebook-search" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              Tìm nội dung câu hỏi
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <input
                id="notebook-search"
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Nhập từ khóa..."
                className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/85 dark:bg-slate-900/90 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-200/60 dark:border-white/10">
          <p className="text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
            Đang hiển thị <span className="font-mono font-bold text-blue-600 dark:text-cyan-400">{filteredItems.length}</span> câu hỏi
          </p>

          <div className="flex flex-wrap items-center gap-2">
            {filteredItems.length > 0 && (
              <button
                type="button"
                onClick={handlePracticeAllFiltered}
                className="min-h-[40px] px-4 py-2 rounded-xl liquid-btn-primary text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  {activeTab === 'wrong'
                    ? `Làm lại ${filteredItems.length} câu sai`
                    : `Làm lại ${filteredItems.length} câu đã đánh dấu`}
                </span>
              </button>
            )}

            {activeTab === 'wrong' && (totalWrongCount > 0 || progress.recentSessions.length > 0) && (
              <button
                type="button"
                onClick={() => setConfirmClearOpen(true)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/15 text-rose-700 dark:text-rose-300 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Xóa lịch sử luyện tập</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Content */}
      {groupedBySubject.length === 0 ? (
        <div className="p-10 sm:p-14 rounded-[30px] liquid-glass border border-white/85 dark:border-white/10 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-blue-50 dark:bg-cyan-950/60 flex items-center justify-center mx-auto">
            {activeTab === 'wrong' ? (
              <BookmarkX className="w-7 h-7 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
            ) : (
              <Bookmark className="w-7 h-7 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            )}
          </div>
          <h2 className="display-font text-xl font-bold text-slate-900 dark:text-white">
            {activeTab === 'wrong'
              ? totalWrongCount === 0
                ? 'Sổ câu sai hiện đang trống'
                : 'Không có câu sai nào khớp bộ lọc'
              : totalBookmarkedCount === 0
                ? 'Chưa có câu hỏi nào được đánh dấu'
                : 'Không có câu đã đánh dấu nào khớp bộ lọc'}
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
            {activeTab === 'wrong'
              ? 'Khi bạn luyện tập và chọn chưa đúng, hệ thống sẽ giữ nguyên đáp án bạn đã chọn cùng đáp án đúng để ôn lại hiệu quả.'
              : 'Trong lúc xem danh sách câu hỏi hoặc làm bài, hãy bấm biểu tượng Đánh dấu để lưu lại những câu cần học kỹ.'}
          </p>
          {onNavigateSubjects && (
            <button
              type="button"
              onClick={onNavigateSubjects}
              className="min-h-[44px] px-5 py-2.5 rounded-2xl liquid-btn-primary text-white text-sm font-semibold inline-flex items-center gap-2"
            >
              <Play className="w-4 h-4" aria-hidden="true" />
              <span>Chọn môn để luyện tập ngay</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {groupedBySubject.map(({ subject, items }) => (
            <section
              key={subject.id}
              className="p-5 sm:p-7 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-xs font-semibold text-blue-600 dark:text-cyan-400">
                    {subject.code} · {items.length} câu hỏi
                  </p>
                  <h2 className="display-font text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                    {subject.name}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onPracticeQuestions(subject, items)}
                  className="min-h-[42px] px-4 py-2 rounded-xl liquid-btn-primary text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Làm lại {items.length} câu môn này</span>
                </button>
              </div>

              <div className="divide-y divide-slate-200/70 dark:divide-white/10">
                {items.map((q) => {
                  const st = progress.statsByQuestion[q.id];
                  const wrongRec = progress.wrongRecords?.[q.id];
                  const note = progress.notesByQuestion[q.id];
                  const isBookmarked = bookmarkedSet.has(q.id);
                  const topicTitle = topics.find((t) => t.id === q.topicId)?.title;
                  const docTitle = documents.find((d) => d.id === q.documentId)?.title;
                  const correctText = wrongRec?.correctAnswerText || resolveCorrectAnswerText(q);

                  return (
                    <div key={q.id} className="py-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {docTitle ? `${docTitle} · ` : ''}
                          {topicTitle ? `${topicTitle} · ` : ''}
                          {st ? `Sai ${st.wrongCount} lần / ${st.attempts} lượt` : 'Đã đánh dấu'}
                        </p>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onToggleBookmark(q.id)}
                            aria-pressed={isBookmarked}
                            className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                              isBookmarked
                                ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                : 'border-slate-200/80 dark:border-white/15 bg-white/70 dark:bg-white/[0.04] text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} aria-hidden="true" />
                            <span>{isBookmarked ? 'Bỏ đánh dấu' : 'Đánh dấu'}</span>
                          </button>

                          {activeTab === 'wrong' && (
                            <button
                              type="button"
                              onClick={() => onMarkWrongResolved(q.id)}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Đánh dấu đã khắc phục</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => onPracticeQuestions(subject, [q])}
                            className="min-h-[34px] px-3 py-1 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Play className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Làm lại câu này</span>
                          </button>
                        </div>
                      </div>

                      <p className="text-sm sm:text-base font-medium text-slate-900 dark:text-slate-100 leading-relaxed">
                        {q.prompt}
                      </p>

                      {(wrongRec || activeTab === 'wrong') && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5 text-xs">
                          <div className="px-3 py-2 rounded-xl bg-rose-500/[0.08] border border-rose-500/20 text-rose-800 dark:text-rose-300">
                            <span className="font-semibold">Bạn đã chọn: </span>
                            <span>{wrongRec?.selectedAnswerText || 'Chưa ghi nhận lựa chọn'}</span>
                          </div>
                          <div className="px-3 py-2 rounded-xl bg-teal-500/[0.08] border border-teal-500/20 text-teal-800 dark:text-emerald-300">
                            <span className="font-semibold">Đáp án đúng: </span>
                            <span>{correctText}</span>
                          </div>
                        </div>
                      )}

                      {note && (
                        <p className="text-xs text-blue-700 dark:text-cyan-400 flex items-center gap-1.5 pt-0.5">
                          <NotebookPen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Ghi chú: {note}</span>
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* In-app Confirmation Modal for Clearing Practice History */}
      {confirmClearOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-history-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-md"
        >
          <div className="w-full max-w-md p-6 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 space-y-4">
            <h2 id="clear-history-dialog-title" className="display-font text-lg font-bold text-slate-900 dark:text-white">
              Xóa toàn bộ lịch sử luyện tập?
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Thao tác này sẽ đặt lại điểm thống kê, các phiên làm bài và danh sách câu sai cá nhân về 0. Các câu hỏi đã đánh dấu sẽ vẫn được giữ lại.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="min-h-[42px] px-4 py-2 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/5 dark:hover:bg-white/10"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  onClearPracticeHistory();
                  setConfirmClearOpen(false);
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold"
              >
                Xác nhận xóa
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
