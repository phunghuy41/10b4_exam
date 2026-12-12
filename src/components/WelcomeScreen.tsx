import { useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, Moon, Sun } from 'lucide-react';

interface WelcomeScreenProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onComplete: (studentName: string) => void;
}

export function WelcomeScreen({
  theme,
  onToggleTheme,
  onComplete,
}: WelcomeScreenProps) {
  const [nameInput, setNameInput] = useState('');
  const [imgFailed, setImgFailed] = useState(false);
  const trimmed = nameInput.trim();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onComplete(trimmed || 'Bạn lớp 10B4');
  };

  return (
    <div className="min-h-[100dvh] study-backdrop relative overflow-hidden flex flex-col justify-between px-4 sm:px-8 py-5 sm:py-8">
      {/* Ambient Light Orbs */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-28 -right-24 w-80 h-80 rounded-full bg-blue-500/15 dark:bg-cyan-500/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -left-20 w-72 h-72 rounded-full bg-teal-500/15 dark:bg-indigo-500/15 blur-3xl"
      />

      {/* Minimal Header */}
      <header className="relative z-10 max-w-6xl w-full mx-auto flex items-center justify-between">
        <div className="inline-flex items-center">
          <span className="w-8 h-8 rounded-xl liquid-btn-primary flex items-center justify-center">
            <svg viewBox="0 0 24 24" className="w-4 h-4 text-white" fill="none" aria-hidden="true">
              <path
                d="M4 16.5C7 13.5 9.5 13.5 12 16.5C14.5 19.5 17 19.5 20 16.5"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
              />
              <path
                d="M6.5 9.5L12 4.5L17.5 9.5"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
          className="min-h-[40px] px-3.5 py-2 rounded-xl liquid-glass border border-white/80 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-2 transition-colors hover:bg-white dark:hover:bg-slate-900"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" />
              <span>Sáng</span>
            </>
          ) : (
            <>
              <Moon className="w-4 h-4 text-slate-700" aria-hidden="true" />
              <span>Tối</span>
            </>
          )}
        </button>
      </header>

      {/* Main Signature Onboarding Canvas */}
      <main className="relative z-10 max-w-6xl w-full mx-auto my-auto py-6 sm:py-10">
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.48, ease: [0.16, 1, 0.3, 1] }}
          className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-14 items-center"
        >
          {/* Editorial Artwork (Mobile compact strip + Desktop tall frame) */}
          <div className="lg:col-span-5 lg:order-2">
            <div className="relative rounded-[28px] sm:rounded-[34px] overflow-hidden border border-white/80 dark:border-white/10 shadow-2xl shadow-blue-950/10 dark:shadow-black/50 h-44 sm:h-64 lg:h-[430px]">
              {!imgFailed ? (
                <img
                  src="/src/assets/images/hero_hon_gai_study_1796996690412.jpg"
                  alt="Không gian học tập hướng vịnh Hạ Long của học sinh lớp 10B4"
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full bg-gradient-to-br from-blue-600/25 via-cyan-500/20 to-teal-500/20" />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/20 to-transparent" />
              <div className="absolute bottom-5 left-5 right-5 text-white space-y-1">
                <p className="text-[11px] sm:text-xs font-medium text-cyan-200 tracking-wide">
                  THPT Hòn Gai · Lớp 10B4
                </p>
                <p className="display-font text-base sm:text-xl font-bold leading-snug">
                  Ôn chắc đề cương, tự tin trước mọi kỳ kiểm tra
                </p>
              </div>
            </div>
          </div>

          {/* Left: Interactive Personalization */}
          <div className="lg:col-span-7 lg:order-1 space-y-6 sm:space-y-8">
            <div className="space-y-3 sm:space-y-4">
              <p className="text-xs sm:text-sm font-semibold text-blue-600 dark:text-cyan-400 tracking-wide">
                Không gian học tập trực tuyến · Lớp 10B4
              </p>
              <h1 className="display-font text-3xl sm:text-5xl lg:text-[54px] font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.1]">
                Chúng mình nên gọi bạn là gì?
              </h1>
              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 max-w-xl leading-relaxed">
                Website lưu tiến độ luyện tập, sổ câu hay nhầm và trải nghiệm theo đúng tên bạn — mở là học ngay, không cần đăng ký tài khoản.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 max-w-lg">
              <div className="space-y-2.5">
                <label htmlFor="welcome-name-input" className="sr-only">
                  Tên hoặc biệt danh của bạn
                </label>
                <div className="p-1.5 rounded-[22px] liquid-glass border border-white/90 dark:border-white/15 focus-within:ring-2 focus-within:ring-blue-600 dark:focus-within:ring-cyan-400 transition-shadow">
                  <input
                    id="welcome-name-input"
                    type="text"
                    maxLength={50}
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="Nhập tên hoặc biệt danh (VD: Minh Anh)..."
                    className="w-full h-12 sm:h-13 px-4 rounded-2xl bg-transparent text-base sm:text-lg font-semibold text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
                  />
                </div>

                {trimmed && (
                  <motion.p
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="text-xs sm:text-sm text-teal-700 dark:text-cyan-300 font-semibold pl-1"
                  >
                    Xin chào {trimmed} — sẵn sàng đồng hành cùng 10B4!
                  </motion.p>
                )}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
                <button
                  type="submit"
                  className="min-h-[52px] px-7 py-3 rounded-2xl liquid-btn-primary text-white text-sm sm:text-base font-semibold inline-flex items-center justify-center gap-2.5 transition-all active:scale-[0.98]"
                >
                  <span>{trimmed ? `Vào học thôi, ${trimmed}` : 'Vào không gian 10B4'}</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => onComplete('Bạn lớp 10B4')}
                  className="min-h-[48px] px-4 py-2.5 rounded-2xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-white/10 transition-colors"
                >
                  Bỏ qua bước này
                </button>
              </div>
            </form>
          </div>
        </motion.div>
      </main>

      <footer className="relative z-10 max-w-6xl w-full mx-auto pt-4 border-t border-slate-200/60 dark:border-white/[0.07] text-xs text-slate-500 dark:text-slate-400">
        Lưu trực tiếp trên thiết bị của bạn và có thể đổi lại bất cứ lúc nào trong phần Cài đặt cá nhân.
      </footer>
    </div>
  );
}
