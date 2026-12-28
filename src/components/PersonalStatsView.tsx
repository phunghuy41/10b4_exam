import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Clock,
  Layers,
  Play,
  Trash2,
} from 'lucide-react';
import type {
  Question,
  StudentProgressState,
  Subject,
  Topic,
} from '../types/index';
import {
  computePersonalStudyStats,
  type StatsTimeRange,
} from '../utils/statsLogic';

interface PersonalStatsViewProps {
  subjects: Subject[];
  topics: Topic[];
  questions: Question[];
  progress: StudentProgressState;
  onPracticeTopic: (subject: Subject, topicId: string) => void;
  onClearPracticeHistory: () => void;
  onNavigateSubjects: () => void;
}

const TIME_RANGE_OPTIONS: Array<{ id: StatsTimeRange; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'today', label: 'Hôm nay' },
  { id: '7d', label: '7 ngày qua' },
  { id: '30d', label: '30 ngày qua' },
];

export function PersonalStatsView({
  subjects,
  topics,
  questions,
  progress,
  onPracticeTopic,
  onClearPracticeHistory,
  onNavigateSubjects,
}: PersonalStatsViewProps) {
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [timeRange, setTimeRange] = useState<StatsTimeRange>('all');
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const stats = useMemo(
    () =>
      computePersonalStudyStats({
        progress,
        subjects,
        topics,
        questions,
        subjectIdFilter: subjectFilter,
        timeRange,
      }),
    [progress, subjects, topics, questions, subjectFilter, timeRange]
  );

  const hasAnyGlobalActivity =
    Object.keys(progress.statsByQuestion).length > 0 ||
    progress.recentSessions.length > 0 ||
    (progress.attemptLog?.length || 0) > 0;

  return (
    <div className="space-y-6 sm:space-y-7">
      {/* Header + Filters */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-blue-600 dark:text-cyan-400">
            Dữ liệu thực tế · {progress.studentName}
          </p>
          <h1 className="display-font text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Thống kê học tập cá nhân
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Tổng hợp tỉ lệ làm đúng, mức độ hoàn thành đề cương và các chủ đề bạn cần ưu tiên ôn thêm.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label htmlFor="stats-subject-filter" className="sr-only">
            Lọc thống kê theo môn học
          </label>
          <select
            id="stats-subject-filter"
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="h-11 px-3.5 rounded-2xl border border-slate-200/80 dark:border-white/15 bg-white/85 dark:bg-slate-900/90 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="all">Tất cả môn học</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <div className="inline-flex p-1 rounded-2xl bg-slate-200/75 dark:bg-white/[0.06] border border-white/60 dark:border-white/10 overflow-x-auto">
            {TIME_RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTimeRange(opt.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                  timeRange === opt.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Empty State */}
      {stats.totalAttempted === 0 && stats.filteredSessions.length === 0 ? (
        <div className="p-10 sm:p-14 rounded-[30px] liquid-glass border border-white/85 dark:border-white/10 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-blue-50 dark:bg-cyan-950/60 flex items-center justify-center mx-auto">
            <BarChart3 className="w-7 h-7 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
          </div>
          <h2 className="display-font text-xl font-bold text-slate-900 dark:text-white">
            {hasAnyGlobalActivity
              ? 'Chưa có lượt làm bài nào trong khoảng lọc này'
              : 'Chưa có dữ liệu thống kê học tập'}
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
            Hãy bắt đầu làm một bộ đề hoặc luyện tập vài câu hỏi trong đề cương — hệ thống sẽ ghi nhận điểm chính xác, chủ đề mạnh/yếu và lịch sử hoàn thành thực tế của bạn.
          </p>
          <button
            type="button"
            onClick={onNavigateSubjects}
            className="min-h-[44px] px-5 py-2.5 rounded-2xl liquid-btn-primary text-white text-sm font-semibold inline-flex items-center gap-2"
          >
            <Play className="w-4 h-4" aria-hidden="true" />
            <span>Chọn môn học để luyện tập</span>
          </button>
        </div>
      ) : (
        <>
          {/* 5-Metric Real KPI Strip */}
          <section
            aria-label="Tổng quan kết quả học tập"
            className="p-5 sm:p-7 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10"
          >
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-5">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Tổng lượt làm</p>
                <p className="font-mono text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                  {stats.totalAttempted}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Trả lời đúng</p>
                <p className="font-mono text-2xl sm:text-3xl font-bold text-teal-600 dark:text-emerald-400 tabular-nums mt-1">
                  {stats.totalCorrect}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Trả lời sai</p>
                <p className="font-mono text-2xl sm:text-3xl font-bold text-rose-600 dark:text-rose-400 tabular-nums mt-1">
                  {stats.totalWrong}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Tỉ lệ chính xác</p>
                <p className="font-mono text-2xl sm:text-3xl font-bold text-blue-600 dark:text-cyan-400 tabular-nums mt-1">
                  {stats.accuracyRate}%
                </p>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <p className="text-xs text-slate-500 dark:text-slate-400">Đề đã hoàn thành</p>
                <p className="font-mono text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                  {stats.completedSetsCount}
                  <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-1.5">
                    ({stats.completedDocumentsCount} đề cương)
                  </span>
                </p>
              </div>
            </div>
          </section>

          {/* Accuracy by Subject */}
          {stats.bySubject.length > 0 && (
            <section className="p-5 sm:p-7 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="display-font text-lg sm:text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <BookOpen className="w-5 h-5 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
                  <span>Kết quả theo môn học</span>
                </h2>
              </div>

              <div className="divide-y divide-slate-200/70 dark:divide-white/10">
                {stats.bySubject.map((row) => (
                  <div key={row.subjectId} className="py-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs font-semibold text-blue-600 dark:text-cyan-400 mr-2">
                          {row.subjectCode}
                        </span>
                        <span className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                          {row.subjectName}
                        </span>
                      </div>
                      <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                        <span className="text-teal-600 dark:text-emerald-400 font-semibold">
                          {row.correct} đúng
                        </span>
                        <span className="text-rose-600 dark:text-rose-400 font-semibold">
                          {row.wrong} sai
                        </span>
                        <span className="font-bold text-slate-900 dark:text-white">
                          {row.accuracyRate}%
                        </span>
                      </div>
                    </div>
                    <div className="h-2 rounded-full bg-slate-200/75 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-blue-600 to-teal-500 dark:from-blue-400 dark:to-cyan-300 transition-all duration-500"
                        style={{ width: `${row.accuracyRate}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Strong Topics vs Weak Topics */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section className="p-5 sm:p-6 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 space-y-3.5">
              <h2 className="display-font text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Award className="w-5 h-5 text-teal-600 dark:text-emerald-400" aria-hidden="true" />
                <span>Chủ đề làm tốt ({stats.strongTopics.length})</span>
              </h2>
              {stats.strongTopics.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                  Các chủ đề đạt tỉ lệ đúng từ 75% trở lên sẽ xuất hiện tại đây.
                </p>
              ) : (
                <div className="divide-y divide-slate-200/70 dark:divide-white/10">
                  {stats.strongTopics.map((topic) => (
                    <div key={topic.topicId} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {topic.subjectName}
                        </p>
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {topic.topicTitle}
                        </p>
                      </div>
                      <span className="font-mono text-xs font-bold text-teal-700 dark:text-emerald-400 tabular-nums shrink-0 inline-flex items-center gap-1">
                        <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                        {topic.accuracyRate}% ({topic.correct}/{topic.attempted})
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="p-5 sm:p-6 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 space-y-3.5">
              <h2 className="display-font text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <span>Chủ đề cần luyện thêm ({stats.weakTopics.length})</span>
              </h2>
              {stats.weakTopics.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                  Chưa phát hiện chủ đề nào có tỉ lệ đúng dưới 75% trong bộ lọc hiện tại.
                </p>
              ) : (
                <div className="divide-y divide-slate-200/70 dark:divide-white/10">
                  {stats.weakTopics.map((topic) => {
                    const topicObj = topics.find((t) => t.id === topic.topicId);
                    const subObj = topicObj ? subjects.find((s) => s.id === topicObj.subjectId) : undefined;
                    return (
                      <div key={topic.topicId} className="py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {topic.subjectName} · {topic.wrong} lần sai / {topic.attempted} lượt
                          </p>
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {topic.topicTitle}
                          </p>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="font-mono text-xs font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                            {topic.accuracyRate}%
                          </span>
                          {subObj && (
                            <button
                              type="button"
                              onClick={() => onPracticeTopic(subObj, topic.topicId)}
                              className="min-h-[36px] px-3 py-1 rounded-xl liquid-btn-primary text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <Play className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Luyện ngay</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Recent Sessions History + Clear History */}
          <section className="p-5 sm:p-7 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="display-font text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Layers className="w-5 h-5 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
                <span>Lịch sử các phiên luyện tập ({stats.filteredSessions.length})</span>
              </h2>

              {hasAnyGlobalActivity && (
                <button
                  type="button"
                  onClick={() => setConfirmClearOpen(true)}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/15 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Xóa lịch sử luyện tập</span>
                </button>
              )}
            </div>

            {stats.filteredSessions.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Chưa có phiên hoàn thành nào trong bộ lọc này.
              </p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-white/10">
                {stats.filteredSessions.slice(0, 15).map((ses) => {
                  const pct =
                    ses.totalQuestions > 0
                      ? Math.round((ses.correctCount / ses.totalQuestions) * 100)
                      : 0;
                  return (
                    <div key={ses.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {ses.subjectName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 mt-0.5">
                          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{new Date(ses.completedAt).toLocaleString('vi-VN')}</span>
                          {ses.durationSec ? `· ${Math.max(1, Math.round(ses.durationSec / 60))} phút` : ''}
                        </p>
                      </div>
                      <div className="font-mono text-xs sm:text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                        <span className="text-teal-600 dark:text-emerald-400">{ses.correctCount}</span>/
                        {ses.totalQuestions} câu ({pct}%)
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      {confirmClearOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="stats-clear-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-md"
        >
          <div className="w-full max-w-md p-6 rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 space-y-4">
            <h2 id="stats-clear-dialog-title" className="display-font text-lg font-bold text-slate-900 dark:text-white">
              Xóa toàn bộ lịch sử luyện tập?
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Thao tác này sẽ đưa toàn bộ số câu đã làm, tỉ lệ chính xác, phiên luyện tập và danh sách câu sai cá nhân về 0. Các câu hỏi đã đánh dấu vẫn được giữ nguyên.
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
