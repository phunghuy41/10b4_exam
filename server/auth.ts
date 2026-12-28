import crypto from 'node:crypto';
import type { Request, Response } from 'express';

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 giờ
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 ngày

export const ADMIN_ACCESS_COOKIE = '10b4_admin_token';
export const ADMIN_REFRESH_COOKIE = '10b4_admin_refresh';

// Khóa ký session token ổn định giữa các Serverless instance dựa trên biến môi trường
function getSessionSecret(): string {
  const explicit = process.env.SESSION_SECRET?.trim();
  if (explicit) return explicit;
  const seedMaterial = [
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
    process.env.SUPABASE_ANON_KEY?.trim(),
    process.env.ADMIN_EMAIL?.trim(),
    process.env.ADMIN_PASSCODE?.trim(),
    '10b4-hon-gai-session-fallback-v1',
  ]
    .filter(Boolean)
    .join('|');
  return crypto.createHash('sha256').update(seedMaterial).digest('hex');
}

// Tập lưu mã token/jti đã đăng xuất trên instance hiện tại
const revokedTokenHashes = new Set<string>();

function hashTokenForRevocation(token: string): string {
  return crypto.createHash('sha256').update(token.trim()).digest('hex');
}

export function revokeAdminToken(token?: string | null): void {
  if (!token || !token.trim()) return;
  revokedTokenHashes.add(hashTokenForRevocation(token));
  if (revokedTokenHashes.size > 5000) {
    const first = revokedTokenHashes.values().next().value;
    if (first) revokedTokenHashes.delete(first);
  }
}

export function isTokenRevoked(token?: string | null): boolean {
  if (!token || !token.trim()) return false;
  return revokedTokenHashes.has(hashTokenForRevocation(token));
}

export function clearRevokedTokensForTests(): void {
  revokedTokenHashes.clear();
}

export interface AdminAuthRecord {
  email?: string;
  passwordHash?: string; // dạng scrypt "<salt>:<hash>" khi thiết lập lần đầu ở chế độ cục bộ
  displayName?: string;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmailFormat(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export function verifyTimingSafeEqual(input: string, expected: string): boolean {
  const a = Buffer.from(input, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isJwtFormat(token: string): boolean {
  const parts = token.trim().split('.');
  return parts.length === 3 && parts.every((p) => p.length > 0);
}

export function signAdminToken(
  adminName = 'Quản trị viên 10B4',
  adminEmail = '',
  ttlMs = TOKEN_TTL_MS
): string {
  const payload = {
    role: 'admin',
    kind: 'access',
    name: adminName,
    email: adminEmail,
    exp: Date.now() + ttlMs,
    nonce: crypto.randomBytes(8).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function signLocalRefreshToken(
  adminName = 'Quản trị viên 10B4',
  adminEmail = ''
): string {
  const payload = {
    role: 'admin',
    kind: 'refresh',
    name: adminName,
    email: adminEmail,
    exp: Date.now() + REFRESH_TTL_MS,
    nonce: crypto.randomBytes(8).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAdminToken(token: string): {
  valid: boolean;
  name?: string;
  email?: string;
  exp?: number;
} {
  if (!token || isTokenRevoked(token)) return { valid: false };
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false };
  const [encoded, sig] = parts;
  if (!encoded || !sig) return { valid: false };

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false };
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (
      payload.role !== 'admin' ||
      (payload.kind && payload.kind !== 'access') ||
      typeof payload.exp !== 'number' ||
      payload.exp < Date.now()
    ) {
      return { valid: false };
    }
    return {
      valid: true,
      name: String(payload.name || 'Quản trị viên 10B4'),
      email: typeof payload.email === 'string' ? payload.email : undefined,
      exp: payload.exp,
    };
  } catch {
    return { valid: false };
  }
}

export function verifyLocalRefreshToken(token: string): {
  valid: boolean;
  name?: string;
  email?: string;
} {
  if (!token || isTokenRevoked(token)) return { valid: false };
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false };
  const [encoded, sig] = parts;
  if (!encoded || !sig) return { valid: false };

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false };
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (
      payload.role !== 'admin' ||
      payload.kind !== 'refresh' ||
      typeof payload.exp !== 'number' ||
      payload.exp < Date.now()
    ) {
      return { valid: false };
    }
    return {
      valid: true,
      name: String(payload.name || 'Quản trị viên 10B4'),
      email: typeof payload.email === 'string' ? payload.email : undefined,
    };
  } catch {
    return { valid: false };
  }
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (proto === 'https') return true;
  return Boolean(process.env.VERCEL === '1' || process.env.VERCEL_ENV);
}

function buildCookieString(
  name: string,
  value: string,
  maxAgeSec: number,
  https: boolean
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', `Max-Age=${maxAgeSec}`, 'HttpOnly'];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function setAdminAuthCookies(
  req: Request,
  res: Response,
  tokens: { accessToken: string; refreshToken?: string; accessMaxAgeSec?: number }
): void {
  const https = isHttpsRequest(req);
  const accessAge = tokens.accessMaxAgeSec ?? Math.floor(TOKEN_TTL_MS / 1000);
  const cookies = [buildCookieString(ADMIN_ACCESS_COOKIE, tokens.accessToken, accessAge, https)];
  if (tokens.refreshToken) {
    cookies.push(
      buildCookieString(ADMIN_REFRESH_COOKIE, tokens.refreshToken, Math.floor(REFRESH_TTL_MS / 1000), https)
    );
  }
  res.setHeader('Set-Cookie', cookies);
}

export function clearAdminAuthCookies(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  res.setHeader('Set-Cookie', [
    buildCookieString(ADMIN_ACCESS_COOKIE, '', 0, https),
    buildCookieString(ADMIN_REFRESH_COOKIE, '', 0, https),
  ]);
}

export function extractTokenFromRequest(req: Request): {
  source: 'header' | 'cookie' | 'none';
  token: string;
} {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.trim().length > 0) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    return {
      source: 'header',
      token: match ? match[1].trim() : '',
    };
  }
  const cookies = parseCookies(req);
  const cookieToken = cookies[ADMIN_ACCESS_COOKIE]?.trim();
  if (cookieToken) {
    return { source: 'cookie', token: cookieToken };
  }
  return { source: 'none', token: '' };
}

export function isCookieCsrfValid(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  if (req.get('x-10b4-client') === 'web') {
    return true;
  }
  const origin = req.get('origin') || req.get('referer');
  const host = req.get('host');
  if (!origin || !host) return false;
  try {
    const originHost = new URL(origin).host;
    return originHost === host;
  } catch {
    return false;
  }
}

export type AdminAuthResolution =
  | {
      ok: true;
      mode: 'supabase' | 'local';
      token: string;
      displayName: string;
      email: string;
      userId?: string;
    }
  | {
      ok: false;
      reason: 'missing_token' | 'invalid_token' | 'forbidden_not_admin';
    };

/**
 * Middleware bảo vệ API local fallback (được dùng bởi createApiApp hoặc test).
 */
export function requireAdmin(req: Request, res: Response, next: () => void): void {
  const { token } = extractTokenFromRequest(req);
  if (!token) {
    res.status(401).json({
      error: 'Vui lòng đăng nhập bằng Email và Mật khẩu Quản trị viên để thực hiện thao tác này.',
    });
    return;
  }

  const check = verifyAdminToken(token);
  if (!check.valid) {
    res.status(401).json({
      error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
    });
    return;
  }

  (req as Request & { adminName?: string; adminEmail?: string }).adminName = check.name;
  (req as Request & { adminName?: string; adminEmail?: string }).adminEmail = check.email;
  next();
}
