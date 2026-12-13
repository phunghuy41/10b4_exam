import { useMemo, useState } from 'react';
import { Save, X } from 'lucide-react';
import type { Question, QuestionType, Subject, Topic, TrueFalseStatement } from '../types/index';

interface AdminQuestionEditorModalProps {
  initial?: Partial<Question>;
  subjects: Subject[];
  topics: Topic[];
  onClose: () => void;
  onSave: (
    payload: Partial<Question> & { subjectName?: string; topicTitle?: string }
  ) => Promise<void>;
}

export function AdminQuestionEditorModal({
  initial,
  subjects,
  topics,
  onClose,
  onSave,
}: AdminQuestionEditorModalProps) {
  const initialSubject = subjects.find((s) => s.id === initial?.subjectId);
  const initialTopic = topics.find((t) => t.id === initial?.topicId);

  const [subjectName, setSubjectName] = useState(initialSubject?.name || '');
  const [topicTitle, setTopicTitle] = useState(initialTopic?.title || '');
  const [type, setType] = useState<QuestionType>(initial?.type || 'multiple_choice');
  const [prompt, setPrompt] = useState(initial?.prompt || '');
  const [sourcePage, setSourcePage] = useState(initial?.sourcePage || 'Trang 1');
  const [markingEvidence, setMarkingEvidence] = useState(
    initial?.markingEvidence || 'Quản trị viên xác nhận'
  );
  const [needsReview, setNeedsReview] = useState(Boolean(initial?.needsReview));

  const [options, setOptions] = useState<Array<{ key: 'A' | 'B' | 'C' | 'D'; text: string }>>(
    initial?.options && initial.options.length === 4
      ? initial.options
      : [
          { key: 'A', text: '' },
          { key: 'B', text: '' },
          { key: 'C', text: '' },
          { key: 'D', text: '' },
        ]
  );
  const [correctOption, setCorrectOption] = useState<'A' | 'B' | 'C' | 'D' | ''>(
    initial?.correctOption || 'A'
  );

  const [statements, setStatements] = useState<TrueFalseStatement[]>(
    initial?.statements && initial.statements.length === 4
      ? initial.statements
      : [
          { key: 'a', text: '', isTrue: true },
          { key: 'b', text: '', isTrue: false },
          { key: 'c', text: '', isTrue: true },
          { key: 'd', text: '', isTrue: false },
        ]
  );

  const [acceptedRaw, setAcceptedRaw] = useState(
    (initial?.acceptedAnswers || []).join(', ')
  );
  const [numericTolerance, setNumericTolerance] = useState(
    initial?.numericTolerance !== undefined ? String(initial.numericTolerance) : '0.01'
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const matchedSubject = useMemo(
    () =>
      subjects.find(
        (s) => s.name.trim().toLowerCase() === subjectName.trim().toLowerCase()
      ),
    [subjects, subjectName]
  );

  const availableTopics = useMemo(
    () => (matchedSubject ? topics.filter((t) => t.subjectId === matchedSubject.id) : []),
    [topics, matchedSubject]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjectName.trim() || !prompt.trim()) {
      setError('Vui lòng nhập tên môn học và nội dung câu hỏi.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const payload: Partial<Question> & { subjectName?: string; topicTitle?: string } = {
        ...(initial?.id ? { id: initial.id } : {}),
        subjectId: matchedSubject?.id,
        subjectName: subjectName.trim(),
        topicTitle: topicTitle.trim(),
        documentId: initial?.documentId,
        type,
        prompt: prompt.trim(),
        sourceDocName: initial?.sourceDocName || 'Biên soạn bởi Quản trị viên',
        sourcePage: sourcePage.trim() || 'Trang 1',
        markingEvidence: markingEvidence.trim(),
        needsReview,
        published: !needsReview,
      };

      if (type === 'multiple_choice') {
        payload.options = options.map((o) => ({ key: o.key, text: o.text.trim() }));
        payload.correctOption = (correctOption || null) as Question['correctOption'];
      } else if (type === 'true_false') {
        payload.statements = statements.map((s) => ({
          key: s.key,
          text: s.text.trim(),
          isTrue: s.isTrue,
        }));
      } else {
        payload.acceptedAnswers = acceptedRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const tol = Number(numericTolerance);
        payload.numericTolerance = Number.isFinite(tol) ? tol : 0.01;
      }

      await onSave(payload);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu câu hỏi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="q-editor-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-6 bg-slate-950/65 backdrop-blur-md"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-t-[28px] sm:rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 overflow-hidden"
      >
        <div className="sm:hidden w-10 h-1 rounded-full bg-slate-300/80 dark:bg-white/20 mx-auto mt-3 shrink-0" />

        <div className="px-5 sm:px-6 py-4 border-b border-slate-200/60 dark:border-white/10 flex items-center justify-between shrink-0">
          <h2 id="q-editor-title" className="display-font text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white">
            {initial?.id ? 'Chỉnh sửa câu hỏi' : 'Thêm câu hỏi mới'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng trình sửa câu hỏi"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto space-y-4 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="qe-sub-input" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                Môn học (nhập thủ công)
              </label>
              <input
                id="qe-sub-input"
                type="text"
                list="qe-subject-suggestions"
                required
                value={subjectName}
                onChange={(e) => setSubjectName(e.target.value)}
                placeholder="VD: Toán học, Ngữ văn..."
                className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
              />
              <datalist id="qe-subject-suggestions">
                {subjects.map((s) => (
                  <option key={s.id} value={s.name} />
                ))}
              </datalist>
            </div>

            <div>
              <label htmlFor="qe-topic-input" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                Chủ đề / Chương (tùy chọn)
              </label>
              <input
                id="qe-topic-input"
                type="text"
                list="qe-topic-suggestions"
                value={topicTitle}
                onChange={(e) => setTopicTitle(e.target.value)}
                placeholder="VD: Chương 1: Hàm số"
                className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
              />
              <datalist id="qe-topic-suggestions">
                {availableTopics.map((t) => (
                  <option key={t.id} value={t.title} />
                ))}
              </datalist>
            </div>

            <div>
              <label htmlFor="qe-type" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                Dạng câu hỏi
              </label>
              <select
                id="qe-type"
                value={type}
                onChange={(e) => setType(e.target.value as QuestionType)}
                className="w-full h-11 px-3 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
              >
                <option value="multiple_choice">Trắc nghiệm ABCD</option>
                <option value="true_false">Đúng – Sai (a, b, c, d)</option>
                <option value="short_answer">Trả lời ngắn</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="qe-prompt" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
              Nội dung câu hỏi
            </label>
            <textarea
              id="qe-prompt"
              rows={3}
              required
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Nhập đề bài câu hỏi..."
              className="w-full p-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
            />
          </div>

          {type === 'multiple_choice' && (
            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Các phương án & Đáp án đúng
              </p>
              {options.map((opt, idx) => (
                <div key={opt.key} className="flex items-center gap-2.5">
                  <input
                    type="radio"
                    name="qe-correct"
                    checked={correctOption === opt.key}
                    onChange={() => setCorrectOption(opt.key)}
                    aria-label={`Chọn ${opt.key} là đáp án đúng`}
                    className="w-4 h-4 accent-blue-600 dark:accent-cyan-400 shrink-0"
                  />
                  <span className="w-6 text-xs font-bold text-slate-700 dark:text-slate-200">{opt.key}.</span>
                  <input
                    type="text"
                    value={opt.text}
                    onChange={(e) => {
                      const copy = [...options];
                      copy[idx] = { ...copy[idx], text: e.target.value };
                      setOptions(copy);
                    }}
                    placeholder={`Nội dung phương án ${opt.key}`}
                    className="flex-1 h-10 px-3 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-slate-900 dark:text-white"
                  />
                </div>
              ))}
            </div>
          )}

          {type === 'true_false' && (
            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Các nhận định Đúng / Sai
              </p>
              {statements.map((st, idx) => (
                <div key={st.key} className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <div className="flex items-center gap-2 flex-1">
                    <span className="w-6 text-xs font-bold text-slate-700 dark:text-slate-200">{st.key})</span>
                    <input
                      type="text"
                      value={st.text}
                      onChange={(e) => {
                        const copy = [...statements];
                        copy[idx] = { ...copy[idx], text: e.target.value };
                        setStatements(copy);
                      }}
                      placeholder={`Nhận định ${st.key}`}
                      className="flex-1 h-10 px-3 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-slate-900 dark:text-white"
                    />
                  </div>
                  <select
                    value={st.isTrue === true ? 'true' : st.isTrue === false ? 'false' : 'null'}
                    onChange={(e) => {
                      const copy = [...statements];
                      copy[idx] = {
                        ...copy[idx],
                        isTrue:
                          e.target.value === 'true'
                            ? true
                            : e.target.value === 'false'
                            ? false
                            : null,
                      };
                      setStatements(copy);
                    }}
                    className="h-10 px-3 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-xs font-semibold text-slate-900 dark:text-white"
                  >
                    <option value="true">Đúng</option>
                    <option value="false">Sai</option>
                    <option value="null">Chưa rõ</option>
                  </select>
                </div>
              ))}
            </div>
          )}

          {type === 'short_answer' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="qe-sa" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                  Đáp án chấp nhận (cách nhau bằng dấu phẩy)
                </label>
                <input
                  id="qe-sa"
                  type="text"
                  value={acceptedRaw}
                  onChange={(e) => setAcceptedRaw(e.target.value)}
                  placeholder="Ví dụ: 12.5, 12,5"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label htmlFor="qe-tol" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                  Sai số số học
                </label>
                <input
                  id="qe-tol"
                  type="number"
                  step="0.001"
                  value={numericTolerance}
                  onChange={(e) => setNumericTolerance(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-slate-900 dark:text-white"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="qe-page" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                Trang / Slide nguồn
              </label>
              <input
                id="qe-page"
                type="text"
                value={sourcePage}
                onChange={(e) => setSourcePage(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="qe-ev" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                Ghi chú đối chiếu đáp án
              </label>
              <input
                id="qe-ev"
                type="text"
                value={markingEvidence}
                onChange={(e) => setMarkingEvidence(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={needsReview}
              onChange={(e) => setNeedsReview(e.target.checked)}
              className="w-4 h-4 rounded accent-amber-600"
            />
            <span>Đánh dấu "Cần kiểm tra lại" (tạm ẩn khỏi học sinh đến khi bỏ tích)</span>
          </label>

          {error && <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">{error}</p>}
        </div>

        <div className="px-5 sm:px-6 py-4 pb-safe border-t border-slate-200/60 dark:border-white/10 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-2xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/5 dark:hover:bg-white/10 transition-colors"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] px-5 py-2 rounded-2xl liquid-btn-primary text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60"
          >
            <Save className="w-4 h-4" aria-hidden="true" />
            <span>{saving ? 'Đang lưu...' : 'Lưu câu hỏi'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
