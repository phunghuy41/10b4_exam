import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApiApp, type AdminAuthProvider } from './app.ts';
import { clearRevokedTokensForTests } from './auth.ts';

const DB_FILE = path.resolve(process.cwd(), 'data', 'db.json');
const UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads');

const hadDbBefore = fs.existsSync(DB_FILE);
const originalDbSnapshot = hadDbBefore ? fs.readFileSync(DB_FILE, 'utf8') : null;
const filesBefore = new Set(fs.existsSync(UPLOADS_DIR) ? fs.readdirSync(UPLOADS_DIR) : []);

after(() => {
  clearRevokedTokensForTests();
  if (hadDbBefore && originalDbSnapshot !== null) {
    fs.writeFileSync(DB_FILE, originalDbSnapshot, 'utf8');
  } else if (fs.existsSync(DB_FILE)) {
    fs.unlinkSync(DB_FILE);
  }
  if (fs.existsSync(UPLOADS_DIR)) {
    for (const file of fs.readdirSync(UPLOADS_DIR)) {
      if (!filesBefore.has(file)) {
        fs.unlinkSync(path.join(UPLOADS_DIR, file));
      }
    }
  }
});

interface MockSessionState {
  activeTokens: Map<string, { email: string; displayName: string; isAdmin: boolean; userId: string }>;
  refreshTokens: Map<string, { email: string; displayName: string; isAdmin: boolean; userId: string }>;
  revokedTokens: Set<string>;
  throwProfileError: boolean;
  seq: number;
}

function makeFakeJwt(tag: string): string {
  const hdr = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const pld = Buffer.from(JSON.stringify({ sub: tag, iat: Date.now() })).toString('base64url');
  const sig = Buffer.from(`sig_${tag}`).toString('base64url');
  return `${hdr}.${pld}.${sig}`;
}

function createMockSupabaseProvider(state: MockSessionState): AdminAuthProvider {
  return {
    isSupabaseAuthConfigured: () => true,
    verifySupabaseAdminLogin: async (email, password) => {
      const normalized = email.trim().toLowerCase();
      if (normalized === '10b4@gmail.com' && password === 'Secret10B4!') {
        state.seq += 1;
        const accessToken = makeFakeJwt(`admin_acc_${state.seq}`);
        const refreshToken = `sb_ref_${state.seq}`;
        const user = {
          email: '10b4@gmail.com',
          displayName: 'Quản trị viên 10B4',
          isAdmin: true,
          userId: 'uid-admin-10b4',
        };
        state.activeTokens.set(accessToken, user);
        state.refreshTokens.set(refreshToken, user);
        return {
          status: 'ok',
          accessToken,
          refreshToken,
          userId: user.userId,
          displayName: user.displayName,
          email: user.email,
        };
      }
      if (normalized === 'student@gmail.com' && password === 'Student123!') {
        return {
          status: 'forbidden_not_admin',
          email: normalized,
          userId: 'uid-student-1',
        };
      }
      return { status: 'invalid_credentials' };
    },
    verifySupabaseAccessToken: async (token) => {
      if (state.throwProfileError) {
        throw new Error('admin_profiles query timeout');
      }
      if (state.revokedTokens.has(token)) {
        return { status: 'invalid_token' };
      }
      const session = state.activeTokens.get(token);
      if (!session) {
        return { status: 'invalid_token' };
      }
      if (!session.isAdmin) {
        return { status: 'forbidden_not_admin' };
      }
      return {
        status: 'ok',
        userId: session.userId,
        displayName: session.displayName,
        email: session.email,
      };
    },
    refreshSupabaseAdminSession: async (refreshToken) => {
      if (state.throwProfileError) {
        throw new Error('admin_profiles query timeout');
      }
      const session = state.refreshTokens.get(refreshToken);
      if (!session || state.revokedTokens.has(refreshToken)) {
        return { status: 'invalid_credentials' };
      }
      if (!session.isAdmin) {
        return { status: 'forbidden_not_admin', userId: session.userId, email: session.email };
      }
      state.seq += 1;
      const newAccess = makeFakeJwt(`admin_rot_${state.seq}`);
      const newRefresh = `sb_ref_${state.seq}`;
      state.activeTokens.set(newAccess, session);
      state.refreshTokens.set(newRefresh, session);
      return {
        status: 'ok',
        accessToken: newAccess,
        refreshToken: newRefresh,
        userId: session.userId,
        displayName: session.displayName,
        email: session.email,
      };
    },
    revokeSupabaseAdminSession: async (token) => {
      state.revokedTokens.add(token);
      state.activeTokens.delete(token);
      state.refreshTokens.delete(token);
    },
  };
}

