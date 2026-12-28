import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import type {
  ExtractionDraftItem,
  MusicTrack,
  Question,
  QuestionReport,
  StudentProgressState,
  StudyDocument,
  Subject,
  Topic,
} from '../src/types/index';
import {
  extractBinaryChunkAdaptively,
  generateWrongAnswerExplanationWithGemini,
  getAiBudgetStatus,
  proposeAnswersForFlaggedDraftsWithGemini,
  recordCachedExplanationHit,
  recordZeroCostLocalOperation,
} from './aiExtractor.ts';
import {
  ADMIN_ACCESS_COOKIE,
  ADMIN_REFRESH_COOKIE,
  clearAdminAuthCookies,
  extractTokenFromRequest,
  hashPassword,
  isCookieCsrfValid,
  isJwtFormat,
  isTokenRevoked,
  isValidEmailFormat,
  normalizeEmail,
  parseCookies,
  revokeAdminToken,
  setAdminAuthCookies,
  signAdminToken,
  signLocalRefreshToken,
  verifyAdminToken,
  verifyLocalRefreshToken,
  verifyPassword,
  verifyTimingSafeEqual,
  type AdminAuthResolution,
} from './auth.ts';
import {
  computeContentHash,
  parseStudyDocumentBuffer,
  splitPdfBufferIntoChunks,
} from './docParser.ts';
import {
  auditExtractionBatch,
  buildAlgorithmicBaselineExplanation,
  crossVerifyDraftItems,
  deduplicateAndOrderDraftItems,
  parseQuestionsDeterministically,
  scanSourceQuestionInventory,
} from './extractionAudit.ts';
import {
  deleteDocumentById,
  deleteMusicTrackById,
  deleteQuestionById,
  deleteSubjectById,
  deleteTopicById,
  getAdminAuthRecord,
  getStudentProgress,
  isSupabaseConfigured,
  isSupabaseSchemaReady,
  listDeviceVisits,
  listDocuments,
  listMusicTracks,
  listQuestions,
  listReports,
  listSubjects,
  listTopics,
  MAX_QUESTION_BANK_SIZE,
  MUSIC_DIR,
  readUploadedDocumentBinary,
  refreshSupabaseAdminSession,
  revokeSupabaseAdminSession,
  saveAiBudgetPersistedState,
  saveStudentProgress,
  saveUploadedBinary,
  setAdminCredentials,
  UPLOADS_DIR,
  upsertDeviceVisit,
  upsertDocument,
  upsertMusicTrack,
  upsertQuestionsBulk,
  upsertReport,
  upsertSubject,
  upsertTopic,
  verifySupabaseAccessToken,
  verifySupabaseAdminLogin,
  type SupabaseAdminLoginResult,
  type SupabaseAdminVerifyResult,
} from './store.ts';

const ALLOWED_DOC_EXTS = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.pptx',
  '.odt',
  '.rtf',
  '.html',
  '.htm',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.txt',
  '.md',
  '.csv',
  '',
]);
const ALLOWED_AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.webm']);

const docUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25MB
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_DOC_EXTS.has(ext) && !file.mimetype.startsWith('text/') && !file.mimetype.startsWith('image/')) {
      cb(new Error('Định dạng tài liệu chưa được nhận diện (hỗ trợ PDF, DOC, DOCX, PPTX, ODT, RTF, HTML, Ảnh, TXT, MD, CSV).'));
      return;
    }
    cb(null, true);
  },
});

const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024 }, // 30MB
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_AUDIO_EXTS.has(ext)) {
      cb(new Error('Định dạng nhạc không được hỗ trợ (hỗ trợ MP3, WAV, OGG, M4A).'));
      return;
    }
    cb(null, true);
  },
});

function sanitizeFileName(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base || `file_${Date.now()}`;
}

export interface AdminAuthProvider {
  isSupabaseAuthConfigured: () => boolean;
  verifySupabaseAdminLogin: (email: string, password: string) => Promise<SupabaseAdminLoginResult>;
  verifySupabaseAccessToken: (accessToken: string) => Promise<SupabaseAdminVerifyResult>;
  refreshSupabaseAdminSession: (refreshToken: string) => Promise<SupabaseAdminLoginResult>;
  revokeSupabaseAdminSession: (accessToken: string) => Promise<void>;
}

export interface CreateApiAppOptions {
  authProvider?: AdminAuthProvider;
}

