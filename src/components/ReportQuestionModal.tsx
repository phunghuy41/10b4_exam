import { useState } from 'react';
import { Flag, Send, X } from 'lucide-react';
import type { Question, QuestionReport } from '../types/index';
import { submitQuestionReport } from '../services/apiClient';

interface ReportQuestionModalProps {
  question: Question;
  defaultReporterName: string;
  profileKey?: string;
  deviceId?: string;
  onClose: () => void;
  onSubmitted: () => void;
}

export function ReportQuestionModal({
  question,
  defaultReporterName,
  profileKey,
  deviceId,
  onClose,
  onSubmitted,
}: ReportQuestionModalProps) {
  const [reasonCategory, setReasonCategory] =
    useState<QuestionReport['reasonCategory']>('wrong_answer');
  const [description, setDescription] = useState('');
  const [reporterName, setReporterName] = useState(defaultReporterName || 'Bạn lớp 10B4');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim()) {
      setError('Vui lòng mô tả ngắn gọn lỗi bạn phát hiện để quản trị viên dễ kiểm tra.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await submitQuestionReport({
        questionId: question.id,
        documentId: question.documentId,
        profileKey,
        deviceId,
        reporterName: reporterName.trim() || 'Bạn lớp 10B4',
        reasonCategory,
        description: description.trim(),
      });
      onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gửi báo cáo.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-modal-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-slate-950/65 backdrop-blur-md"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full sm:max-w-lg rounded-t-[28px] sm:rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 overflow-hidden"
      >
        <div className="sm:hidden w-10 h-1 rounded-full bg-slate-300/80 dark:bg-white/20 mx-auto mt-3" />

        <div className="px-5 py-4 border-b border-slate-200/60 dark:border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Flag className="w-4 h-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
            <h2
              id="report-modal-title"
              className="display-font text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white"
            >
              Báo lỗi câu hỏi cho Quản trị viên
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ báo lỗi"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="p-3.5 rounded-2xl bg-slate-900/[0.04] dark:bg-white/[0.04] border border-slate-200/60 dark:border-white/10 text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
            {question.prompt}
          </div>

          <div>
            <label htmlFor="report-reason" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Loại vấn đề gặp phải
            </label>
            <select
              id="report-reason"
              value={reasonCategory}
              onChange={(e) =>
                setReasonCategory(e.target.value as QuestionReport['reasonCategory'])
              }
              className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
            >
              <option value="wrong_answer">Sai đáp án so với đề cương</option>
              <option value="typo_content">Lỗi chính tả hoặc thiếu nội dung</option>
              <option value="missing_options">Thiếu phương án lựa chọn (A, B, C, D)</option>
              <option value="missing_image_formula">Thiếu hình ảnh / bảng biểu / lỗi công thức</option>
              <option value="other">Khác</option>
            </select>
          </div>

          <div>
            <label htmlFor="report-desc" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Chi tiết góp ý
            </label>
            <textarea
              id="report-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ví dụ: Đề cương bản gốc đánh dấu đáp án C..."
              className="w-full p-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
            />
          </div>

          <div>
            <label htmlFor="report-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Tên người gửi (tùy chọn)
            </label>
            <input
              id="report-name"
              type="text"
              value={reporterName}
              onChange={(e) => setReporterName(e.target.value)}
              className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
            />
          </div>

          {error && <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">{error}</p>}
        </div>

        <div className="px-5 py-4 pb-safe border-t border-slate-200/60 dark:border-white/10 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-2xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/5 dark:hover:bg-white/10 transition-colors"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="min-h-[44px] px-5 py-2 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60 transition-colors"
          >
            <Send className="w-4 h-4" aria-hidden="true" />
            <span>{submitting ? 'Đang gửi...' : 'Gửi báo cáo'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
