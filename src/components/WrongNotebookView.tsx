import { useMemo } from 'react';
import { BookmarkX, NotebookPen, RotateCcw } from 'lucide-react';
import type { Question, StudentProgressState, Subject } from '../types/index';

interface WrongNotebookViewProps {
  subjects: Subject[];
  questions: Question[];
  progress: StudentProgressState;
  onPracticeQuestions: (subject: Subject, subset: Question[]) => void;
}

export function WrongNotebookView({
  subjects,
  questions,
  progress,
  onPracticeQuestions,
}: WrongNotebookViewProps) {
  const wrongGroups = useMemo(() => {
    return subjects
      .map((sub) => {
        const subWrong = questions.filter((q) => {
          if (!q.published || q.subjectId !== sub.id) return false;
          const st = progress.statsByQuestion[q.id];
          const hasNote = Boolean(progress.notesByQuestion[q.id]?.trim());
          return (st && (st.lastResult === 'wrong' || st.wrongCount > 0)) || hasNote;
        });
        return { subject: sub, items: subWrong };
      })
      .filter((g) => g.items.length > 0);
  }, [subjects, questions, progress]);

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="space-y-1">
        <p className="text-xs font-semibold text-blue-600 dark:text-cyan-400">
          Ghi nhớ cá nhân · {progress.studentName}
        </p>
        <h1 className="display-font text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
          Sổ câu hỏi cần ôn lại
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Các câu bạn trả lời chưa đúng hoặc đã thêm ghi chú sẽ tự động tập hợp tại đây.
        </p>
      </div>

      {wrongGroups.length === 0 ? (
        <div className="p-10 sm:p-14 rounded-[30px] liquid-glass border border-white/85 dark:border-white/10 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-blue-50 dark:bg-cyan-950/60 flex items-center justify-center mx-auto">
            <BookmarkX className="w-7 h-7 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
          </div>
          <h2 className="display-font text-xl font-bold text-slate-900 dark:text-white">
            Sổ câu sai hiện đang trống
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
            Khi bạn luyện tập và làm nhầm câu nào hoặc lưu ghi chú công thức riêng, hệ thống sẽ tự động giữ lại ở đây để bạn ôn nhanh trước giờ kiểm tra.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {wrongGroups.map(({ subject, items }) => (
            <section
              key={subject.id}
              className="p-5 sm:p-7 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-xs font-semibold text-blue-600 dark:text-cyan-400">
                    {subject.code} · {items.length} câu cần xem lại
                  </p>
                  <h2 className="display-font text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                    {subject.name}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onPracticeQuestions(subject, items)}
                  className="min-h-[44px] px-4 py-2 rounded-xl liquid-btn-primary text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  <span>Ôn lại {items.length} câu này</span>
                </button>
              </div>

              <div className="divide-y divide-slate-200/70 dark:divide-white/10">
                {items.map((q) => {
                  const st = progress.statsByQuestion[q.id];
                  const note = progress.notesByQuestion[q.id];
                  return (
                    <div key={q.id} className="py-3.5 space-y-1.5">
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {st ? `Sai ${st.wrongCount} lần / ${st.attempts} lượt làm` : 'Có ghi chú cá nhân'} ·{' '}
                        {q.sourcePage || 'Đề cương'}
                      </p>
                      <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                        {q.prompt}
                      </p>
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
    </div>
  );
}
