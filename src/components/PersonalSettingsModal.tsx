import { useState } from 'react';
import { Check, Moon, Sun, Volume2, VolumeX, X } from 'lucide-react';

interface PersonalSettingsModalProps {
  studentName: string;
  theme: 'light' | 'dark';
  soundEnabled: boolean;
  onSaveName: (name: string) => void;
  onToggleTheme: () => void;
  onToggleSound: () => void;
  onClose: () => void;
}

export function PersonalSettingsModal({
  studentName,
  theme,
  soundEnabled,
  onSaveName,
  onToggleTheme,
  onToggleSound,
  onClose,
}: PersonalSettingsModalProps) {
  const [draftName, setDraftName] = useState(studentName);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveName(draftName.trim() || 'Bạn lớp 10B4');
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="personal-settings-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-6 bg-slate-950/60 backdrop-blur-md"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full sm:max-w-md rounded-t-[28px] sm:rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 overflow-hidden"
      >
        <div className="sm:hidden w-10 h-1 rounded-full bg-slate-300/80 dark:bg-white/20 mx-auto mt-3" />

        <div className="px-6 py-4 flex items-center justify-between border-b border-slate-200/60 dark:border-white/10">
          <h2
            id="personal-settings-title"
            className="display-font text-lg font-bold tracking-tight text-slate-900 dark:text-white"
          >
            Cài đặt cá nhân
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cài đặt cá nhân"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="space-y-2">
            <label
              htmlFor="settings-name-input"
              className="block text-xs font-semibold text-slate-600 dark:text-slate-300"
            >
              Tên hiển thị của bạn
            </label>
            <input
              id="settings-name-input"
              type="text"
              maxLength={50}
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              placeholder="Nhập tên của bạn..."
              className="w-full h-12 px-4 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-950/80 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-400"
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Khi đổi tên, tên hiển thị gắn với mã trình duyệt hiện tại sẽ được cập nhật để Quản trị viên lớp 10B4 tiện theo dõi.
            </p>
          </div>

          <div className="space-y-2.5 pt-1">
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Trải nghiệm & Giao diện
            </p>

            <button
              type="button"
              onClick={onToggleTheme}
              className="w-full min-h-[50px] px-4 py-2.5 rounded-2xl border border-slate-200/75 dark:border-white/10 bg-white/60 dark:bg-white/[0.04] flex items-center justify-between text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-white/90 dark:hover:bg-white/10 transition-colors"
            >
              <span className="flex items-center gap-2.5">
                {theme === 'dark' ? (
                  <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" />
                ) : (
                  <Moon className="w-4 h-4 text-blue-600" aria-hidden="true" />
                )}
                <span>Giao diện hiển thị</span>
              </span>
              <span className="text-xs font-semibold text-blue-700 dark:text-cyan-300">
                {theme === 'dark' ? 'Đang bật: Tối' : 'Đang bật: Sáng'}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleSound}
              className="w-full min-h-[50px] px-4 py-2.5 rounded-2xl border border-slate-200/75 dark:border-white/10 bg-white/60 dark:bg-white/[0.04] flex items-center justify-between text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-white/90 dark:hover:bg-white/10 transition-colors"
            >
              <span className="flex items-center gap-2.5">
                {soundEnabled ? (
                  <Volume2 className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                ) : (
                  <VolumeX className="w-4 h-4 text-slate-400" aria-hidden="true" />
                )}
                <span>Âm thanh khi làm bài</span>
              </span>
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                {soundEnabled ? 'Đang bật' : 'Đang tắt'}
              </span>
            </button>
          </div>
        </div>

        <div className="px-6 py-4 pb-safe border-t border-slate-200/60 dark:border-white/10 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-2xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/5 dark:hover:bg-white/10 transition-colors"
          >
            Đóng
          </button>
          <button
            type="submit"
            className="min-h-[44px] px-5 py-2 rounded-2xl liquid-btn-primary text-sm font-semibold inline-flex items-center gap-2"
          >
            <Check className="w-4 h-4" aria-hidden="true" />
            <span>Lưu thay đổi</span>
          </button>
        </div>
      </form>
    </div>
  );
}