const DEFAULT_AUTH_PROVIDER: AdminAuthProvider = {
  isSupabaseAuthConfigured: () =>
    Boolean(
      isSupabaseConfigured() &&
        (process.env.SUPABASE_ANON_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
    ),
  verifySupabaseAdminLogin,
  verifySupabaseAccessToken,
  refreshSupabaseAdminSession,
  revokeSupabaseAdminSession,
};

const DEVICE_ID_REGEX = /^[a-zA-Z0-9_-]{8,80}$/;

function parseUserAgentSummary(uaRaw: string): {
  deviceType: 'mobile' | 'tablet' | 'desktop';
  browser: string;
  os: string;
} {
  const ua = (uaRaw || '').trim();
  const isTablet = /ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(ua);
  const isMobile = !isTablet && /mobile|iphone|ipod|android.*mobi|windows phone|blackberry/i.test(ua);
  const deviceType: 'mobile' | 'tablet' | 'desktop' = isTablet
    ? 'tablet'
    : isMobile
    ? 'mobile'
    : 'desktop';

  let browser = 'Trình duyệt khác';
  if (/Edg\//i.test(ua) || /EdgiOS/i.test(ua) || /EdgA/i.test(ua)) browser = 'Microsoft Edge';
  else if (/SamsungBrowser/i.test(ua)) browser = 'Samsung Internet';
  else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browser = 'Opera';
  else if (/CocCoc/i.test(ua)) browser = 'Cốc Cốc';
  else if (/Firefox|FxiOS/i.test(ua)) browser = 'Firefox';
  else if (/Chrome|CriOS/i.test(ua)) browser = 'Chrome';
  else if (/Safari/i.test(ua)) browser = 'Safari';

  let os = 'Hệ điều hành khác';
  if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return { deviceType, browser, os };
}

function buildSubjectCode(name: string): string {
  const clean = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .toUpperCase();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return `MON_${Date.now().toString().slice(-4)}`;
  return parts.slice(0, 3).join(' ');
}

async function resolveOrCreateSubject(params: {
  subjectId?: string;
  subjectName?: string;
  subjectCode?: string;
}): Promise<Subject | null> {
  const subjects = await listSubjects();
  const id = (params.subjectId || '').trim();
  const name = (params.subjectName || '').trim();

  if (id) {
    const byId = subjects.find((s) => s.id === id);
    if (byId) return byId;
  }

  if (!name) return null;

  const byName = subjects.find(
    (s) => s.name.trim().toLowerCase() === name.toLowerCase()
  );
  if (byName) return byName;

  const created: Subject = {
    id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    code: (params.subjectCode || '').trim().toUpperCase() || buildSubjectCode(name),
    description: '',
    accentColor: 'blue',
    orderIndex: subjects.length + 1,
    createdAt: new Date().toISOString(),
  };
  return upsertSubject(created);
}

async function resolveOrCreateTopic(params: {
  subjectId: string;
  topicId?: string;
  topicTitle?: string;
}): Promise<Topic | undefined> {
  const topics = await listTopics(params.subjectId);
  const id = (params.topicId || '').trim();
  const title = (params.topicTitle || '').trim();

  if (id) {
    const byId = topics.find((t) => t.id === id);
    if (byId) return byId;
  }

  if (!title) return undefined;

  const byTitle = topics.find(
    (t) => t.title.trim().toLowerCase() === title.toLowerCase()
  );
  if (byTitle) return byTitle;

  const created: Topic = {
    id: `top-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    subjectId: params.subjectId,
    title,
    description: '',
    orderIndex: topics.length + 1,
    createdAt: new Date().toISOString(),
  };
  return upsertTopic(created);
}

export function createApiApp(options: CreateApiAppOptions = {}): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));

  const authProvider = options.authProvider || DEFAULT_AUTH_PROVIDER;

  async function authenticateAdminRequest(req: express.Request): Promise<AdminAuthResolution> {
    const extracted = extractTokenFromRequest(req);
    if (extracted.source === 'none') {
      return { ok: false, reason: 'missing_token' };
    }
    if (!extracted.token) {
      return { ok: false, reason: 'invalid_token' };
    }
    if (extracted.source === 'cookie' && !isCookieCsrfValid(req)) {
      return { ok: false, reason: 'invalid_token' };
    }
    if (isTokenRevoked(extracted.token)) {
      return { ok: false, reason: 'invalid_token' };
    }

    const sbConfigured = authProvider.isSupabaseAuthConfigured();
    const envConfigured = Boolean(
      process.env.ADMIN_EMAIL?.trim() && process.env.ADMIN_PASSCODE?.trim()
    );

    if (sbConfigured && isJwtFormat(extracted.token)) {
      const sbCheck = await authProvider.verifySupabaseAccessToken(extracted.token);
      if (sbCheck.status === 'ok') {
        return {
          ok: true,
          mode: 'supabase',
          token: extracted.token,
          displayName: sbCheck.displayName,
          email: sbCheck.email,
          userId: sbCheck.userId,
        };
      }
      if (sbCheck.status === 'forbidden_not_admin') {
        return { ok: false, reason: 'forbidden_not_admin' };
      }
      return { ok: false, reason: 'invalid_token' };
    }

    // Khi Supabase Auth đang bật mà không có env fallback, không chấp nhận token cục bộ 2 phần
    if (sbConfigured && !envConfigured) {
      return { ok: false, reason: 'invalid_token' };
    }

    const localCheck = verifyAdminToken(extracted.token);
    if (!localCheck.valid) {
      return { ok: false, reason: 'invalid_token' };
    }

    return {
      ok: true,
      mode: 'local',
      token: extracted.token,
      displayName: localCheck.name || 'Quản trị viên 10B4',
      email: localCheck.email || '',
    };
  }

  async function tryRefreshFromCookie(
    req: express.Request,
    res: express.Response
  ): Promise<AdminAuthResolution | null> {
    const cookies = parseCookies(req);
    const refreshToken = cookies[ADMIN_REFRESH_COOKIE]?.trim();
    if (!refreshToken || isTokenRevoked(refreshToken)) {
      return null;
    }

    const sbConfigured = authProvider.isSupabaseAuthConfigured();
    if (sbConfigured) {
      const refreshed = await authProvider.refreshSupabaseAdminSession(refreshToken);
      if (refreshed.status === 'ok') {
        setAdminAuthCookies(req, res, {
          accessToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken || refreshToken,
        });
        return {
          ok: true,
          mode: 'supabase',
          token: refreshed.accessToken,
          displayName: refreshed.displayName,
          email: refreshed.email,
          userId: refreshed.userId,
        };
      }
      if (refreshed.status === 'forbidden_not_admin') {
        clearAdminAuthCookies(req, res);
        return { ok: false, reason: 'forbidden_not_admin' };
      }
      return null;
    }

    const localRefresh = verifyLocalRefreshToken(refreshToken);
    if (!localRefresh.valid) {
      return null;
    }
    const newAccess = signAdminToken(
      localRefresh.name || 'Quản trị viên 10B4',
      localRefresh.email || ''
    );
    const newRefresh = signLocalRefreshToken(
      localRefresh.name || 'Quản trị viên 10B4',
      localRefresh.email || ''
    );
    setAdminAuthCookies(req, res, {
      accessToken: newAccess,
      refreshToken: newRefresh,
    });
    return {
      ok: true,
      mode: 'local',
      token: newAccess,
      displayName: localRefresh.name || 'Quản trị viên 10B4',
      email: localRefresh.email || '',
    };
  }

  const requireAdmin: express.RequestHandler = async (req, res, next) => {
    try {
      const resolved = await authenticateAdminRequest(req);
      if (!resolved.ok) {
        if (resolved.reason === 'forbidden_not_admin') {
          res.status(403).json({
            error:
              'Tài khoản này không có quyền Quản trị viên (chưa được khai báo trong bảng admin_profiles trên Supabase).',
            code: 'forbidden_not_admin',
          });
          return;
        }
        if (resolved.reason === 'missing_token') {
          res.status(401).json({
            error:
              'Vui lòng đăng nhập bằng Email và Mật khẩu Quản trị viên để thực hiện thao tác này.',
            code: 'auth_required',
          });
          return;
        }
        res.status(401).json({
          error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
          code: 'invalid_session',
        });
        return;
      }

      (
        req as express.Request & {
          adminName?: string;
          adminEmail?: string;
          adminUserId?: string;
        }
      ).adminName = resolved.displayName;
      (
        req as express.Request & {
          adminName?: string;
          adminEmail?: string;
          adminUserId?: string;
        }
      ).adminEmail = resolved.email;
      (
        req as express.Request & {
          adminName?: string;
          adminEmail?: string;
          adminUserId?: string;
        }
      ).adminUserId = resolved.userId;

      next();
    } catch (err) {
      next(err);
    }
  };

  // ============================================================================
  // HEALTH & AUTH (EMAIL + PASSWORD VIA SUPABASE OR ENV/FIRST-RUN CLAIM)
  // ============================================================================
  app.get('/api/health', async (_req, res, next) => {
    try {
      const geminiKey = process.env.GEMINI_API_KEY?.trim();
      const sbReady = await isSupabaseSchemaReady();
      res.json({
        ok: true,
        storageMode: sbReady ? 'supabase' : 'local',
        geminiConfigured: Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY'),
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/auth/status', async (req, res, next) => {
    try {
      const envEmail = process.env.ADMIN_EMAIL?.trim();
      const envPass = process.env.ADMIN_PASSCODE?.trim();
      const envConfigured = Boolean(envEmail && envPass);

      const supabaseAuthEnabled = authProvider.isSupabaseAuthConfigured();

      let hasClaimedAdmin = false;
      if (!supabaseAuthEnabled && !envConfigured) {
        try {
          const record = await getAdminAuthRecord();
          hasClaimedAdmin = Boolean(record.email && record.passwordHash);
        } catch {
          hasClaimedAdmin = false;
        }
      }

      const extracted = extractTokenFromRequest(req);
      let resolved = await authenticateAdminRequest(req);
      if (
        !resolved.ok &&
        resolved.reason !== 'forbidden_not_admin' &&
        extracted.source !== 'header'
      ) {
        const refreshed = await tryRefreshFromCookie(req, res);
        if (refreshed) {
          resolved = refreshed;
        }
      }

      res.status(200).json({
        supabaseAuthEnabled,
        envConfigured,
        hasClaimedAdmin,
        isAuthenticated: resolved.ok,
        adminName: resolved.ok ? resolved.displayName : undefined,
        adminEmail: resolved.ok ? resolved.email : undefined,
        forbiddenReason:
          !resolved.ok && resolved.reason === 'forbidden_not_admin'
            ? 'forbidden_not_admin'
            : undefined,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/setup', async (req, res, next) => {
    try {
      if (authProvider.isSupabaseAuthConfigured() || (await isSupabaseSchemaReady())) {
        res.status(403).json({
          error:
            'Hệ thống đang dùng Supabase Auth. Vui lòng tạo tài khoản Quản trị viên trên Supabase (Authentication + bảng admin_profiles) và đăng nhập.',
        });
        return;
      }

      const envEmail = process.env.ADMIN_EMAIL?.trim();
      const envPass = process.env.ADMIN_PASSCODE?.trim();
      if (envEmail && envPass) {
        res.status(403).json({
          error: 'Tài khoản Quản trị đã được cấu hình qua biến môi trường. Vui lòng đăng nhập.',
        });
        return;
      }

      const existing = await getAdminAuthRecord();
      if (existing.email && existing.passwordHash) {
        res.status(409).json({
          error:
            'Tài khoản Quản trị đã được thiết lập trước đó. Vui lòng đăng nhập bằng Email và Mật khẩu.',
        });
        return;
      }

      const emailRaw = typeof req.body?.email === 'string' ? req.body.email : '';
      const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
      const email = normalizeEmail(emailRaw);

      if (!isValidEmailFormat(email)) {
        res.status(400).json({ error: 'Vui lòng nhập địa chỉ Email Quản trị hợp lệ.' });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({ error: 'Mật khẩu Quản trị phải có ít nhất 6 ký tự.' });
        return;
      }

      const hash = hashPassword(password);
      await setAdminCredentials(email, hash, 'Quản trị viên 10B4');
      const token = signAdminToken('Quản trị viên 10B4', email);
      const refreshToken = signLocalRefreshToken('Quản trị viên 10B4', email);
      setAdminAuthCookies(req, res, { accessToken: token, refreshToken });
      res.status(201).json({ token, adminName: 'Quản trị viên 10B4', adminEmail: email });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const emailRaw = typeof req.body?.email === 'string' ? req.body.email : '';
      const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
      const email = normalizeEmail(emailRaw);

      if (!isValidEmailFormat(email) || !password) {
        res.status(400).json({ error: 'Vui lòng nhập đầy đủ Email và Mật khẩu Quản trị.' });
        return;
      }

      // 1. Ưu tiên xác thực qua Supabase Auth + kiểm tra allowlist public.admin_profiles
      const sbResult = await authProvider.verifySupabaseAdminLogin(email, password);
      if (sbResult.status === 'ok') {
        setAdminAuthCookies(req, res, {
          accessToken: sbResult.accessToken,
          refreshToken: sbResult.refreshToken,
        });
        res.json({
          token: sbResult.accessToken,
          adminName: sbResult.displayName,
          adminEmail: sbResult.email,
        });
        return;
      }
      if (sbResult.status === 'forbidden_not_admin') {
        clearAdminAuthCookies(req, res);
        res.status(403).json({
          error:
            'Tài khoản này không có quyền Quản trị viên (chưa được khai báo trong bảng admin_profiles trên Supabase).',
          code: 'forbidden_not_admin',
        });
        return;
      }

      // 2. Nếu có cấu hình ADMIN_EMAIL + ADMIN_PASSCODE trong biến môi trường server
      const envEmail = process.env.ADMIN_EMAIL?.trim();
      const envPass = process.env.ADMIN_PASSCODE?.trim();
      if (envEmail && envPass) {
        const emailOk = verifyTimingSafeEqual(email, normalizeEmail(envEmail));
        const passOk = verifyTimingSafeEqual(password, envPass);
        if (!emailOk || !passOk) {
          res.status(401).json({ error: 'Email hoặc mật khẩu Quản trị chưa đúng.' });
          return;
        }
        const token = signAdminToken('Quản trị viên 10B4', email);
        const refreshToken = signLocalRefreshToken('Quản trị viên 10B4', email);
        setAdminAuthCookies(req, res, { accessToken: token, refreshToken });
        res.json({ token, adminName: 'Quản trị viên 10B4', adminEmail: email });
        return;
      }

      // Nếu Supabase đã bật nhưng sai thông tin và không có env fallback -> từ chối
      if (sbResult.status === 'invalid_credentials') {
        res.status(401).json({ error: 'Email hoặc mật khẩu Quản trị trên Supabase chưa đúng.' });
        return;
      }

      // 3. Chế độ xem trước cục bộ (chỉ 1 tài khoản QTV được thiết lập lần đầu)
      const record = await getAdminAuthRecord();
      if (!record.email || !record.passwordHash) {
        res.status(400).json({ error: 'Chưa thiết lập Email và Mật khẩu Quản trị lần đầu.' });
        return;
      }

      const emailMatches = verifyTimingSafeEqual(email, normalizeEmail(record.email));
      const passMatches = verifyPassword(password, record.passwordHash);
      if (!emailMatches || !passMatches) {
        res.status(401).json({ error: 'Email hoặc mật khẩu Quản trị chưa đúng.' });
        return;
      }

      const displayName = record.displayName || 'Quản trị viên 10B4';
      const token = signAdminToken(displayName, record.email);
      const refreshToken = signLocalRefreshToken(displayName, record.email);
      setAdminAuthCookies(req, res, { accessToken: token, refreshToken });
      res.json({
        token,
        adminName: displayName,
        adminEmail: record.email,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/refresh', async (req, res, next) => {
    try {
      if (!isCookieCsrfValid(req)) {
        res.status(401).json({
          error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
          code: 'invalid_session',
        });
        return;
      }

      const cookies = parseCookies(req);
      const bodyRefresh =
        typeof req.body?.refreshToken === 'string' ? req.body.refreshToken.trim() : '';
      const refreshToken = bodyRefresh || cookies[ADMIN_REFRESH_COOKIE]?.trim() || '';

      if (!refreshToken || isTokenRevoked(refreshToken)) {
        clearAdminAuthCookies(req, res);
        res.status(401).json({
          error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
          code: 'invalid_session',
        });
        return;
      }

      if (authProvider.isSupabaseAuthConfigured()) {
        const refreshed = await authProvider.refreshSupabaseAdminSession(refreshToken);
        if (refreshed.status === 'ok') {
          setAdminAuthCookies(req, res, {
            accessToken: refreshed.accessToken,
            refreshToken: refreshed.refreshToken || refreshToken,
          });
          res.json({
            token: refreshed.accessToken,
            adminName: refreshed.displayName,
            adminEmail: refreshed.email,
          });
          return;
        }
        clearAdminAuthCookies(req, res);
        if (refreshed.status === 'forbidden_not_admin') {
          res.status(403).json({
            error:
              'Tài khoản này không có quyền Quản trị viên (chưa được khai báo trong bảng admin_profiles trên Supabase).',
            code: 'forbidden_not_admin',
          });
          return;
        }
        res.status(401).json({
          error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
          code: 'invalid_session',
        });
        return;
      }

      const localRefresh = verifyLocalRefreshToken(refreshToken);
      if (!localRefresh.valid) {
        clearAdminAuthCookies(req, res);
        res.status(401).json({
          error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
          code: 'invalid_session',
        });
        return;
      }

      const newAccess = signAdminToken(
        localRefresh.name || 'Quản trị viên 10B4',
        localRefresh.email || ''
      );
      const newRefresh = signLocalRefreshToken(
        localRefresh.name || 'Quản trị viên 10B4',
        localRefresh.email || ''
      );
      setAdminAuthCookies(req, res, {
        accessToken: newAccess,
        refreshToken: newRefresh,
      });
      res.json({
        token: newAccess,
        adminName: localRefresh.name || 'Quản trị viên 10B4',
        adminEmail: localRefresh.email || '',
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/logout', async (req, res, next) => {
    try {
      const extracted = extractTokenFromRequest(req);
      const cookies = parseCookies(req);
      const cookieAccess = cookies[ADMIN_ACCESS_COOKIE]?.trim();
      const cookieRefresh = cookies[ADMIN_REFRESH_COOKIE]?.trim();

      const tokensToRevoke = [extracted.token, cookieAccess, cookieRefresh].filter(
        (t): t is string => Boolean(t && t.trim())
      );

      for (const tok of tokensToRevoke) {
        revokeAdminToken(tok);
        if (isJwtFormat(tok) && authProvider.isSupabaseAuthConfigured()) {
          await authProvider.revokeSupabaseAdminSession(tok);
        }
      }

      clearAdminAuthCookies(req, res);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // BOOTSTRAP DATA
  // ============================================================================
  app.get('/api/bootstrap', async (req, res, next) => {
    try {
      const auth = await authenticateAdminRequest(req);
      const isAdmin = auth.ok;
      const [subjects, topics, documents, questions, musicTracks] = await Promise.all([
        listSubjects(),
        listTopics(),
        listDocuments(isAdmin),
        listQuestions(isAdmin),
        listMusicTracks(),
      ]);

      const [sbReady] = await Promise.all([isSupabaseSchemaReady()]);
      const geminiKey = process.env.GEMINI_API_KEY?.trim();
      res.json({
        subjects,
        topics,
        documents,
        questions,
        musicTracks,
        storageMode: sbReady ? 'supabase' : 'local',
        geminiConfigured: Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY'),
        questionBankLimit: MAX_QUESTION_BANK_SIZE,
        questionTotalCount: questions.length,
        ...(isAdmin ? { aiBudget: getAiBudgetStatus() } : {}),
      });
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // AI FREE-TIER BUDGET & PAUSE CONTROL (ADMIN ONLY)
  // ============================================================================
  app.get('/api/ai/budget', requireAdmin, (_req, res) => {
    res.json(getAiBudgetStatus());
  });

  app.post('/api/ai/budget/control', requireAdmin, (req, res) => {
    const pausedByAdmin =
      typeof req.body?.pausedByAdmin === 'boolean' ? req.body.pausedByAdmin : undefined;
    const clearCooldown = Boolean(req.body?.clearCooldown);

    saveAiBudgetPersistedState((prev) => ({
      ...prev,
      pausedByAdmin: pausedByAdmin !== undefined ? pausedByAdmin : prev.pausedByAdmin,
      quotaExhausted: clearCooldown ? false : prev.quotaExhausted,
      quotaPausedReason: clearCooldown ? undefined : prev.quotaPausedReason,
      quotaCooldownUntil: clearCooldown ? undefined : prev.quotaCooldownUntil,
    }));

    res.json(getAiBudgetStatus());
  });

  // ============================================================================
  // SUBJECTS & TOPICS (ADMIN ONLY FOR MUTATIONS)
  // ============================================================================
  app.post('/api/subjects', requireAdmin, async (req, res, next) => {
    try {
      const name = String(req.body?.name ?? '').trim();
      const rawCode = String(req.body?.code ?? '').trim();
      if (!name) {
        res.status(400).json({ error: 'Vui lòng nhập tên môn học.' });
        return;
      }
      const existing = await listSubjects();
      const subject: Subject = {
        id: `sub-${Date.now()}`,
        name,
        code: (rawCode || buildSubjectCode(name)).toUpperCase(),
        teacher: req.body?.teacher ? String(req.body.teacher).trim() : undefined,
        description: String(req.body?.description ?? '').trim(),
        accentColor: String(req.body?.accentColor ?? 'blue'),
        orderIndex: existing.length + 1,
        createdAt: new Date().toISOString(),
      };
      res.status(201).json(await upsertSubject(subject));
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/subjects/:id', requireAdmin, async (req, res, next) => {
    try {
      const id = String(req.params.id);
      const subjects = await listSubjects();
      const found = subjects.find((s) => s.id === id);
      if (!found) {
        res.status(404).json({ error: 'Không tìm thấy môn học.' });
        return;
      }
      const updated: Subject = {
        ...found,
        name: String(req.body?.name ?? found.name).trim() || found.name,
        code: String(req.body?.code ?? found.code).trim().toUpperCase() || found.code,
        teacher: req.body?.teacher !== undefined ? String(req.body.teacher).trim() : found.teacher,
        description: req.body?.description !== undefined ? String(req.body.description).trim() : found.description,
        accentColor: String(req.body?.accentColor ?? found.accentColor),
      };
      res.json(await upsertSubject(updated));
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/subjects/:id', requireAdmin, async (req, res, next) => {
    try {
      await deleteSubjectById(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/topics', requireAdmin, async (req, res, next) => {
    try {
      const title = String(req.body?.title ?? '').trim();
      const subject = await resolveOrCreateSubject({
        subjectId: req.body?.subjectId ? String(req.body.subjectId) : undefined,
        subjectName: req.body?.subjectName ? String(req.body.subjectName) : undefined,
      });
      if (!subject || !title) {
        res.status(400).json({ error: 'Vui lòng nhập tên môn học và tên chương/chủ đề.' });
        return;
      }
      const current = await listTopics(subject.id);
      const topic: Topic = {
        id: `top-${Date.now()}`,
        subjectId: subject.id,
        title,
        description: String(req.body?.description ?? '').trim(),
        orderIndex: current.length + 1,
        createdAt: new Date().toISOString(),
      };
      res.status(201).json(await upsertTopic(topic));
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/topics/:id', requireAdmin, async (req, res, next) => {
    try {
      await deleteTopicById(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // DOCUMENTS UPLOAD + ZERO-AI ALGORITHMIC EXTRACTION + AUDIT + PUBLISH
  // ============================================================================
  async function processDocumentAlgorithmically(
    docRecord: StudyDocument,
    _subjectName: string,
    _topicTitle: string | undefined,
    buffer: Buffer
  ): Promise<StudyDocument> {
    const startedAt = Date.now();
    const contentHash = computeContentHash(buffer);
    const parsedPayload = await parseStudyDocumentBuffer(
      buffer,
      docRecord.fileName,
      docRecord.mimeType
    );

    let workingDoc: StudyDocument = {
      ...docRecord,
      contentHash,
    };

    if (parsedPayload.kind === 'annotated_text' && parsedPayload.annotatedText !== undefined) {
      const inventory = scanSourceQuestionInventory(parsedPayload.annotatedText);
      const rawDrafts = parseQuestionsDeterministically(
        parsedPayload.annotatedText,
        'Trang 1',
        inventory.answerKeyByNumber,
        workingDoc.fileName
      );
      const verified = crossVerifyDraftItems(
        rawDrafts,
        inventory.blocksByScopedKey,
        inventory.answerKeyByScopedKey,
        workingDoc.fileName,
        inventory.answerKeyByPageKey,
        inventory.answerKeyByTypeKey
      );
      const finalDrafts = deduplicateAndOrderDraftItems(verified);
      const durationMs = Date.now() - startedAt;
      recordZeroCostLocalOperation(1);

      const report = auditExtractionBatch(finalDrafts, inventory.expectedSourceCount, {
        scanPagesPendingOcr: parsedPayload.scanPagesPendingOcr,
        processingDurationMs: durationMs,
        engineMode: 'algorithmic_zero_ai',
        contentHash,
      });

      const scanSuffix =
        parsedPayload.scanPagesPendingOcr && parsedPayload.scanPagesPendingOcr.length > 0
          ? ` · Có ${parsedPayload.scanPagesPendingOcr.length} trang scan chưa có lớp chữ`
          : '';

      workingDoc = {
        ...workingDoc,
        draftQuestions: finalDrafts,
        integrityReport: report,
        extractionSummary: `Trích xuất thuật toán 0đ trong ${durationMs}ms · ${finalDrafts.length}${
          inventory.expectedSourceCount > 0 ? `/${inventory.expectedSourceCount}` : ''
        } câu (${report.statusCounts.needs_review + report.statusCounts.unanswered} câu cần kiểm tra)${scanSuffix}`,
        extractionProgress: {
          totalChunks: 1,
          completedChunks: 1,
          isComplete: true,
          expectedSourceCount: inventory.expectedSourceCount,
        },
      };
      await upsertDocument(workingDoc);
      return workingDoc;
    }

    // Ảnh chụp hoặc PDF scan 100% không có lớp văn bản: KHÔNG tự động đốt quota AI khi upload
    const durationMs = Date.now() - startedAt;
    const scanPages = parsedPayload.scanPagesPendingOcr || [1];
    const emptyReport = auditExtractionBatch([], 0, {
      scanPagesPendingOcr: scanPages,
      processingDurationMs: durationMs,
      engineMode: 'algorithmic_zero_ai',
      contentHash,
    });

    workingDoc = {
      ...workingDoc,
      draftQuestions: [],
      integrityReport: emptyReport,
      extractionSummary: `${parsedPayload.notes} Đã lưu tệp an toàn (0 lượt AI). Bấm "Dùng AI OCR trang scan" nếu muốn nhận diện tự động.`,
      extractionProgress: {
        totalChunks: 1,
        completedChunks: 1,
        isComplete: true,
        expectedSourceCount: 0,
      },
    };
    await upsertDocument(workingDoc);
    return workingDoc;
  }

  app.post('/api/documents/extract', requireAdmin, docUpload.single('file'), async (req, res, next) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Vui lòng chọn tệp đề cương để tải lên.' });
        return;
      }

      const subject = await resolveOrCreateSubject({
        subjectId: req.body?.subjectId ? String(req.body.subjectId) : undefined,
        subjectName: req.body?.subjectName ? String(req.body.subjectName) : undefined,
      });
      if (!subject) {
        res.status(400).json({ error: 'Vui lòng nhập tên môn học trước khi tải tài liệu.' });
        return;
      }

      const topic = await resolveOrCreateTopic({
        subjectId: subject.id,
        topicId: req.body?.topicId ? String(req.body.topicId) : undefined,
        topicTitle: req.body?.topicTitle ? String(req.body.topicTitle) : undefined,
      });

      const title = String(req.body?.title ?? '').trim() || file.originalname;
      const editionLabel = String(req.body?.editionLabel ?? '').trim() || 'Đề cương ôn tập';
      const contentHash = computeContentHash(file.buffer);

      // Kiểm tra trùng tệp theo SHA-256 hash để cảnh báo nhẹ trong summary nhưng vẫn cho phép xử lý idempotent
      const existingDocs = await listDocuments(true);
      const duplicateDoc = existingDocs.find(
        (d) => d.subjectId === subject.id && d.contentHash === contentHash
      );

      const safeName = sanitizeFileName(file.originalname);
      const fileUrl = await saveUploadedBinary(
        file.buffer,
        'uploads',
        safeName,
        file.mimetype || 'application/octet-stream'
      );

      const initialDoc: StudyDocument = {
        id: `doc-${Date.now()}`,
        subjectId: subject.id,
        topicId: topic?.id,
        title,
        editionLabel,
        fileName: file.originalname,
        mimeType: file.mimetype || 'application/octet-stream',
        fileSize: file.size,
        fileUrl,
        contentHash,
        status: 'draft',
        draftQuestions: [],
        uploadedAt: new Date().toISOString(),
      };
      await upsertDocument(initialDoc);

      const processedDoc = await processDocumentAlgorithmically(
        initialDoc,
        subject.name,
        topic?.title,
        file.buffer
      );

      if (duplicateDoc && processedDoc.extractionSummary) {
        processedDoc.extractionSummary += ` · Lưu ý: nội dung tệp trùng hash với "${duplicateDoc.title}".`;
        await upsertDocument(processedDoc);
      }

      res.status(201).json({
        document: processedDoc,
        summary: processedDoc.extractionSummary || '',
        draftQuestions: processedDoc.draftQuestions || [],
        extractionProgress: processedDoc.extractionProgress,
        integrityReport: processedDoc.integrityReport,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/documents/:id/extract-next', requireAdmin, async (req, res, next) => {
    try {
      const docId = String(req.params.id);
      const docs = await listDocuments(true);
      const doc = docs.find((d) => d.id === docId);
      if (!doc) {
        res.status(404).json({ error: 'Không tìm thấy tài liệu đề cương.' });
        return;
      }

      const [subjects, topics] = await Promise.all([listSubjects(), listTopics(doc.subjectId)]);
      const subject = subjects.find((s) => s.id === doc.subjectId);
      const topic = doc.topicId ? topics.find((t) => t.id === doc.topicId) : undefined;
      const buffer = await readUploadedDocumentBinary(doc.fileUrl);

      const processedDoc = await processDocumentAlgorithmically(
        doc,
        subject?.name || 'Môn học',
        topic?.title,
        buffer
      );

      res.json({
        document: processedDoc,
        summary: processedDoc.extractionSummary || '',
        draftQuestions: processedDoc.draftQuestions || [],
        extractionProgress: processedDoc.extractionProgress,
        integrityReport: processedDoc.integrityReport,
      });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/documents/:id/draft', requireAdmin, async (req, res, next) => {
    try {
      const docId = String(req.params.id);
      const docs = await listDocuments(true);
      const doc = docs.find((d) => d.id === docId);
      if (!doc) {
        res.status(404).json({ error: 'Không tìm thấy bản nháp đề cương.' });
        return;
      }

      const prevById = new Map((doc.draftQuestions || []).map((q) => [q.tempId, q]));
      const adminActor = (req as express.Request & { adminEmail?: string }).adminEmail || 'Quản trị viên';
      const now = new Date().toISOString();

      const incoming = (Array.isArray(req.body?.questions)
        ? (req.body.questions as ExtractionDraftItem[])
        : []
      ).map((item) => {
        const prev = prevById.get(item.tempId);
        const history = Array.isArray(item.revisionHistory) ? [...item.revisionHistory] : [];
        if (prev && prev.correctOption !== item.correctOption) {
          history.push({
            at: now,
            actor: adminActor,
            action: 'admin_edit_answer',
            previousAnswer: prev.correctOption ?? undefined,
            newAnswer: item.correctOption ?? undefined,
            note: prev.teacherOriginalAnswer
              ? `Giữ nguyên dấu gốc: ${prev.teacherOriginalAnswer}`
              : undefined,
          });
        }
        return {
          ...item,
          teacherOriginalAnswer: prev?.teacherOriginalAnswer ?? item.teacherOriginalAnswer ?? null,
          revisionHistory: history.length > 0 ? history : undefined,
          explanation:
            item.explanation ||
            buildAlgorithmicBaselineExplanation(item, doc.fileName),
        };
      });

      const expected = doc.integrityReport?.expectedSourceCount || 0;
      const report = auditExtractionBatch(incoming, expected, {
        scanPagesPendingOcr: doc.integrityReport?.scanPagesPendingOcr,
        processingDurationMs: doc.integrityReport?.processingDurationMs,
        engineMode: doc.integrityReport?.engineMode,
        contentHash: doc.contentHash,
      });

      const updated: StudyDocument = {
        ...doc,
        draftQuestions: incoming,
        integrityReport: report,
      };
      await upsertDocument(updated);

      res.json({
        document: updated,
        draftQuestions: incoming,
        integrityReport: report,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/documents/:id/reverify', requireAdmin, async (req, res, next) => {
    try {
      const docId = String(req.params.id);
      const docs = await listDocuments(true);
      const doc = docs.find((d) => d.id === docId);
      if (!doc) {
        res.status(404).json({ error: 'Không tìm thấy tài liệu đề cương.' });
        return;
      }

      const startedAt = Date.now();
      const buffer = await readUploadedDocumentBinary(doc.fileUrl);
      const parsedPayload = await parseStudyDocumentBuffer(buffer, doc.fileName, doc.mimeType);

      if (parsedPayload.kind !== 'annotated_text' || !parsedPayload.annotatedText) {
        const current = Array.isArray(doc.draftQuestions) ? doc.draftQuestions : [];
        const report = auditExtractionBatch(current, doc.integrityReport?.expectedSourceCount || 0, {
          scanPagesPendingOcr: parsedPayload.scanPagesPendingOcr,
          processingDurationMs: Date.now() - startedAt,
          engineMode: doc.integrityReport?.engineMode,
          contentHash: doc.contentHash,
        });
        res.json({
          document: doc,
          draftQuestions: current,
          integrityReport: report,
          matchedCount: current.filter((q) => !q.needsReview).length,
        });
        return;
      }

      const inventory = scanSourceQuestionInventory(parsedPayload.annotatedText);
      const baseItems =
        Array.isArray(doc.draftQuestions) && doc.draftQuestions.length > 0
          ? doc.draftQuestions
          : parseQuestionsDeterministically(
              parsedPayload.annotatedText,
              'Trang 1',
              inventory.answerKeyByNumber,
              doc.fileName
            );

      const verified = deduplicateAndOrderDraftItems(
        crossVerifyDraftItems(
          baseItems,
          inventory.blocksByScopedKey,
          inventory.answerKeyByScopedKey,
          doc.fileName,
          inventory.answerKeyByPageKey,
          inventory.answerKeyByTypeKey
        )
      );
      const report = auditExtractionBatch(verified, inventory.expectedSourceCount, {
        scanPagesPendingOcr: parsedPayload.scanPagesPendingOcr,
        processingDurationMs: Date.now() - startedAt,
        engineMode: 'algorithmic_zero_ai',
        contentHash: parsedPayload.contentHash || doc.contentHash,
      });

      const updated: StudyDocument = {
        ...doc,
        draftQuestions: verified,
        integrityReport: report,
        extractionSummary: `Đã quét lại thuật toán 0đ (${parsedPayload.notes}) · ${verified.length} câu, còn ${report.statusCounts.needs_review + report.statusCounts.unanswered} câu cần rà soát.`,
        extractionProgress: {
          totalChunks: 1,
          completedChunks: 1,
          isComplete: true,
          expectedSourceCount: inventory.expectedSourceCount,
        },
      };
      await upsertDocument(updated);

      res.json({
        document: updated,
        draftQuestions: verified,
        integrityReport: report,
        matchedCount: verified.filter((q) => !q.needsReview).length,
      });
    } catch (err) {
      next(err);
    }
  });

  // Hỗ trợ AI Free Tier THEO YÊU CẦU THỦ CÔNG của QTV (cho ảnh scan / trang scan hoặc câu chưa rõ/nghi vấn)
  app.post('/api/documents/:id/ai-assist', requireAdmin, async (req, res, next) => {
    try {
      const docId = String(req.params.id);
      const docs = await listDocuments(true);
      const doc = docs.find((d) => d.id === docId);
      if (!doc) {
        res.status(404).json({ error: 'Không tìm thấy tài liệu đề cương.' });
        return;
      }

      const [subjects, topics] = await Promise.all([listSubjects(), listTopics(doc.subjectId)]);
      const subject = subjects.find((s) => s.id === doc.subjectId);
      const topic = doc.topicId ? topics.find((t) => t.id === doc.topicId) : undefined;
      const mode = String(req.body?.mode || 'auto');

      const existingDrafts = Array.isArray(doc.draftQuestions) ? [...doc.draftQuestions] : [];

      // Case 1: Scan OCR bằng AI Free Tier — lưu tiến độ SAU MỖI PHẦN để khi gặp 429/timeout vẫn giữ nguyên trang đã đọc
      if (mode === 'ocr_scan' || (existingDrafts.length === 0 && doc.integrityReport?.scanPagesPendingOcr?.length)) {
        const buffer = await readUploadedDocumentBinary(doc.fileUrl);
        const scanPages = Array.isArray(doc.integrityReport?.scanPagesPendingOcr)
          ? [...doc.integrityReport.scanPagesPendingOcr]
          : undefined;

        const allChunks =
          doc.mimeType === 'application/pdf'
            ? (await splitPdfBufferIntoChunks(buffer, 3, scanPages)).chunks
            : [
                {
                  index: 0,
                  label: 'Ảnh gốc',
                  startPage: 1,
                  endPage: 1,
                  base64Data: buffer.toString('base64'),
                  mimeType: doc.mimeType || 'image/jpeg',
                },
              ];

        const batchChunks = allChunks.slice(0, 4);
        const totalChunks =
          doc.extractionProgress?.totalChunks && doc.extractionProgress.totalChunks >= allChunks.length
            ? doc.extractionProgress.totalChunks
            : allChunks.length;
        const baseCompleted = Math.max(0, totalChunks - allChunks.length);

        let collected: ExtractionDraftItem[] = [...existingDrafts];
        let remainingScanPages = scanPages ? [...scanPages] : [];
        let completedThisRun = 0;
        let partialError: string | undefined;

        for (const chunk of batchChunks) {
          try {
            const result = await extractBinaryChunkAdaptively(chunk, {
              subjectName: subject?.name || 'Môn học',
              topicTitle: topic?.title,
              fileName: doc.fileName,
              totalChunks,
            });
            const annotatedItems = result.items.map((item) => ({
              ...item,
              teacherOriginalAnswer:
                item.correctOption ??
                (item.acceptedAnswers?.length ? item.acceptedAnswers[0] : null),
              explanation: buildAlgorithmicBaselineExplanation(item, doc.fileName),
            }));
            collected = deduplicateAndOrderDraftItems([...collected, ...annotatedItems]);
            completedThisRun += 1;
            if (remainingScanPages.length > 0) {
              remainingScanPages = remainingScanPages.filter(
                (p) => p < chunk.startPage || p > chunk.endPage
              );
            }

            const interimReport = auditExtractionBatch(
              collected,
              Math.max(doc.integrityReport?.expectedSourceCount || 0, collected.length),
              {
                scanPagesPendingOcr: remainingScanPages,
                engineMode: 'hybrid_ai_assisted',
                contentHash: doc.contentHash,
              }
            );
            const completedTotal = Math.min(totalChunks, baseCompleted + completedThisRun);
            const interimDoc: StudyDocument = {
              ...doc,
              draftQuestions: collected,
              integrityReport: interimReport,
              extractionSummary:
                remainingScanPages.length > 0
                  ? `AI OCR Free Tier đã đọc ${collected.length} câu · còn ${remainingScanPages.length} trang scan chưa đọc.`
                  : `AI OCR Free Tier đã đọc hoàn tất từ trang scan · Tổng ${collected.length} câu.`,
              extractionProgress: {
                totalChunks,
                completedChunks: completedTotal,
                isComplete: remainingScanPages.length === 0 && allChunks.length <= batchChunks.length,
                expectedSourceCount: Math.max(doc.integrityReport?.expectedSourceCount || 0, collected.length),
                lastError: result.warning,
              },
            };
            await upsertDocument(interimDoc);
          } catch (chunkErr) {
            partialError =
              chunkErr instanceof Error
                ? chunkErr.message
                : 'AI OCR bị gián đoạn tạm thời ở trang hiện tại.';
            const interimReport = auditExtractionBatch(
              collected,
              Math.max(doc.integrityReport?.expectedSourceCount || 0, collected.length),
              {
                scanPagesPendingOcr: remainingScanPages,
                engineMode: 'hybrid_ai_assisted',
                contentHash: doc.contentHash,
              }
            );
            const completedTotal = Math.min(totalChunks, baseCompleted + completedThisRun);
            const pausedDoc: StudyDocument = {
              ...doc,
              draftQuestions: collected,
              integrityReport: interimReport,
              extractionSummary: `Đã lưu an toàn ${collected.length} câu trước khi tạm dừng OCR: ${partialError}`,
              extractionProgress: {
                totalChunks,
                completedChunks: completedTotal,
                isComplete: false,
                expectedSourceCount: Math.max(doc.integrityReport?.expectedSourceCount || 0, collected.length),
                lastError: partialError,
              },
            };
            await upsertDocument(pausedDoc);
            if (completedThisRun === 0 && collected.length === existingDrafts.length) {
              throw chunkErr;
            }
            res.json({
              document: pausedDoc,
              draftQuestions: collected,
              integrityReport: interimReport,
              proposedCount: collected.length,
              partialError,
            });
            return;
          }
        }

        const finalDocs = await listDocuments(true);
        const savedDoc = finalDocs.find((d) => d.id === doc.id) || doc;
        res.json({
          document: savedDoc,
          draftQuestions: collected,
          integrityReport: savedDoc.integrityReport,
          proposedCount: collected.length,
        });
        return;
      }

      // Case 2: Đề xuất đáp án tham khảo CHỈ cho tối đa 15 câu chưa xác định / nghi vấn (KHÔNG ghi đè dấu giáo viên hay tự xác nhận)
      const flagged = existingDrafts.filter(
        (d) => d.reviewStatus === 'unanswered' || d.reviewStatus === 'needs_review'
      );
      if (flagged.length === 0) {
        res.json({
          document: doc,
          draftQuestions: existingDrafts,
          integrityReport: doc.integrityReport,
          proposedCount: 0,
        });
        return;
      }

      const proposals = await proposeAnswersForFlaggedDraftsWithGemini(
        flagged,
        subject?.name || 'Lớp 10'
      );

      let proposedCount = 0;
      const updatedDrafts = existingDrafts.map((item) => {
        const prop = proposals.get(item.tempId);
        if (!prop) return item;
        proposedCount += 1;
        return {
          ...item,
          aiProposedAnswer: prop.proposedAnswer,
          aiProposedReason: prop.reason,
          answerOrigin:
            item.answerOrigin === 'official_doc' ? ('official_doc' as const) : ('ai_proposed' as const),
          markingEvidence: item.teacherOriginalAnswer
            ? `${item.markingEvidence || ''} · AI gợi ý tham khảo: ${prop.proposedAnswer} (${prop.reason})`
            : `AI Free Tier gợi ý tham khảo: ${prop.proposedAnswer} — ${prop.reason}`,
        };
      });

      const report = auditExtractionBatch(
        updatedDrafts,
        doc.integrityReport?.expectedSourceCount || 0,
        {
          scanPagesPendingOcr: doc.integrityReport?.scanPagesPendingOcr,
          processingDurationMs: doc.integrityReport?.processingDurationMs,
          engineMode: 'hybrid_ai_assisted',
          contentHash: doc.contentHash,
        }
      );

      const updated: StudyDocument = {
        ...doc,
        draftQuestions: updatedDrafts,
        integrityReport: report,
      };
      await upsertDocument(updated);
      res.json({
        document: updated,
        draftQuestions: updatedDrafts,
        integrityReport: report,
        proposedCount,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/documents/:id/publish', requireAdmin, async (req, res, next) => {
    try {
      const docId = String(req.params.id);
      const docs = await listDocuments(true);
      const doc = docs.find((d) => d.id === docId);
      if (!doc) {
        res.status(404).json({ error: 'Không tìm thấy tài liệu đề cương.' });
        return;
      }

      if (doc.extractionProgress && !doc.extractionProgress.isComplete) {
        res.status(400).json({
          error: `Tài liệu mới trích xuất ${doc.extractionProgress.completedChunks}/${doc.extractionProgress.totalChunks} phần. Vui lòng tiếp tục trích xuất hết trước khi xuất bản.`,
        });
        return;
      }

      const incoming = Array.isArray(req.body?.questions)
        ? (req.body.questions as ExtractionDraftItem[])
        : doc.draftQuestions || [];

      const expected = doc.integrityReport?.expectedSourceCount || 0;
      const allowMissingOverride = Boolean(req.body?.allowMissingOverride);
      const report = auditExtractionBatch(incoming, expected, {
        scanPagesPendingOcr: doc.integrityReport?.scanPagesPendingOcr,
        processingDurationMs: doc.integrityReport?.processingDurationMs,
        engineMode: doc.integrityReport?.engineMode,
        contentHash: doc.contentHash,
        allowMissingOverride,
      });

      if (!report.canPublish) {
        res.status(400).json({
          error: `Chưa đủ điều kiện xuất bản: ${report.blockingReasons.join(' ')}`,
          integrityReport: report,
        });
        return;
      }

      const topicId = req.body?.topicId ? String(req.body.topicId) : doc.topicId;
      const now = new Date().toISOString();
      const adminActor = (req as express.Request & { adminEmail?: string }).adminEmail || 'Quản trị viên';

      const savedQuestions: Question[] = incoming.map((item, idx) => {
        const type =
          item.type === 'true_false' || item.type === 'short_answer'
            ? item.type
            : 'multiple_choice';
        const baselineExplanation =
          item.explanation && typeof item.explanation === 'object'
            ? item.explanation
            : buildAlgorithmicBaselineExplanation(item, doc.fileName);

        return {
          id: `q-${Date.now()}-${idx}`,
          subjectId: doc.subjectId,
          topicId,
          documentId: doc.id,
          orderNumber: item.orderNumber,
          sortIndex: typeof item.sortIndex === 'number' ? item.sortIndex : idx,
          sectionIndex: item.sectionIndex,
          sectionTitle: item.sectionTitle,
          sharedContext: item.sharedContext,
          type,
          prompt: String(item.prompt ?? '').trim(),
          options: Array.isArray(item.options) ? item.options : undefined,
          correctOption:
            item.correctOption === 'A' ||
            item.correctOption === 'B' ||
            item.correctOption === 'C' ||
            item.correctOption === 'D' ||
            item.correctOption === 'E' ||
            item.correctOption === 'F'
              ? item.correctOption
              : null,
          statements: Array.isArray(item.statements) ? item.statements : undefined,
          acceptedAnswers: Array.isArray(item.acceptedAnswers)
            ? item.acceptedAnswers.map((a) => String(a).trim()).filter(Boolean)
            : undefined,
          numericTolerance:
            typeof item.numericTolerance === 'number' ? item.numericTolerance : undefined,
          sourceDocName: doc.fileName,
          sourcePage: item.sourcePage ? String(item.sourcePage) : 'Trang 1',
          sourceExcerpt: item.sourceExcerpt,
          markingEvidence: item.markingEvidence ? String(item.markingEvidence) : '',
          teacherOriginalAnswer: item.teacherOriginalAnswer ?? null,
          aiProposedAnswer: item.aiProposedAnswer ?? null,
          answerSource: item.answerSource,
          suspectedConflictReason: item.suspectedConflictReason,
          issueCategory: item.issueCategory,
          confirmedBy: item.confirmedBy || adminActor,
          revisionHistory: item.revisionHistory,
          reviewStatus: 'published',
          needsReview: false,
          published: true,
          explanation: baselineExplanation,
          createdAt: now,
          updatedAt: now,
        };
      });

      await upsertQuestionsBulk(savedQuestions);
      const updatedDoc: StudyDocument = {
        ...doc,
        topicId,
        status: 'published',
        draftQuestions: undefined,
        integrityReport: {
          ...report,
          statusCounts: {
            identified: 0,
            needs_review: 0,
            unanswered: 0,
            confirmed: 0,
            published: savedQuestions.length,
          },
        },
      };
      await upsertDocument(updatedDoc);

      res.json({ document: updatedDoc, questions: savedQuestions });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/documents/:id', requireAdmin, async (req, res, next) => {
    try {
      await deleteDocumentById(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // QUESTIONS CRUD (ADMIN ONLY)
  // ============================================================================
  app.post('/api/questions', requireAdmin, async (req, res, next) => {
    try {
      const b = req.body || {};
      const prompt = String(b.prompt ?? '').trim();
      const subject = await resolveOrCreateSubject({
        subjectId: b.subjectId ? String(b.subjectId) : undefined,
        subjectName: b.subjectName ? String(b.subjectName) : undefined,
      });
      if (!subject || !prompt) {
        res.status(400).json({ error: 'Tên môn học và nội dung câu hỏi là bắt buộc.' });
        return;
      }
      const topic = await resolveOrCreateTopic({
        subjectId: subject.id,
        topicId: b.topicId ? String(b.topicId) : undefined,
        topicTitle: b.topicTitle ? String(b.topicTitle) : undefined,
      });
      const now = new Date().toISOString();
      const q: Question = {
        id: `q-${Date.now()}`,
        subjectId: subject.id,
        topicId: topic?.id,
        documentId: b.documentId ? String(b.documentId) : undefined,
        type:
          b.type === 'true_false' || b.type === 'short_answer'
            ? b.type
            : 'multiple_choice',
        prompt,
        options: Array.isArray(b.options) ? b.options : undefined,
        correctOption: b.correctOption ?? null,
        statements: Array.isArray(b.statements) ? b.statements : undefined,
        acceptedAnswers: Array.isArray(b.acceptedAnswers) ? b.acceptedAnswers : undefined,
        numericTolerance:
          typeof b.numericTolerance === 'number' ? b.numericTolerance : undefined,
        sourceDocName: b.sourceDocName ? String(b.sourceDocName) : 'Biên soạn trực tiếp',
        sourcePage: b.sourcePage ? String(b.sourcePage) : 'Trang 1',
        markingEvidence: b.markingEvidence ? String(b.markingEvidence) : 'Quản trị viên xác nhận',
        needsReview: Boolean(b.needsReview),
        reviewReason: b.reviewReason ? String(b.reviewReason) : undefined,
        published: b.published !== false && !Boolean(b.needsReview),
        explanation: b.explanation,
        createdAt: now,
        updatedAt: now,
      };
      await upsertQuestionsBulk([q]);
      res.status(201).json(q);
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/questions/:id', requireAdmin, async (req, res, next) => {
    try {
      const id = String(req.params.id);
      const questions = await listQuestions(true);
      const existing = questions.find((q) => q.id === id);
      if (!existing) {
        res.status(404).json({ error: 'Không tìm thấy câu hỏi.' });
        return;
      }
      const b = req.body || {};
      const resolvedSubject =
        b.subjectName || b.subjectId
          ? await resolveOrCreateSubject({
              subjectId: b.subjectId ? String(b.subjectId) : existing.subjectId,
              subjectName: b.subjectName ? String(b.subjectName) : undefined,
            })
          : null;
      const targetSubjectId = resolvedSubject?.id || existing.subjectId;
      const resolvedTopic =
        b.topicTitle !== undefined || b.topicId !== undefined
          ? await resolveOrCreateTopic({
              subjectId: targetSubjectId,
              topicId: b.topicId ? String(b.topicId) : undefined,
              topicTitle: b.topicTitle ? String(b.topicTitle) : undefined,
            })
          : null;

      const { subjectName: _sn, topicTitle: _tt, ...rest } = b;
      const adminActor = (req as express.Request & { adminEmail?: string }).adminEmail || 'Quản trị viên';
      const now = new Date().toISOString();
      const history = Array.isArray(existing.revisionHistory) ? [...existing.revisionHistory] : [];
      if (b.correctOption !== undefined && b.correctOption !== existing.correctOption) {
        history.push({
          at: now,
          actor: adminActor,
          action: 'admin_update_question',
          previousAnswer: existing.correctOption ?? undefined,
          newAnswer: b.correctOption ?? undefined,
        });
      }
      const updated: Question = {
        ...existing,
        ...rest,
        id: existing.id,
        subjectId: targetSubjectId,
        topicId:
          b.topicTitle !== undefined || b.topicId !== undefined
            ? resolvedTopic?.id
            : existing.topicId,
        teacherOriginalAnswer: existing.teacherOriginalAnswer ?? rest.teacherOriginalAnswer ?? null,
        revisionHistory: history.length > 0 ? history : existing.revisionHistory,
        needsReview: b.needsReview !== undefined ? Boolean(b.needsReview) : false,
        published: b.published !== undefined ? Boolean(b.published) : !Boolean(b.needsReview),
        updatedAt: now,
      };
      await upsertQuestionsBulk([updated]);
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/questions/:id', requireAdmin, async (req, res, next) => {
    try {
      await deleteQuestionById(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // WRONG ANSWER AI EXPLANATION (CACHED FIRST + FREE TIER + 0-COST FALLBACK)
  // ============================================================================
  app.post('/api/ai/explain', async (req, res, next) => {
    try {
      const questionId = String(req.body?.questionId ?? '').trim();
      const studentAnswerText = String(req.body?.studentAnswerText ?? '').trim();
      const forceDeepAi = Boolean(req.body?.forceDeepAi);
      if (!questionId) {
        res.status(400).json({ error: 'Thiếu mã câu hỏi để giải thích.' });
        return;
      }

      const [questions, subjects] = await Promise.all([
        listQuestions(false),
        listSubjects(),
      ]);
      const q = questions.find((item) => item.id === questionId);
      if (!q) {
        res.status(404).json({ error: 'Không tìm thấy câu hỏi.' });
        return;
      }

      // Ưu tiên 1 (0 lượt API, < 5ms): tái sử dụng lời giải AI sâu hoặc lời giải thuật toán đã chuẩn bị sẵn
      if (q.explanation && q.explanation.recognitionCue && q.explanation.correctAnswerSummary) {
        const hasDeepAi = Boolean(q.explanation.whyWrong);
        if (!forceDeepAi || hasDeepAi) {
          recordCachedExplanationHit();
          res.json({
            ...q.explanation,
            encouragement: hasDeepAi
              ? 'Đọc lại lời giải chi tiết đã lưu sẵn cho câu hỏi này nhé!'
              : 'Đối chiếu nhanh theo đáp án chuẩn từ đề cương (0đ)!',
            cached: true,
          });
          return;
        }
      }

      const subject = subjects.find((s) => s.id === q.subjectId);

      // Nếu không bật forceDeepAi mà chưa có explanation -> tạo baseline 0đ tức thì
      if (!forceDeepAi) {
        const baseline = buildAlgorithmicBaselineExplanation(
          q,
          q.sourceDocName || `Đề cương ${subject?.name || '10B4'}`
        );
        if (baseline) {
          recordZeroCostLocalOperation(1);
          res.json({
            ...baseline,
            encouragement: 'Đối chiếu nhanh theo đáp án chuẩn từ đề cương (0đ)!',
            cached: true,
            zeroCostFallback: true,
          });
          return;
        }
      }

      let correctAnswerText = '';
      if (q.type === 'multiple_choice') {
        const opt = q.options?.find((o) => o.key === q.correctOption);
        correctAnswerText = opt ? `${opt.key}. ${opt.text}` : String(q.correctOption ?? '');
      } else if (q.type === 'true_false') {
        correctAnswerText = (q.statements || [])
          .map((s) => `${s.key}) ${s.isTrue ? 'Đúng' : 'Sai'} (${s.text})`)
          .join('; ');
      } else {
        correctAnswerText = (q.acceptedAnswers || []).join(' hoặc ');
      }

      const explanation = await generateWrongAnswerExplanationWithGemini({
        subjectName: subject?.name || 'Lớp 10',
        questionPrompt: q.prompt,
        questionType:
          q.type === 'multiple_choice'
            ? 'Trắc nghiệm ABCD'
            : q.type === 'true_false'
            ? 'Trắc nghiệm Đúng - Sai'
            : 'Trả lời ngắn',
        correctAnswerText,
        studentAnswerText: studentAnswerText || 'Chưa chọn đáp án',
        sourceDocName: q.sourceDocName,
        markingEvidence: q.markingEvidence,
        sourcePage: q.sourcePage,
      });

      // Lưu lời giải AI vào ngân hàng câu hỏi để các bạn sau xem lại hoàn toàn miễn phí (0 lượt gọi)
      if (!explanation.zeroCostFallback) {
        const { encouragement: _enc, cached: _c, zeroCostFallback: _z, ...cleanExplanation } =
          explanation;
        await upsertQuestionsBulk([
          {
            ...q,
            explanation: cleanExplanation,
            updatedAt: new Date().toISOString(),
          },
        ]).catch(() => {});
      }

      res.json(explanation);
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // STUDENT QUESTION REPORTS (AVAILABLE ON EVERY QUESTION)
  // ============================================================================
  app.post('/api/reports', async (req, res, next) => {
    try {
      const questionId = String(req.body?.questionId ?? '').trim();
      const description = String(req.body?.description ?? '').trim();
      const reporterName = String(req.body?.reporterName ?? 'Học sinh 10B4').trim() || 'Học sinh 10B4';
      const reasonCategory = req.body?.reasonCategory;
      const rawProfileKey = typeof req.body?.profileKey === 'string' ? sanitizeFileName(req.body.profileKey.trim()) : undefined;
      const rawDeviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
      const safeDeviceId = rawDeviceId && DEVICE_ID_REGEX.test(rawDeviceId) ? rawDeviceId : undefined;

      if (!questionId || !description) {
        res.status(400).json({ error: 'Vui lòng mô tả lỗi bạn phát hiện ở câu hỏi này.' });
        return;
      }

      const validCategories = new Set([
        'wrong_answer',
        'typo_content',
        'missing_options',
        'missing_image_formula',
        'other',
      ]);
      const category = validCategories.has(reasonCategory) ? reasonCategory : 'wrong_answer';

      const questions = await listQuestions(true);
      const q = questions.find((item) => item.id === questionId);
      if (!q) {
        res.status(404).json({ error: 'Không tìm thấy câu hỏi cần báo cáo.' });
        return;
      }

      const targetDocId = q.documentId || (typeof req.body?.documentId === 'string' ? req.body.documentId.trim() : undefined);
      let documentTitle: string | undefined;
      if (targetDocId) {
        const docs = await listDocuments(true);
        documentTitle = docs.find((d) => d.id === targetDocId)?.title;
      }

      const report: QuestionReport = {
        id: `rep-${Date.now()}`,
        questionId: q.id,
        subjectId: q.subjectId,
        documentId: targetDocId || undefined,
        documentTitle,
        questionPrompt: q.prompt,
        reporterName,
        profileKey: rawProfileKey || undefined,
        deviceId: safeDeviceId,
        reasonCategory: category,
        description,
        status: 'open',
        createdAt: new Date().toISOString(),
      };

      res.status(201).json(await upsertReport(report));
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/reports', requireAdmin, async (_req, res, next) => {
    try {
      res.json(await listReports());
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/reports/:id', requireAdmin, async (req, res, next) => {
    try {
      const id = String(req.params.id);
      const reports = await listReports();
      const existing = reports.find((r) => r.id === id);
      if (!existing) {
        res.status(404).json({ error: 'Không tìm thấy báo cáo.' });
        return;
      }
      const rawStatus = req.body?.status;
      if (rawStatus !== 'open' && rawStatus !== 'in_progress' && rawStatus !== 'resolved') {
        res.status(400).json({ error: 'Trạng thái báo cáo không hợp lệ.' });
        return;
      }
      const nextStatus = rawStatus;
      const updated: QuestionReport = {
        ...existing,
        status: nextStatus,
        adminNote:
          req.body?.adminNote !== undefined
            ? String(req.body.adminNote).trim() || undefined
            : existing.adminNote,
        resolvedAt: nextStatus === 'resolved' ? new Date().toISOString() : undefined,
      };
      res.json(await upsertReport(updated));
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // MUSIC PLAYLIST (ADMIN UPLOAD/DELETE, PUBLIC READ)
  // ============================================================================
  app.post('/api/music/upload', requireAdmin, audioUpload.single('file'), async (req, res, next) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Vui lòng chọn tệp âm thanh (MP3, WAV, OGG, M4A).' });
        return;
      }

      const title = String(req.body?.title ?? '').trim() || file.originalname.replace(/\.[^.]+$/, '');
      const artist = String(req.body?.artist ?? '10B4 Chill Studio').trim() || '10B4 Chill Studio';
      const safeName = sanitizeFileName(file.originalname);
      const audioUrl = await saveUploadedBinary(
        file.buffer,
        'music',
        safeName,
        file.mimetype || 'audio/mpeg'
      );

      const covers = [
        '/src/assets/images/cover_coastal_rain_1796996689448.jpg',
        '/src/assets/images/cover_midnight_desk_1796996690980.jpg',
        '/src/assets/images/cover_morning_breeze_1796996689755.jpg',
      ];
      const track: MusicTrack = {
        id: `track-${Date.now()}`,
        title,
        artist,
        coverUrl: covers[Math.floor(Math.random() * covers.length)],
        audioUrl,
        durationSec: Number(req.body?.durationSec) || 210,
        isBuiltIn: false,
        createdAt: new Date().toISOString(),
      };

      res.status(201).json(await upsertMusicTrack(track));
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/music/:id', requireAdmin, async (req, res, next) => {
    try {
      await deleteMusicTrackById(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // STUDENT PROGRESS SYNC
  // ============================================================================
  app.get('/api/progress/:profileKey', async (req, res, next) => {
    try {
      const key = sanitizeFileName(String(req.params.profileKey || 'default'));
      res.json(await getStudentProgress(key));
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/progress/:profileKey', async (req, res, next) => {
    try {
      const key = sanitizeFileName(String(req.params.profileKey || 'default'));
      const payload = req.body as StudentProgressState;
      if (!payload || typeof payload !== 'object') {
        res.status(400).json({ error: 'Dữ liệu tiến độ không hợp lệ.' });
        return;
      }
      const saved = await saveStudentProgress(key, {
        studentName: String(payload.studentName || 'Học sinh 10B4').slice(0, 80),
        statsByQuestion: payload.statsByQuestion || {},
        recentSessions: Array.isArray(payload.recentSessions) ? payload.recentSessions : [],
        notesByQuestion: payload.notesByQuestion || {},
        bookmarkedIds: Array.isArray(payload.bookmarkedIds) ? payload.bookmarkedIds : [],
        wrongRecords:
          payload.wrongRecords && typeof payload.wrongRecords === 'object' ? payload.wrongRecords : {},
        attemptLog: Array.isArray(payload.attemptLog) ? payload.attemptLog.slice(0, 10000) : [],
      });
      res.json(saved);
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // VISITOR DEVICE TRACKING (PUBLIC WRITE WITH VALIDATION + ADMIN-ONLY READ)
  // ============================================================================
  app.post('/api/device-visits/track', async (req, res, next) => {
    try {
      const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
      if (!DEVICE_ID_REGEX.test(deviceId)) {
        res.status(400).json({ error: 'Mã nhận diện thiết bị không hợp lệ.' });
        return;
      }

      const rawName = typeof req.body?.studentName === 'string' ? req.body.studentName.trim() : '';
      const studentName = rawName ? rawName.slice(0, 80) : undefined;
      const incrementVisit = req.body?.incrementVisit !== false;
      const uaSummary = parseUserAgentSummary(String(req.headers['user-agent'] || ''));

      const result = await upsertDeviceVisit({
        deviceId,
        studentName,
        deviceType: uaSummary.deviceType,
        browser: uaSummary.browser,
        os: uaSummary.os,
        incrementVisit,
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/admin/device-visits', requireAdmin, async (_req, res, next) => {
    try {
      res.json(await listDeviceVisits());
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // SAFE LOCAL FILE SERVING (PATH CONTAINMENT ENFORCED)
  // ============================================================================
  app.get('/api/files/:folder/:filename', (req, res) => {
    const folder = req.params.folder;
    const baseDir = folder === 'uploads' ? UPLOADS_DIR : folder === 'music' ? MUSIC_DIR : null;
    if (!baseDir) {
      res.status(404).json({ error: 'Thư mục không tồn tại.' });
      return;
    }

    const safeFile = path.basename(req.params.filename);
    const resolved = path.resolve(baseDir, safeFile);
    if (!resolved.startsWith(baseDir + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Không tìm thấy tệp.' });
      return;
    }

    res.sendFile(resolved);
  });

  // ============================================================================
  // GLOBAL ERROR HANDLER
  // ============================================================================
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[API Error]', err.message);
    res.status(500).json({ error: err.message || 'Đã xảy ra lỗi máy chủ.' });
  });

  return app;
}
