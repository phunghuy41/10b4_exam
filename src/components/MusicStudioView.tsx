import { Headphones, Pause, Play, SkipBack, SkipForward, Volume2 } from 'lucide-react';
import type { MusicTrack } from '../types/index';

interface MusicStudioViewProps {
  tracks: MusicTrack[];
  currentTrack: MusicTrack | null;
  isPlaying: boolean;
  volume: number;
  loopMode: 'sequence' | 'single';
  onSelectTrack: (track: MusicTrack) => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onChangeVolume: (v: number) => void;
  onToggleLoopMode: () => void;
}

export function MusicStudioView({
  tracks,
  currentTrack,
  isPlaying,
  volume,
  loopMode,
  onSelectTrack,
  onTogglePlay,
  onNext,
  onPrev,
  onChangeVolume,
  onToggleLoopMode,
}: MusicStudioViewProps) {
  return (
    <div className="space-y-6 md:space-y-8">
      <div className="space-y-1">
        <p className="text-xs font-semibold text-blue-600 dark:text-cyan-400">
          Âm thanh nền học tập
        </p>
        <h1 className="display-font text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
          Không gian nhạc Chill
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Nhạc chỉ phát khi bạn chủ động bấm phát, giúp giữ nhịp tập trung nhẹ nhàng khi làm bài.
        </p>
      </div>

      {/* Main Active Player Deck */}
      <div className="p-6 sm:p-8 rounded-[30px] liquid-glass border border-white/85 dark:border-white/10 flex flex-col md:flex-row items-center gap-6 sm:gap-9">
        <div
          className={`relative w-36 h-36 sm:w-44 sm:h-44 rounded-[28px] overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0 shadow-xl transition-transform duration-500 ${
            isPlaying ? 'ring-4 ring-blue-500/25 dark:ring-cyan-400/25 scale-[1.02]' : ''
          }`}
        >
          {currentTrack?.coverUrl ? (
            <img
              src={currentTrack.coverUrl}
              alt={currentTrack.title}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <Headphones className="w-10 h-10 text-slate-400" aria-hidden="true" />
            </div>
          )}
        </div>

        <div className="flex-1 w-full space-y-5 text-center md:text-left">
          <div>
            <p className="text-xs font-semibold text-teal-700 dark:text-cyan-300">
              {isPlaying ? 'Đang phát' : 'Đang tạm dừng'} ·{' '}
              {loopMode === 'sequence' ? 'Phát nối tiếp' : 'Lặp lại 1 bài'}
            </p>
            <h2 className="display-font text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mt-1">
              {currentTrack?.title || 'Chọn một bản nhạc bên dưới'}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {currentTrack?.artist || 'Âm thanh nền học tập'}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center md:justify-start gap-3">
            <button
              type="button"
              onClick={onPrev}
              aria-label="Bài trước"
              className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/60 dark:bg-white/[0.04] flex items-center justify-center hover:bg-white dark:hover:bg-white/10 transition-colors"
            >
              <SkipBack className="w-5 h-5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onTogglePlay}
              className="min-h-[48px] px-6 py-2.5 rounded-2xl liquid-btn-primary text-white text-sm font-semibold inline-flex items-center gap-2 transition-all active:scale-[0.98]"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-5 h-5" aria-hidden="true" />
                  <span>Tạm dừng</span>
                </>
              ) : (
                <>
                  <Play className="w-5 h-5" aria-hidden="true" />
                  <span>Phát nhạc</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onNext}
              aria-label="Bài tiếp theo"
              className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/60 dark:bg-white/[0.04] flex items-center justify-center hover:bg-white dark:hover:bg-white/10 transition-colors"
            >
              <SkipForward className="w-5 h-5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onToggleLoopMode}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/60 dark:bg-white/[0.04] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/10 whitespace-nowrap transition-colors"
            >
              {loopMode === 'sequence' ? 'Phát nối tiếp' : 'Lặp 1 bài'}
            </button>
          </div>

          <div className="flex items-center justify-center md:justify-start gap-3 max-w-xs mx-auto md:mx-0">
            <Volume2 className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
            <label htmlFor="studio-volume" className="sr-only">
              Âm lượng nhạc nền
            </label>
            <input
              id="studio-volume"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={volume}
              onChange={(e) => onChangeVolume(Number(e.target.value))}
              className="w-full accent-blue-600 cursor-pointer"
            />
            <span className="font-mono text-xs text-slate-500 tabular-nums w-9 text-right">
              {Math.round(volume * 100)}%
            </span>
          </div>
        </div>
      </div>

      {/* Track List */}
      <section className="space-y-3">
        <h2 className="display-font text-lg font-bold text-slate-900 dark:text-white">
          Danh sách phát ({tracks.length})
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
          {tracks.map((track) => {
            const active = currentTrack?.id === track.id;
            return (
              <button
                key={track.id}
                type="button"
                onClick={() => onSelectTrack(track)}
                className={`p-3.5 rounded-2xl border text-left flex items-center gap-3.5 transition-all ${
                  active
                    ? 'border-blue-500 dark:border-cyan-400 bg-blue-50/80 dark:bg-cyan-950/35 shadow-sm'
                    : 'liquid-glass border-white/85 dark:border-white/10 hover:border-blue-300 dark:hover:border-cyan-500/50'
                }`}
              >
                <div className="w-14 h-14 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0">
                  {track.coverUrl ? (
                    <img
                      src={track.coverUrl}
                      alt={track.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Headphones className="w-5 h-5 text-slate-400" aria-hidden="true" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {track.title}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {track.artist}
                  </p>
                </div>
                <span className="w-9 h-9 rounded-xl bg-slate-100/90 dark:bg-white/10 flex items-center justify-center shrink-0">
                  {active && isPlaying ? (
                    <Pause className="w-4 h-4 text-blue-600 dark:text-cyan-300" aria-hidden="true" />
                  ) : (
                    <Play className="w-4 h-4 text-slate-600 dark:text-slate-300" aria-hidden="true" />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
