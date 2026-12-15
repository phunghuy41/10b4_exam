import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type {
  MusicTrack,
  PracticeMode,
  Question,
  StudentProgressState,
  StudyDocument,
  Subject,
  Topic,
} from './types/index';
import {
  configureAdminAuthHandlers,
  COOKIE_SESSION_SENTINEL,
  fetchAuthStatus,
  fetchBootstrap,
  fetchStudentProgress,
  saveStudentProgressRemote,
  trackDeviceVisit,
} from './services/apiClient';
import {
  selectSmartReviewQueue,
  shuffleArray,
  shuffleMultipleChoiceOptions,
  sortQuestionsOriginalOrder,
} from './utils/quizLogic';
import {
  clearPracticeHistory,
  markWrongQuestionResolved,
  normalizeStudentProgress,
  recordAnswerInProgress,
  toggleBookmarkInProgress,
} from './utils/progressHelpers';
import { studyAudio } from './utils/audioEngine';
import { Navbar, type AppRoute } from './components/Navbar';
import { WelcomeScreen } from './components/WelcomeScreen';
import { PersonalSettingsModal } from './components/PersonalSettingsModal';
import { HomeDashboard } from './components/HomeDashboard';
import {
  SubjectDetailView,
  type PracticeLaunchConfig,
} from './components/SubjectDetailView';
import { QuizSessionView } from './components/QuizSessionView';
import { WrongNotebookView } from './components/WrongNotebookView';
import { PersonalStatsView } from './components/PersonalStatsView';
import { MusicStudioView } from './components/MusicStudioView';
import { MiniMusicPlayer } from './components/MiniMusicPlayer';
import { AdminWorkspaceView } from './components/AdminWorkspaceView';

