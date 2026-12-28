import { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookMarked,
  CheckCircle2,
  Lightbulb,
  Sparkles,
  X,
} from 'lucide-react';
import type { Question, QuestionExplanation } from '../types/index';
import { requestWrongAnswerExplanation } from '../services/apiClient';

interface WrongAnswerModalProps {
  question: Question;
  studentAnswerText: string;
  correctAnswerText: string;
  onContinue: () => void;
}

export function WrongAnswerModal({
  question,
  studentAnswerText,
  correctAnswerText,
  onContinue,
}: WrongAnswerModalProps) {
  const [aiExplanation, setAiExplanation] = useState<
    (QuestionExplanation & { encouragement?: string }) | null
  >(null);
  const [loadingAi, setLoadingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const activeExplanation = aiExplanation || question.explanation;
  const encouragement =
    aiExplanation?.encouragement ||
    'Không sao cả, nhầm lúc ôn tập chính là lúc bạn nhớ lâu nhất khi vào phòng thi!';

  const handleAskDeepAi = async () => {
    setLoadingAi(true);
    setAiError(null);
    try {
      const res = await requestWrongAnswerExplanation(question.id, studentAnswerText, true);
      setAiExplanation(res);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Không thể kết nối trợ giảng AI lúc này.');
    } finally {
      setLoadingAi(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="wrong-modal-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-6 bg-slate-950/65 backdrop-blur-md"
    >
      <div className="w-full sm:max-w-2xl max-h-[92vh] flex flex-col rounded-t-[28px] sm:rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 overflow-hidden">
        <div className="sm:hidden w-10 h-1 rounded-full bg-slate-300/80 dark:bg-white/20 mx-auto mt-3 shrink-0" />

        {/* Header */}
        <div className="px-5 py-4 sm:px-6 border-b border-slate-200/60 dark:border-white/10 flex items-start justify-between gap-4 bg-amber-500/[0.08] dark:bg-amber-400/[0.08]">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Chưa chính xác · Xem lại nhanh</span>
            </div>
            <h2
              id="wrong-modal-title"
              className="display-font text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-snug"
            >
              {encouragement}
            </h2>
          </div>
          <button
            type="button"
            onClick={onContinue}
            aria-label="Đóng bảng giải thích và tiếp tục"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10 shrink-0 transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 text-sm leading-relaxed">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-2xl border border-rose-500/25 bg-rose-500/[0.06] dark:bg-rose-500/[0.09] space-y-1">
              <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                Bạn vừa chọn / nhập
              </p>
              <p className="font-medium text-slate-900 dark:text-slate-100 break-words">
                {studentAnswerText || 'Chưa chọn'}
              </p>
            </div>

            <div className="p-3.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.06] dark:bg-emerald-500/[0.09] space-y-1">
              <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Đáp án đúng</span>
              </p>
              <p className="font-semibold text-slate-900 dark:text-slate-100 break-words">
                {correctAnswerText}
              </p>
            </div>
          </div>

          {activeExplanation ? (
            <div className="space-y-4">
              {activeExplanation.officialAnswerNote && (
                <div className="p-3.5 rounded-2xl bg-emerald-500/[0.07] border border-emerald-500/20 text-xs sm:text-sm text-emerald-900 dark:text-emerald-200">
                  <span className="font-bold">Theo đáp án tài liệu giáo viên: </span>
                  <span>{activeExplanation.officialAnswerNote}</span>
                </div>
              )}

              {activeExplanation.teacherConflictWarning && (
                <div className="p-3.5 rounded-2xl bg-amber-500/[0.09] border border-amber-500/25 text-xs sm:text-sm text-amber-900 dark:text-amber-200 space-y-1">
                  <p className="font-bold">Lưu ý đối chiếu kiến thức GDPT 2018:</p>
                  <p>{activeExplanation.teacherConflictWarning}</p>
                </div>
              )}

              {activeExplanation.whyWrong && (
                <div className="space-y-1">
                  <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400">
                    Vì sao lựa chọn vừa rồi chưa đúng?
                  </h3>
                  <p className="text-slate-800 dark:text-slate-200">
                    {activeExplanation.whyWrong}
                  </p>
                </div>
              )}

              <div className="space-y-1">
                <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  Cách nhận diện & chọn đúng
                </h3>
                <p className="text-slate-800 dark:text-slate-200">
                  {activeExplanation.recognitionCue}
                </p>
              </div>

              {activeExplanation.keywords && activeExplanation.keywords.length > 0 && (
                <div className="space-y-1">
                  <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400">
                    Từ khóa quan trọng
                  </h3>
                  <p className="text-blue-700 dark:text-cyan-300 font-medium">
                    {activeExplanation.keywords.join(' · ')}
                  </p>
                </div>
              )}

              {activeExplanation.memoryTip && (
                <div className="p-3.5 rounded-2xl bg-blue-500/[0.07] dark:bg-cyan-500/[0.08] border border-blue-500/20 dark:border-cyan-400/20 flex items-start gap-2.5">
                  <Lightbulb className="w-4 h-4 text-blue-600 dark:text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-xs font-bold text-blue-800 dark:text-cyan-300">
                      Mẹo ghi nhớ nhanh
                    </p>
                    <p className="text-slate-800 dark:text-slate-200 mt-0.5">
                      {activeExplanation.memoryTip}
                    </p>
                  </div>
                </div>
              )}

              {activeExplanation.commonMistake && (
                <div className="space-y-1">
                  <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400">
                    Lỗi tư duy hay gặp
                  </h3>
                  <p className="text-slate-700 dark:text-slate-300">
                    {activeExplanation.commonMistake}
                  </p>
                </div>
              )}

              <div className="pt-3 border-t border-slate-200/60 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-1.5">
                  <BookMarked className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{activeExplanation.curriculumReference}</span>
                </span>
                {question.sourceDocName &&
                  !activeExplanation.curriculumReference?.includes(question.sourceDocName) && (
                    <span>
                      Nguồn: {question.sourceDocName} · {question.sourcePage || 'Đề cương'}
                    </span>
                  )}
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-2xl bg-slate-900/[0.04] dark:bg-white/[0.04] border border-slate-200/60 dark:border-white/10 text-slate-600 dark:text-slate-300">
              Câu hỏi này chưa có giải thích sẵn. Bạn có thể bấm nút bên dưới để AI phân tích chi tiết theo Chương trình GDPT 2018.
            </div>
          )}

          {aiError && (
            <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">
              {aiError}
            </p>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-4 pb-safe sm:px-6 border-t border-slate-200/60 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
          {!aiExplanation && !question.explanation?.whyWrong && (
            <button
              type="button"
              onClick={handleAskDeepAi}
              disabled={loadingAi}
              className="min-h-[44px] px-3.5 py-2 rounded-2xl border border-blue-500/30 dark:border-cyan-400/30 text-blue-700 dark:text-cyan-300 hover:bg-blue-500/10 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-60 whitespace-nowrap transition-colors"
            >
              <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{loadingAi ? 'Đang phân tích...' : 'Giải thích sâu với AI'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onContinue}
            className="min-h-[44px] px-5 py-2.5 rounded-2xl liquid-btn-primary text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap ml-auto"
          >
            <span>Đã hiểu, câu tiếp theo</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