function parseSetCookieHeader(setCookieHeaders: string[]): Record<string, string> {
  const jar: Record<string, string> = {};
  for (const raw of setCookieHeaders) {
    const firstPart = raw.split(';')[0] || '';
    const eq = firstPart.indexOf('=');
    if (eq <= 0) continue;
    const k = firstPart.slice(0, eq).trim();
    const v = decodeURIComponent(firstPart.slice(eq + 1).trim());
    if (v) jar[k] = v;
    else delete jar[k];
  }
  return jar;
}

function toCookieHeader(jar: Record<string, string>): string {
  return Object.entries(jar)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('; ');
}

async function withTestServer(
  provider: AdminAuthProvider,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = createApiApp({ authProvider: provider });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

describe('Admin Auth & Session Persistence (Supabase Auth + admin_profiles + Cookies)', () => {
  let state: MockSessionState;
  let provider: AdminAuthProvider;

  beforeEach(() => {
    clearRevokedTokensForTests();
    state = {
      activeTokens: new Map(),
      refreshTokens: new Map(),
      revokedTokens: new Set(),
      throwProfileError: false,
      seq: 0,
    };
    provider = createMockSupabaseProvider(state);
  });

  it('1-3. Login returns real JWT + HttpOnly cookies, persists across reload, and grants 200 on all Admin endpoints', async () => {
    await withTestServer(provider, async (base) => {
      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-10B4-Client': 'web' },
        body: JSON.stringify({ email: '10b4@gmail.com', password: 'Secret10B4!' }),
      });
      assert.equal(loginRes.status, 200);
      const loginJson = (await loginRes.json()) as { token: string; adminEmail: string };
      assert.ok(loginJson.token.split('.').length === 3, 'Expected real JWT format token');
      assert.equal(loginJson.adminEmail, '10b4@gmail.com');

      const setCookies = loginRes.headers.getSetCookie();
      assert.ok(setCookies.some((c) => c.includes('10b4_admin_token=') && c.includes('HttpOnly')));
      assert.ok(setCookies.some((c) => c.includes('10b4_admin_refresh=') && c.includes('HttpOnly')));
      const jar = parseSetCookieHeader(setCookies);
      assert.ok(jar['10b4_admin_token']);
      assert.ok(jar['10b4_admin_refresh']);

      // Reload simulation: cookie only (no Bearer header)
      const statusRes = await fetch(`${base}/api/auth/status`, {
        headers: { Cookie: toCookieHeader(jar) },
      });
      assert.equal(statusRes.status, 200);
      const statusJson = (await statusRes.json()) as {
        isAuthenticated: boolean;
        adminEmail?: string;
        supabaseAuthEnabled: boolean;
      };
      assert.equal(statusJson.supabaseAuthEnabled, true);
      assert.equal(statusJson.isAuthenticated, true);
      assert.equal(statusJson.adminEmail, '10b4@gmail.com');

      // Bootstrap as admin returns aiBudget
      const bootAdmin = await fetch(`${base}/api/bootstrap`, {
        headers: { Cookie: toCookieHeader(jar) },
      });
      assert.equal(bootAdmin.status, 200);
      const bootJson = (await bootAdmin.json()) as { aiBudget?: unknown };
      assert.ok(bootJson.aiBudget, 'Authenticated bootstrap must include aiBudget');

      // All Admin endpoints succeed (Bearer & Cookie)
      for (const ep of ['/api/ai/budget', '/api/admin/device-visits', '/api/reports']) {
        const resBearer = await fetch(`${base}${ep}`, {
          headers: { Authorization: `Bearer ${loginJson.token}` },
        });
        assert.equal(resBearer.status, 200, `${ep} Bearer failed`);

        const resCookie = await fetch(`${base}${ep}`, {
          headers: { Cookie: toCookieHeader(jar) },
        });
        assert.equal(resCookie.status, 200, `${ep} Cookie failed`);
      }

      // Subject CRUD
      const subCreate = await fetch(`${base}/api/subjects`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-10B4-Client': 'web',
          Cookie: toCookieHeader(jar),
        },
        body: JSON.stringify({ name: 'Test Auth Subject' }),
      });
      assert.equal(subCreate.status, 201);
      const createdSub = (await subCreate.json()) as { id: string };

      const subUpdate = await fetch(`${base}/api/subjects/${createdSub.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-10B4-Client': 'web',
          Authorization: `Bearer ${loginJson.token}`,
        },
        body: JSON.stringify({ name: 'Test Auth Subject Edited' }),
      });
      assert.equal(subUpdate.status, 200);

      const subDel = await fetch(`${base}/api/subjects/${createdSub.id}`, {
        method: 'DELETE',
        headers: { 'X-10B4-Client': 'web', Cookie: toCookieHeader(jar) },
      });
      assert.equal(subDel.status, 200);
    });
  });

  it('2b. Expired access cookie auto-refreshes using valid refresh cookie on /api/auth/status & /api/auth/refresh', async () => {
    await withTestServer(provider, async (base) => {
      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: '10b4@gmail.com', password: 'Secret10B4!' }),
      });
      const jar = parseSetCookieHeader(loginRes.headers.getSetCookie());

      // Simulate expired access token
      state.activeTokens.delete(jar['10b4_admin_token']);

      const statusRes = await fetch(`${base}/api/auth/status`, {
        headers: { Cookie: toCookieHeader(jar) },
      });
      assert.equal(statusRes.status, 200);
      const statusJson = (await statusRes.json()) as { isAuthenticated: boolean; adminEmail?: string };
      assert.equal(statusJson.isAuthenticated, true);
      assert.equal(statusJson.adminEmail, '10b4@gmail.com');

      const rotatedJar = parseSetCookieHeader(statusRes.headers.getSetCookie());
      assert.ok(rotatedJar['10b4_admin_token'], 'Expected new rotated access cookie');
      assert.notEqual(rotatedJar['10b4_admin_token'], jar['10b4_admin_token']);

      // Direct /api/auth/refresh also works
      const refreshRes = await fetch(`${base}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'X-10B4-Client': 'web', Cookie: toCookieHeader(rotatedJar) },
      });
      assert.equal(refreshRes.status, 200);
      const refreshJson = (await refreshRes.json()) as { token: string };
      assert.ok(refreshJson.token);
    });
  });

  it('4. Missing, forged, or invalid Bearer token returns 401 across all Admin APIs (no cookie fallback on bad header)', async () => {
    await withTestServer(provider, async (base) => {
      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: '10b4@gmail.com', password: 'Secret10B4!' }),
      });
      const jar = parseSetCookieHeader(loginRes.headers.getSetCookie());

      for (const [method, ep] of [
        ['GET', '/api/ai/budget'],
        ['GET', '/api/admin/device-visits'],
        ['GET', '/api/reports'],
        ['POST', '/api/subjects'],
        ['PUT', '/api/subjects/sub-1'],
        ['DELETE', '/api/documents/doc-1'],
        ['POST', '/api/documents/extract'],
      ] as const) {
        const noAuth = await fetch(`${base}${ep}`, { method });
        assert.equal(noAuth.status, 401, `${method} ${ep} without auth should return 401`);

        const forgedWithCookie = await fetch(`${base}${ep}`, {
          method,
          headers: {
            Authorization: 'Bearer forged.jwt.payload',
            Cookie: toCookieHeader(jar),
          },
        });
        assert.equal(
          forgedWithCookie.status,
          401,
          `${method} ${ep} with forged Bearer must return 401 even if cookie is present`
        );
      }
    });
  });

  it('5. Valid Supabase non-admin user NOT in public.admin_profiles returns 403 forbidden_not_admin', async () => {
    await withTestServer(provider, async (base) => {
      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'student@gmail.com', password: 'Student123!' }),
      });
      assert.equal(loginRes.status, 403);
      const loginJson = (await loginRes.json()) as { code?: string };
      assert.equal(loginJson.code, 'forbidden_not_admin');

      const nonAdminJwt = makeFakeJwt('student_valid');
      state.activeTokens.set(nonAdminJwt, {
        email: 'student@gmail.com',
        displayName: 'Student',
        isAdmin: false,
        userId: 'uid-student-1',
      });

      const budgetRes = await fetch(`${base}/api/ai/budget`, {
        headers: { Authorization: `Bearer ${nonAdminJwt}` },
      });
      assert.equal(budgetRes.status, 403);
      const budgetJson = (await budgetRes.json()) as { code?: string };
      assert.equal(budgetJson.code, 'forbidden_not_admin');
    });
  });

  it('6. Server/database error on admin_profiles returns 500 rather than masking as 401/403', async () => {
    await withTestServer(provider, async (base) => {
      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: '10b4@gmail.com', password: 'Secret10B4!' }),
      });
      const { token } = (await loginRes.json()) as { token: string };

      state.throwProfileError = true;
      const res = await fetch(`${base}/api/reports`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 500);
    });
  });

  it('7-8. Logout permanently revokes tokens and clears cookies (401 on reuse); re-login allows document upload/extract', async () => {
    await withTestServer(provider, async (base) => {
      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: '10b4@gmail.com', password: 'Secret10B4!' }),
      });
      const { token } = (await loginRes.json()) as { token: string };
      const jar = parseSetCookieHeader(loginRes.headers.getSetCookie());

      const logoutRes = await fetch(`${base}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Cookie: toCookieHeader(jar),
          'X-10B4-Client': 'web',
        },
      });
      assert.equal(logoutRes.status, 200);
      const clearedCookies = logoutRes.headers.getSetCookie();
      assert.ok(clearedCookies.some((c) => c.includes('10b4_admin_token=') && c.includes('Max-Age=0')));

      // Reuse revoked Bearer and Cookie
      const reuseBearer = await fetch(`${base}/api/ai/budget`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(reuseBearer.status, 401);

      const reuseCookie = await fetch(`${base}/api/reports`, {
        headers: { Cookie: toCookieHeader(jar) },
      });
      assert.equal(reuseCookie.status, 401);

      const reuseRefresh = await fetch(`${base}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'X-10B4-Client': 'web', Cookie: toCookieHeader(jar) },
      });
      assert.equal(reuseRefresh.status, 401);

      // Re-login & upload/extract + extract-next
      const reloginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: '10b4@gmail.com', password: 'Secret10B4!' }),
      });
      assert.equal(reloginRes.status, 200);
      const { token: freshToken } = (await reloginRes.json()) as { token: string };

      const form = new FormData();
      form.append('subjectName', 'Toán Test Auth');
      form.append('title', 'Đề test auth');
      form.append(
        'file',
        new Blob(['Câu 1: 1 + 1 = ?\nA. 1\n[[GẠCH_CHÂN:B. 2]]\nC. 3\nD. 4'], {
          type: 'text/plain',
        }),
        'test_auth.txt'
      );

      const extractRes = await fetch(`${base}/api/documents/extract`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${freshToken}` },
        body: form,
      });
      assert.equal(extractRes.status, 201);
      const extractJson = (await extractRes.json()) as {
        document: { id: string; subjectId: string };
        draftQuestions: Array<{ correctOption?: string }>;
      };
      assert.equal(extractJson.draftQuestions.length, 1);
      assert.equal(extractJson.draftQuestions[0].correctOption, 'B');

      const nextRes = await fetch(`${base}/api/documents/${extractJson.document.id}/extract-next`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${freshToken}` },
      });
      assert.equal(nextRes.status, 200);

      // Cleanup test subject & document
      await fetch(`${base}/api/documents/${extractJson.document.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${freshToken}` },
      });
      await fetch(`${base}/api/subjects/${extractJson.document.subjectId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${freshToken}` },
      });
    });
  });
});
