import { motion } from 'motion/react';
import { BarChart3, BookOpen, BookmarkX, Compass, Headphones, Moon, ShieldCheck, Sun } from 'lucide-react';

export type AppRoute = 'home' | 'subjects' | 'notebook' | 'stats' | 'music' | 'admin';

interface NavbarProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  hideMobileBottomBar?: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export function Navbar({
  activeRoute,
  onNavigate,
  hideMobileBottomBar = false,
  theme,
  onToggleTheme,
}: NavbarProps) {
  const navItems: Array<{ id: AppRoute; label: string; mobileLabel: string; icon: typeof Compass; mobileDock?: boolean }> = [
    { id: 'home', label: 'Trang chủ', mobileLabel: 'Trang chủ', icon: Compass, mobileDock: true },
    { id: 'subjects', label: 'Môn học', mobileLabel: 'Môn học', icon: BookOpen, mobileDock: true },
    { id: 'notebook', label: 'Sổ câu sai', mobileLabel: 'Câu sai', icon: BookmarkX, mobileDock: true },
    { id: 'stats', label: 'Thống kê', mobileLabel: 'Thống kê', icon: BarChart3, mobileDock: false },
    { id: 'music', label: 'Nhạc chill', mobileLabel: 'Nhạc', icon: Headphones, mobileDock: true },
  ];

  return (
    <>
      {/* Top Bar — Strict 3-zone editorial header */}
      <header className="sticky top-0 z-30 h-12 md:h-16 border-b border-slate-200/60 dark:border-white/[0.07] glass-surface">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-6">
          {/* Zone 1: Custom geometric prism emblem */}
          <button
            type="button"
            onClick={() => onNavigate('home')}
            aria-label="Trang chủ"
            className="inline-flex items-center whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-xl p-1 group"
          >
            <span className="w-8 h-8 md:w-9 md:h-9 rounded-xl liquid-btn-primary flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105">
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
          </button>

          {/* Zone 2: 4 clean single-line navigation links (Desktop) */}
          <nav
            aria-label="Điều hướng chính"
            className="hidden md:flex items-center gap-8 text-sm font-medium text-slate-600 dark:text-slate-300"
          >
            {navItems.map((item) => {
              const isActive = activeRoute === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`relative py-2 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-lg ${
                    isActive
                      ? 'text-blue-600 dark:text-cyan-300 font-semibold'
                      : 'hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <motion.span
                      layoutId="desktop-nav-indicator"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute left-0 right-0 -bottom-0.5 h-[2.5px] rounded-full bg-gradient-to-r from-blue-600 to-teal-500 dark:from-blue-400 dark:to-cyan-300"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary CTA on desktop; compact Theme toggle on mobile */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
              className="md:hidden min-h-[34px] px-2.5 py-1 rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/60 dark:bg-slate-900/60 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                  <span>Sáng</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-slate-700" aria-hidden="true" />
                  <span>Tối</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className={`hidden md:inline-flex min-h-[40px] px-4 py-2 text-sm font-semibold rounded-xl transition-all whitespace-nowrap shrink-0 items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                activeRoute === 'admin'
                  ? 'liquid-btn-primary text-white'
                  : 'bg-slate-900/95 text-white hover:bg-slate-800 dark:bg-white/95 dark:text-slate-950 dark:hover:bg-white shadow-sm'
              }`}
            >
              <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Quản trị</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Floating Liquid Glass Thumb Dock (48px top + 56px dock + 10px offset = 13.5% of 844px) */}
      {!hideMobileBottomBar && (
        <nav
          aria-label="Thanh điều hướng di động"
          className="md:hidden fixed bottom-2.5 inset-x-3 z-30 h-14 pb-safe rounded-2xl border border-white/85 dark:border-white/12 liquid-dock"
        >
          <div className="grid grid-cols-5 h-full items-center px-1">
            {navItems
              .filter((item) => item.mobileDock)
              .map((item) => {
                const Icon = item.icon;
                const isActive = activeRoute === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    className={`relative flex flex-col items-center justify-center min-h-[44px] rounded-xl text-[10px] font-medium whitespace-nowrap transition-colors ${
                      isActive
                        ? 'text-blue-600 dark:text-cyan-300 font-semibold'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="mobile-dock-glow"
                        transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                        className="absolute inset-x-1.5 inset-y-1 rounded-xl bg-blue-600/10 dark:bg-cyan-400/15 -z-10"
                      />
                    )}
                    <Icon className="w-[19px] h-[19px] mb-0.5" aria-hidden="true" />
                    <span>{item.mobileLabel}</span>
                  </button>
                );
              })}
            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className={`relative flex flex-col items-center justify-center min-h-[44px] rounded-xl text-[10px] font-medium whitespace-nowrap transition-colors ${
                activeRoute === 'admin'
                  ? 'text-blue-600 dark:text-cyan-300 font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {activeRoute === 'admin' && (
                <motion.span
                  layoutId="mobile-dock-glow"
                  transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                  className="absolute inset-x-1.5 inset-y-1 rounded-xl bg-blue-600/10 dark:bg-cyan-400/15 -z-10"
                />
              )}
              <ShieldCheck className="w-[19px] h-[19px] mb-0.5" aria-hidden="true" />
              <span>Quản trị</span>
            </button>
          </div>
        </nav>
      )}
    </>
  );
}
