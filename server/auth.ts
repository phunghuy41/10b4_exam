import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

// Khóa ký session token: ưu tiên SESSION_SECRET từ môi trường, nếu không có dùng secret ngẫu nhiên trong bộ nhớ
const SESSION_SECRET = process.env.SESSION_SECRET?.trim();

if (!SESSION_SECRET) {
  throw new Error('SESSION_SECRET is not configured');
}

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 giờ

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

export function signAdminToken(
  adminName = 'Quản trị viên 10B4',
  adminEmail = ''
): string {
  const payload = {
    role: 'admin',
    name: adminName,
    email: adminEmail,
    exp: Date.now() + TOKEN_TTL_MS,
    nonce: crypto.randomBytes(8).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAdminToken(token: string): {
  valid: boolean;
  name?: string;
  email?: string;
} {
  if (!token || !token.includes('.')) return { valid: false };
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return { valid: false };

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false };
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (payload.role !== 'admin' || typeof payload.exp !== 'number' || payload.exp < Date.now()) {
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

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({
      error: 'Vui lòng đăng nhập bằng Email và Mật khẩu Quản trị viên để thực hiện thao tác này.',
    });
    return;
  }

  const check = verifyAdminToken(match[1].trim());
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