function getOrCreateProfileKey(): string {
  try {
    const existing = localStorage.getItem('10b4_profile_key');
    if (existing) return existing;
    const generated = `stu_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem('10b4_profile_key', generated);
    return generated;
  } catch {
    return 'default_10b4';
  }
}

function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem('10b4_device_id');
    if (existing && /^[a-zA-Z0-9_-]{8,80}$/.test(existing)) return existing;
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    const generated = `dev_${randomPart}`;
    localStorage.setItem('10b4_device_id', generated);
    return generated;
  } catch {
    return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function shouldSkipWelcomeInitially(): boolean {
  try {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') return true;
    }
    return localStorage.getItem('10b4_name_onboarded') === '1';
  } catch {
    return false;
  }
}

export default function App() {
  const [hasOnboardedName, setHasOnboardedName] = useState<boolean>(() =>
    shouldSkipWelcomeInitially()
  );
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  const [route, setRoute] = useState<AppRoute>('home');
  const [notebookInitialTab, setNotebookInitialTab] = useState<'wrong' | 'bookmarked'>('wrong');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);

  // Theme & Sound FX preference persisted locally
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof document !== 'undefined' && document.documentElement.classList.contains('dark')) {
      return 'dark';
    }
    return 'light';
  });
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('10b4_sound_fx') !== 'off';
    } catch {
      return true;
    }
  });

  // Admin session held in memory + backed by HttpOnly cookie for reload persistence
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminSessionNotice, setAdminSessionNotice] = useState<string | null>(null);

  // Server data
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [documents, setDocuments] = useState<StudyDocument[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [musicTracks, setMusicTracks] = useState<MusicTrack[]>([]);
  const [storageMode, setStorageMode] = useState<'supabase' | 'local'>('local');
  const [geminiConfigured, setGeminiConfigured] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Student Progress & Device Identity
  const profileKey = useMemo(() => getOrCreateProfileKey(), []);
  const deviceId = useMemo(() => getOrCreateDeviceId(), []);
  const deviceTrackedRef = useRef(false);
  const [progress, setProgress] = useState<StudentProgressState>(() => {
    try {
      const cached = localStorage.getItem('10b4_progress_cache');
      if (cached) return normalizeStudentProgress(JSON.parse(cached));
    } catch {
      // ignore
    }
    return normalizeStudentProgress(null);
  });

  // Active Quiz Session
  const [activeQuiz, setActiveQuiz] = useState<{
    subject: Subject;
    mode: PracticeMode;
    questions: Question[];
    examMinutes?: number;
  } | null>(null);

  // Music Player State (never auto-plays)
  const [currentTrack, setCurrentTrack] = useState<MusicTrack | null>(null);
  const [isPlayingMusic, setIsPlayingMusic] = useState(false);
  const [musicVolume, setMusicVolume] = useState(0.45);
  const [loopMode, setLoopMode] = useState<'sequence' | 'single'>('sequence');
  const [musicActivated, setMusicActivated] = useState(false);

  const loadAllData = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await fetchBootstrap(adminToken);
      setSubjects(data.subjects);
      setTopics(data.topics);
      setDocuments(data.documents);
      setQuestions(data.questions);
      setMusicTracks(data.musicTracks);
      setStorageMode(data.storageMode);
      setGeminiConfigured(data.geminiConfigured);
      setCurrentTrack((prev) => prev || data.musicTracks[0] || null);
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Không thể tải dữ liệu từ máy chủ. Vui lòng thử lại.'
      );
    } finally {
      setLoading(false);
    }
  }, [adminToken]);

  useEffect(() => {
    configureAdminAuthHandlers({
      onTokenRefreshed: (nextToken) => {
        setAdminSessionNotice(null);
        setAdminToken(nextToken);
      },
      onSessionExpired: (message) => {
        setAdminToken(null);
        setAdminSessionNotice(
          message || 'Phiên quản trị không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.'
        );
      },
    });
  }, []);

  useEffect(() => {
    let active = true;
    void fetchAuthStatus(null)
      .then((status) => {
        if (!active) return;
        if (status.isAuthenticated) {
          setAdminToken((prev) => prev || COOKIE_SESSION_SENTINEL);
          setAdminSessionNotice(null);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  useEffect(() => {
    if (deviceTrackedRef.current) return;
    deviceTrackedRef.current = true;
    const onboarded = shouldSkipWelcomeInitially();
    const initialName =
      onboarded && progress.studentName && progress.studentName !== 'Bạn lớp 10B4'
        ? progress.studentName
        : undefined;
    void trackDeviceVisit({
      deviceId,
      studentName: initialName,
      incrementVisit: true,
    }).catch(() => {});
  }, [deviceId, progress.studentName]);

  useEffect(() => {
    void fetchStudentProgress(profileKey)
      .then((remote) => {
        if (!remote) return;
        const normalized = normalizeStudentProgress(remote);
        if (
          Object.keys(normalized.statsByQuestion).length > 0 ||
          normalized.recentSessions.length > 0 ||
          (normalized.bookmarkedIds?.length || 0) > 0 ||
          Object.keys(normalized.wrongRecords || {}).length > 0 ||
          (normalized.attemptLog?.length || 0) > 0 ||
          (remote.studentName !== 'Học sinh 10B4' && remote.studentName !== 'Bạn lớp 10B4')
        ) {
          setProgress(normalized);
          if (remote.studentName && remote.studentName !== 'Học sinh 10B4') {
            setHasOnboardedName(true);
            try {
              localStorage.setItem('10b4_name_onboarded', '1');
            } catch {
              // ignore
            }
          }
          try {
            localStorage.setItem('10b4_progress_cache', JSON.stringify(normalized));
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {});
  }, [profileKey]);

  const persistProgress = useCallback(
    (next: StudentProgressState) => {
      setProgress(next);
      try {
        localStorage.setItem('10b4_progress_cache', JSON.stringify(next));
      } catch {
        // ignore
      }
      void saveStudentProgressRemote(profileKey, next).catch(() => {});
    },
    [profileKey]
  );

  // Theme Toggle
  const handleToggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (next === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    try {
      localStorage.setItem('10b4_theme', next);
    } catch {
      // ignore
    }
  };

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    try {
      localStorage.setItem('10b4_sound_fx', next ? 'on' : 'off');
    } catch {
      // ignore
    }
  };

  const handleCompleteWelcome = (chosenName: string) => {
    const finalName = chosenName.trim() || 'Bạn lớp 10B4';
    setHasOnboardedName(true);
    try {
      localStorage.setItem('10b4_name_onboarded', '1');
    } catch {
      // ignore
    }
    persistProgress({
      ...progress,
      studentName: finalName,
    });
    void trackDeviceVisit({
      deviceId,
      studentName: finalName,
      incrementVisit: false,
    }).catch(() => {});
  };

  // Music Playback Controls
  const playTrackNow = useCallback(async (track: MusicTrack) => {
    setCurrentTrack(track);
    setMusicActivated(true);
    try {
      await studyAudio.playTrack(track.audioUrl);
      setIsPlayingMusic(true);
    } catch {
      setIsPlayingMusic(false);
    }
  }, []);

  const handleTogglePlay = useCallback(async () => {
    const target = currentTrack || musicTracks[0];
    if (!target) return;
    if (isPlayingMusic) {
      studyAudio.stopTrack();
      setIsPlayingMusic(false);
    } else {
      await playTrackNow(target);
    }
  }, [currentTrack, musicTracks, isPlayingMusic, playTrackNow]);

  const handleNextTrack = useCallback(() => {
    if (musicTracks.length === 0) return;
    const idx = currentTrack ? musicTracks.findIndex((t) => t.id === currentTrack.id) : -1;
    const nextIdx = loopMode === 'single' && idx >= 0 ? idx : (idx + 1) % musicTracks.length;
    void playTrackNow(musicTracks[nextIdx]);
  }, [musicTracks, currentTrack, loopMode, playTrackNow]);

  const handlePrevTrack = useCallback(() => {
    if (musicTracks.length === 0) return;
    const idx = currentTrack ? musicTracks.findIndex((t) => t.id === currentTrack.id) : 0;
    const prevIdx = (idx - 1 + musicTracks.length) % musicTracks.length;
    void playTrackNow(musicTracks[prevIdx]);
  }, [musicTracks, currentTrack, playTrackNow]);

  useEffect(() => {
    studyAudio.setOnEnded(handleNextTrack);
  }, [handleNextTrack]);

  // Launch Practice Session
  const launchPractice = (config: PracticeLaunchConfig) => {
    const subject = subjects.find((s) => s.id === config.subjectId);
    if (!subject) return;

    let pool = sortQuestionsOriginalOrder(
      questions.filter((q) => q.subjectId === subject.id && q.published)
    );
    if (config.documentId) {
      pool = pool.filter((q) => q.documentId === config.documentId);
    }
    if (config.topicId) {
      pool = pool.filter((q) => q.topicId === config.topicId);
    }
    if (config.questionType) {
      pool = pool.filter((q) => q.type === config.questionType);
    }
    if (config.bookmarkedOnly) {
      const bmSet = new Set(progress.bookmarkedIds || []);
      pool = pool.filter((q) => bmSet.has(q.id));
    }
    if (config.rangeStart !== undefined || config.rangeEnd !== undefined) {
      const start = config.rangeStart ?? 1;
      const end = config.rangeEnd ?? pool.length;
      pool = end >= start ? pool.slice(Math.max(0, start - 1), end) : [];
    }

    if (config.mode === 'smart_review') {
      pool = selectSmartReviewQueue(pool, progress.statsByQuestion, 15);
    } else if (config.mode === 'wrong_only') {
      pool = pool.filter((q) => {
        const st = progress.statsByQuestion[q.id];
        return st && st.lastResult === 'wrong';
      });
      if (config.shuffleQuestions) {
        pool = shuffleArray(pool);
      }
    } else {
      if (config.shuffleQuestions) {
        pool = shuffleArray(pool);
      }
      if (config.mode === 'exam_sim') {
        pool = pool.slice(0, 20);
      }
    }

    if (config.shuffleOptions) {
      pool = pool.map((q) => shuffleMultipleChoiceOptions(q));
    }

    setActiveQuiz({
      subject,
      mode: config.mode,
      questions: pool,
      examMinutes: config.examMinutes,
    });
  };

  const selectedSubject = useMemo(
    () => subjects.find((s) => s.id === selectedSubjectId) || null,
    [subjects, selectedSubjectId]
  );

  const handleNavigate = (nextRoute: AppRoute) => {
    setActiveQuiz(null);
    if (nextRoute !== 'subjects') {
      setSelectedSubjectId(null);
    }
    setRoute(nextRoute);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (!hasOnboardedName) {
    return (
      <WelcomeScreen
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onComplete={handleCompleteWelcome}
      />
    );
  }

  return (
    <div className="min-h-screen study-backdrop flex flex-col">
      <Navbar
        activeRoute={route}
        onNavigate={handleNavigate}
        hideMobileBottomBar={Boolean(activeQuiz)}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-8 pb-28 md:pb-14">
        {loading ? (
          <div className="py-24 text-center space-y-3">
            <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Đang tải không gian học tập Lớp 10B4...
            </p>
          </div>
        ) : loadError ? (
          <div className="max-w-md mx-auto p-6 rounded-3xl liquid-glass border border-rose-200 dark:border-rose-800 text-center space-y-4">
            <p className="text-sm font-medium text-rose-700 dark:text-rose-400">{loadError}</p>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void loadAllData();
              }}
              className="min-h-[44px] px-5 py-2 rounded-2xl liquid-btn-primary text-white text-sm font-semibold inline-flex items-center gap-2"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Thử kết nối lại</span>
            </button>
          </div>
        ) : activeQuiz ? (
          <QuizSessionView
            subject={activeQuiz.subject}
            mode={activeQuiz.mode}
            questions={activeQuiz.questions}
            examMinutes={activeQuiz.examMinutes}
            progress={progress}
            profileKey={profileKey}
            deviceId={deviceId}
            soundEnabled={soundEnabled}
            onRecordAnswer={(q, isCorrect, studentAnswerText, correctAnswerText) => {
              persistProgress(
                recordAnswerInProgress(progress, q, isCorrect, studentAnswerText, correctAnswerText)
              );
            }}
            onToggleBookmark={(qId) => {
              persistProgress(toggleBookmarkInProgress(progress, qId));
            }}
            onSaveNote={(qId, note) => {
              persistProgress({
                ...progress,
                notesByQuestion: {
                  ...progress.notesByQuestion,
                  [qId]: note,
                },
              });
            }}
            onFinishSession={(summary) => {
              persistProgress({
                ...progress,
                recentSessions: [
                  {
                    id: `ses-${Date.now()}`,
                    ...summary,
                    completedAt: new Date().toISOString(),
                  },
                  ...progress.recentSessions,
                ].slice(0, 50),
              });
            }}
            onExit={() => setActiveQuiz(null)}
            onRetryWrongInSession={(wrongSubset) => {
              setActiveQuiz({
                subject: activeQuiz.subject,
                mode: 'wrong_only',
                questions: sortQuestionsOriginalOrder(wrongSubset),
              });
            }}
          />
        ) : route === 'admin' ? (
          <AdminWorkspaceView
            adminToken={adminToken}
            sessionNotice={adminSessionNotice}
            onClearSessionNotice={() => setAdminSessionNotice(null)}
            onSetAdminToken={(next) => {
              if (next) setAdminSessionNotice(null);
              setAdminToken(next);
            }}
            subjects={subjects}
            topics={topics}
            documents={documents}
            questions={questions}
            musicTracks={musicTracks}
            storageMode={storageMode}
            geminiConfigured={geminiConfigured}
            onRefreshData={loadAllData}
          />
        ) : route === 'music' ? (
          <MusicStudioView
            tracks={musicTracks}
            currentTrack={currentTrack}
            isPlaying={isPlayingMusic}
            volume={musicVolume}
            loopMode={loopMode}
            onSelectTrack={(track) => {
              if (currentTrack?.id === track.id && isPlayingMusic) {
                studyAudio.stopTrack();
                setIsPlayingMusic(false);
              } else {
                void playTrackNow(track);
              }
            }}
            onTogglePlay={handleTogglePlay}
            onNext={handleNextTrack}
            onPrev={handlePrevTrack}
            onChangeVolume={(v) => {
              setMusicVolume(v);
              studyAudio.setVolume(v);
            }}
            onToggleLoopMode={() =>
              setLoopMode((m) => (m === 'sequence' ? 'single' : 'sequence'))
            }
          />
        ) : route === 'notebook' ? (
          <WrongNotebookView
            subjects={subjects}
            topics={topics}
            documents={documents}
            questions={questions}
            progress={progress}
            initialTab={notebookInitialTab}
            onPracticeQuestions={(subject, subset) => {
              setActiveQuiz({
                subject,
                mode: 'wrong_only',
                questions: sortQuestionsOriginalOrder(subset),
              });
            }}
            onToggleBookmark={(qId) => {
              persistProgress(toggleBookmarkInProgress(progress, qId));
            }}
            onMarkWrongResolved={(qId) => {
              persistProgress(markWrongQuestionResolved(progress, qId));
            }}
            onClearPracticeHistory={() => {
              persistProgress(clearPracticeHistory(progress));
            }}
            onNavigateSubjects={() => handleNavigate('subjects')}
          />
        ) : route === 'stats' ? (
          <PersonalStatsView
            subjects={subjects}
            topics={topics}
            questions={questions}
            progress={progress}
            onPracticeTopic={(subject, topicId) => {
              launchPractice({
                subjectId: subject.id,
                topicId,
                mode: 'topic_focus',
                shuffleQuestions: false,
                shuffleOptions: false,
              });
            }}
            onClearPracticeHistory={() => {
              persistProgress(clearPracticeHistory(progress));
            }}
            onNavigateSubjects={() => handleNavigate('subjects')}
          />
        ) : selectedSubject ? (
          <SubjectDetailView
            subject={selectedSubject}
            topics={topics}
            documents={documents}
            questions={questions}
            progress={progress}
            onBack={() => setSelectedSubjectId(null)}
            onLaunchPractice={launchPractice}
            onToggleBookmark={(qId) => {
              persistProgress(toggleBookmarkInProgress(progress, qId));
            }}
          />
        ) : (
          <HomeDashboard
            subjects={subjects}
            topics={topics}
            documents={documents}
            questions={questions}
            progress={progress}
            theme={theme}
            subjectsOnly={route === 'subjects'}
            currentTrack={currentTrack}
            isPlayingMusic={isPlayingMusic}
            onToggleTheme={handleToggleTheme}
            onOpenSettings={() => setShowSettingsModal(true)}
            onOpenMusic={() => handleNavigate('music')}
            onOpenNotebook={() => {
              setNotebookInitialTab('wrong');
              handleNavigate('notebook');
            }}
            onOpenBookmarks={() => {
              setNotebookInitialTab('bookmarked');
              handleNavigate('notebook');
            }}
            onOpenStats={() => handleNavigate('stats')}
            onOpenAdmin={() => handleNavigate('admin')}
            onTogglePlayMusic={handleTogglePlay}
            onNextTrack={handleNextTrack}
            onSelectSubject={(id) => {
              setSelectedSubjectId(id);
              setRoute('subjects');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onQuickStartPractice={(subjectId, mode) =>
              launchPractice({
                subjectId,
                mode,
                shuffleQuestions: false,
                shuffleOptions: false,
                examMinutes: mode === 'exam_sim' ? 15 : undefined,
              })
            }
          />
        )}
      </main>

      {/* Non-blocking Mini Music Player (shown only after user starts music) */}
      <MiniMusicPlayer
        track={currentTrack}
        isPlaying={isPlayingMusic}
        volume={musicVolume}
        visible={Boolean(currentTrack && musicActivated && route !== 'music')}
        onTogglePlay={handleTogglePlay}
        onNext={handleNextTrack}
        onChangeVolume={(v) => {
          setMusicVolume(v);
          studyAudio.setVolume(v);
        }}
        onOpenStudio={() => {
          setActiveQuiz(null);
          setRoute('music');
        }}
        onDismiss={() => setMusicActivated(false)}
      />

      {showSettingsModal && (
        <PersonalSettingsModal
          studentName={progress.studentName}
          theme={theme}
          soundEnabled={soundEnabled}
          onSaveName={(name) => {
            persistProgress({ ...progress, studentName: name });
            void trackDeviceVisit({
              deviceId,
              studentName: name,
              incrementVisit: false,
            }).catch(() => {});
          }}
          onToggleTheme={handleToggleTheme}
          onToggleSound={handleToggleSound}
          onClose={() => setShowSettingsModal(false)}
        />
      )}

      {/* Quiet Editorial Footer */}
      {!activeQuiz && (
        <footer className="hidden md:block border-t border-slate-200/60 dark:border-white/[0.07] py-5 text-center text-xs text-slate-500 dark:text-slate-400">
          Lớp 10B4 – Trường THPT Hòn Gai
        </footer>
      )}
    </div>
  );
}
