import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type {
  MusicTrack,
  PracticeMode,
  Question,
  QuestionType,
  SavedQuizQuestionState,
  SavedQuizSession,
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
import {
  getMostRecentSavedSession,
  loadSavedQuizSessions,
  persistSavedQuizSessions,
  rehydrateSavedQuizSession,
  removeSavedQuizSession,
  upsertSavedQuizSession,
  type SavedQuizSessionsMap,
} from './utils/sessionPersistence';
import { studyAudio } from './utils/audioEngine';
import { Navbar, type AppRoute } from './components/Navbar';
import { WelcomeScreen } from './components/WelcomeScreen';
import { PersonalSettingsModal } from './components/PersonalSettingsModal';
import { HomeDashboard } from './components/HomeDashboard';
import {
  SubjectDetailView,
  type PracticeLaunchConfig,
} from './components/SubjectDetailView';
import {
  QuizSessionView,
  type QuizCheckpointPayload,
  type SessionAnswerLog,
} from './components/QuizSessionView';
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

  const progressRef = useRef<StudentProgressState>(progress);
  progressRef.current = progress;

  // Saved in-progress quiz sessions (auto-saved per subject in localStorage)
  const [savedSessions, setSavedSessions] = useState<SavedQuizSessionsMap>(() =>
    loadSavedQuizSessions(profileKey)
  );
  const savedSessionsRef = useRef<SavedQuizSessionsMap>(savedSessions);
  savedSessionsRef.current = savedSessions;
  const mostRecentSavedSession = useMemo(
    () => getMostRecentSavedSession(savedSessions),
    [savedSessions]
  );

  // Active Quiz Session
  const [activeQuiz, setActiveQuiz] = useState<{
    sessionId: string;
    subject: Subject;
    mode: PracticeMode;
    questions: Question[];
    displayNumbers?: number[];
    poolTotal?: number;
    documentId?: string;
    topicId?: string;
    questionType?: QuestionType;
    bookmarkedOnly?: boolean;
    rangeStart?: number;
    rangeEnd?: number;
    shuffleQuestions?: boolean;
    shuffleOptions?: boolean;
    examMinutes?: number;
    initialIndex?: number;
    initialElapsedSec?: number;
    initialAnswerStates?: Record<string, SavedQuizQuestionState>;
    initialLogs?: SessionAnswerLog[];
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
      progressRef.current = next;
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

  const handleDiscardSavedSession = useCallback(
    (subjectId: string, expectedSessionId?: string) => {
      if (expectedSessionId) {
        const existing = savedSessionsRef.current[subjectId];
        if (existing && existing.id !== expectedSessionId) return;
      }
      const next = removeSavedQuizSession(savedSessionsRef.current, subjectId);
      savedSessionsRef.current = next;
      persistSavedQuizSessions(next, profileKey);
      setSavedSessions(next);
    },
    [profileKey]
  );

  const handleSaveCheckpoint = useCallback(
    (quiz: NonNullable<typeof activeQuiz>, payload: QuizCheckpointPayload) => {
      if (quiz.questions.length === 0) return;
      const snapshot: SavedQuizSession = {
        id: quiz.sessionId,
        subjectId: quiz.subject.id,
        subjectName: quiz.subject.name,
        mode: quiz.mode,
        documentId: quiz.documentId,
        topicId: quiz.topicId,
        questionType: quiz.questionType,
        bookmarkedOnly: quiz.bookmarkedOnly,
        rangeStart: quiz.rangeStart,
        rangeEnd: quiz.rangeEnd,
        poolTotal: quiz.poolTotal,
        displayNumbers: quiz.displayNumbers,
        shuffleQuestions: quiz.shuffleQuestions,
        shuffleOptions: quiz.shuffleOptions,
        examMinutes: quiz.examMinutes,
        questionIds: quiz.questions.map((q) => q.id),
        currentIndex: payload.currentIndex,
        elapsedSec: payload.elapsedSec,
        answerStates: payload.answerStates,
        answeredLogs: payload.answeredLogs,
        updatedAt: new Date().toISOString(),
      };
      const next = upsertSavedQuizSession(savedSessionsRef.current, snapshot);
      savedSessionsRef.current = next;
      persistSavedQuizSessions(next, profileKey);
      setSavedSessions(next);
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

    let basePool = sortQuestionsOriginalOrder(
      questions.filter((q) => q.subjectId === subject.id && q.published)
    );
    if (config.documentId) {
      basePool = basePool.filter((q) => q.documentId === config.documentId);
    }
    if (config.topicId) {
      basePool = basePool.filter((q) => q.topicId === config.topicId);
    }
    if (config.questionType) {
      basePool = basePool.filter((q) => q.type === config.questionType);
    }
    if (config.bookmarkedOnly) {
      const bmSet = new Set(progressRef.current.bookmarkedIds || []);
      basePool = basePool.filter((q) => bmSet.has(q.id));
    }

    // Attach 1-based continuous position BEFORE range slicing or shuffling
    const poolTotal = basePool.length;
    let indexedPool = basePool.map((q, idx) => ({ q, pos: idx + 1 }));
    let initialIndex = 0;

    if (config.startQuestionId) {
      const foundIdx = indexedPool.findIndex((item) => item.q.id === config.startQuestionId);
      if (foundIdx >= 0) {
        initialIndex = foundIdx;
      }
    } else if (config.rangeStart !== undefined || config.rangeEnd !== undefined) {
      const start = Math.max(1, config.rangeStart ?? 1);
      const end = Math.min(poolTotal, config.rangeEnd ?? poolTotal);
      indexedPool = end >= start ? indexedPool.slice(start - 1, end) : [];
    }

    let useContinuousNumbers = true;

    if (config.mode === 'smart_review') {
      const smartQs = selectSmartReviewQueue(
        indexedPool.map((item) => item.q),
        progressRef.current.statsByQuestion,
        15
      );
      indexedPool = smartQs.map((q, idx) => ({ q, pos: idx + 1 }));
      useContinuousNumbers = false;
      initialIndex = 0;
    } else if (config.mode === 'wrong_only') {
      indexedPool = indexedPool.filter((item) => {
        const st = progressRef.current.statsByQuestion[item.q.id];
        return st && st.lastResult === 'wrong';
      });
      if (config.shuffleQuestions) {
        indexedPool = shuffleArray(indexedPool);
      }
      indexedPool = indexedPool.map((item, idx) => ({ q: item.q, pos: idx + 1 }));
      useContinuousNumbers = false;
      initialIndex = 0;
    } else {
      if (config.shuffleQuestions && !config.startQuestionId) {
        indexedPool = shuffleArray(indexedPool);
      }
      if (config.mode === 'exam_sim') {
        indexedPool = indexedPool.slice(0, 20).map((item, idx) => ({ q: item.q, pos: idx + 1 }));
        useContinuousNumbers = false;
        initialIndex = 0;
      }
    }

    const finalQuestions = config.shuffleOptions
      ? indexedPool.map((item) => shuffleMultipleChoiceOptions(item.q))
      : indexedPool.map((item) => item.q);
    const displayNumbers = useContinuousNumbers
      ? indexedPool.map((item) => item.pos)
      : undefined;

    setActiveQuiz({
      sessionId: `ses-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      subject,
      mode: config.mode,
      questions: finalQuestions,
      displayNumbers,
      poolTotal: useContinuousNumbers ? poolTotal : finalQuestions.length,
      documentId: config.documentId,
      topicId: config.topicId,
      questionType: config.questionType,
      bookmarkedOnly: config.bookmarkedOnly,
      rangeStart: config.startQuestionId ? undefined : config.rangeStart,
      rangeEnd: config.startQuestionId ? undefined : config.rangeEnd,
      shuffleQuestions: config.shuffleQuestions,
      shuffleOptions: config.shuffleOptions,
      examMinutes: config.examMinutes,
      initialIndex,
      initialElapsedSec: 0,
      initialAnswerStates: {},
      initialLogs: [],
    });
  };

  const handleResumeSavedSession = useCallback(
    (saved: SavedQuizSession) => {
      const subject = subjects.find((s) => s.id === saved.subjectId);
      if (!subject) {
        handleDiscardSavedSession(saved.subjectId);
        return;
      }
      const hydrated = rehydrateSavedQuizSession(saved, questions);
      if (!hydrated) {
        handleDiscardSavedSession(saved.subjectId);
        return;
      }
      setSelectedSubjectId(subject.id);
      setActiveQuiz({
        sessionId: saved.id,
        subject,
        mode: saved.mode,
        questions: hydrated.questions,
        displayNumbers: hydrated.displayNumbers,
        poolTotal: saved.poolTotal,
        documentId: saved.documentId,
        topicId: saved.topicId,
        questionType: saved.questionType,
        bookmarkedOnly: saved.bookmarkedOnly,
        rangeStart: saved.rangeStart,
        rangeEnd: saved.rangeEnd,
        shuffleQuestions: saved.shuffleQuestions,
        shuffleOptions: saved.shuffleOptions,
        examMinutes: saved.examMinutes,
        initialIndex: hydrated.currentIndex,
        initialElapsedSec: hydrated.elapsedSec,
        initialAnswerStates: hydrated.answerStates,
        initialLogs: hydrated.answeredLogs,
      });
    },
    [subjects, questions, handleDiscardSavedSession]
  );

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
            key={activeQuiz.sessionId}
            subject={activeQuiz.subject}
            mode={activeQuiz.mode}
            questions={activeQuiz.questions}
            displayNumbers={activeQuiz.displayNumbers}
            poolTotal={activeQuiz.poolTotal}
            examMinutes={activeQuiz.examMinutes}
            initialIndex={activeQuiz.initialIndex}
            initialElapsedSec={activeQuiz.initialElapsedSec}
            initialAnswerStates={activeQuiz.initialAnswerStates}
            initialLogs={activeQuiz.initialLogs}
            progress={progress}
            profileKey={profileKey}
            deviceId={deviceId}
            soundEnabled={soundEnabled}
            onRecordAnswer={(q, isCorrect, studentAnswerText, correctAnswerText) => {
              persistProgress(
                recordAnswerInProgress(
                  progressRef.current,
                  q,
                  isCorrect,
                  studentAnswerText,
                  correctAnswerText
                )
              );
            }}
            onToggleBookmark={(qId) => {
              persistProgress(toggleBookmarkInProgress(progressRef.current, qId));
            }}
            onSaveNote={(qId, note) => {
              const cur = progressRef.current;
              persistProgress({
                ...cur,
                notesByQuestion: {
                  ...cur.notesByQuestion,
                  [qId]: note,
                },
              });
            }}
            onSaveCheckpoint={(payload) => handleSaveCheckpoint(activeQuiz, payload)}
            onDiscardSavedSession={() =>
              handleDiscardSavedSession(activeQuiz.subject.id, activeQuiz.sessionId)
            }
            onFinishSession={(summary) => {
              handleDiscardSavedSession(activeQuiz.subject.id, activeQuiz.sessionId);
              const cur = progressRef.current;
              persistProgress({
                ...cur,
                recentSessions: [
                  {
                    id: `ses-${Date.now()}`,
                    ...summary,
                    completedAt: new Date().toISOString(),
                  },
                  ...cur.recentSessions,
                ].slice(0, 50),
              });
            }}
            onExit={() => setActiveQuiz(null)}
            onOpenNotebook={() => {
              setActiveQuiz(null);
              setNotebookInitialTab('wrong');
              setRoute('notebook');
            }}
            onRetryWrongInSession={(wrongSubset) => {
              handleDiscardSavedSession(activeQuiz.subject.id, activeQuiz.sessionId);
              setActiveQuiz({
                sessionId: `ses-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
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
                sessionId: `ses-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                subject,
                mode: 'wrong_only',
                questions: sortQuestionsOriginalOrder(subset),
              });
            }}
            onToggleBookmark={(qId) => {
              persistProgress(toggleBookmarkInProgress(progressRef.current, qId));
            }}
            onMarkWrongResolved={(qId) => {
              persistProgress(markWrongQuestionResolved(progressRef.current, qId));
            }}
            onClearPracticeHistory={() => {
              persistProgress(clearPracticeHistory(progressRef.current));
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
              persistProgress(clearPracticeHistory(progressRef.current));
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
            savedSession={savedSessions[selectedSubject.id] || null}
            onResumeSession={handleResumeSavedSession}
            onDiscardSavedSession={handleDiscardSavedSession}
            onBack={() => setSelectedSubjectId(null)}
            onLaunchPractice={launchPractice}
            onToggleBookmark={(qId) => {
              persistProgress(toggleBookmarkInProgress(progressRef.current, qId));
            }}
          />
        ) : (
          <HomeDashboard
            subjects={subjects}
            topics={topics}
            documents={documents}
            questions={questions}
            progress={progress}
            savedSession={mostRecentSavedSession}
            savedSessions={savedSessions}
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
            onResumeSession={handleResumeSavedSession}
            onDiscardSavedSession={handleDiscardSavedSession}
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
