import { Headphones, Pause, Play, SkipForward, Volume2, X } from 'lucide-react';
import type { MusicTrack } from '../types/index';

interface MiniMusicPlayerProps {
  track: MusicTrack | null;
  isPlaying: boolean;
  volume: number;
  visible: boolean;
  onTogglePlay: () => void;
  onNext: () => void;
  onChangeVolume: (v: number) => void;
  onOpenStudio: () => void;
  onDismiss: () => void;
}

export function MiniMusicPlayer({
  track,
  isPlaying,
  volume,
  visible,
  onTogglePlay,
  onNext,
  onChangeVolume,
  onOpenStudio,
  onDismiss,
}: MiniMusicPlayerProps) {
  if (!visible || !track) return null;

  return (
    <aside
      aria-label="Trình phát nhạc thu gọn"
      className="fixed bottom-20 md:bottom-6 right-3 left-3 md:left-auto md:w-80 z-20 rounded-2xl border border-white/85 dark:border-white/15 liquid-dock p-2.5 flex items-center gap-2.5"
    >
      <button
        type="button"
        onClick={onOpenStudio}
        aria-label="Mở không gian âm nhạc"
        className="w-10 h-10 rounded-xl overflow-hidden bg-slate-200 dark:bg-slate-800 shrink-0"
      >
        {track.coverUrl ? (
          <img
            src={track.coverUrl}
            alt={track.title}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <Headphones className="w-4 h-4 text-slate-500" aria-hidden="true" />
          </div>
        )}
      </button>

      <div className="min-w-0 flex-1">
        <button type="button" onClick={onOpenStudio} className="text-left w-full">
          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
            {track.title}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {isPlaying ? 'Đang phát' : 'Tạm dừng'} · {track.artist}
          </p>
        </button>
        <div className="hidden sm:flex items-center gap-1.5 mt-1">
          <Volume2 className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
          <label htmlFor="mini-volume" className="sr-only">
            Âm lượng
          </label>
          <input
            id="mini-volume"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => onChangeVolume(Number(e.target.value))}
            className="w-24 h-1 accent-blue-600 cursor-pointer"
          />
        </div>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Tạm dừng nhạc' : 'Phát nhạc'}
          className="min-h-[38px] min-w-[38px] rounded-xl liquid-btn-primary text-white flex items-center justify-center"
        >
          {isPlaying ? (
            <Pause className="w-4 h-4" aria-hidden="true" />
          ) : (
            <Play className="w-4 h-4" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={onNext}
          aria-label="Chuyển bài tiếp theo"
          className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-slate-200/70 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 flex items-center justify-center"
        >
          <SkipForward className="w-4 h-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onDismiss}
          aria-label="Đóng trình phát nhạc thu gọn"
          className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-slate-200/70 dark:hover:bg-white/10 text-slate-400 flex items-center justify-center"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}
