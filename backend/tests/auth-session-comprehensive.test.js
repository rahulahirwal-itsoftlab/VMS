import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { createRequire } from 'node:module';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

import app from '../src/app.js';
import prisma from '../src/config/prisma.js';
import {
  ACCESS_TOKEN_SECRET,
  REFRESH_TOKEN_SECRET,
  generateAuthTokens,
  generatePasswordChangeToken,
  hashToken,
  verifyAccessToken,
  verifyAccessTokenDetailed,
  verifyRefreshToken,
  verifyRefreshTokenDetailed,
} from '../src/utils/jwt.js';
import sessionService from '../src/modules/auth/session.service.js';

const root = path.resolve(process.cwd(), '..');
const require = createRequire(import.meta.url);

const invokeApp = ({ method = 'GET', url, headers = {}, body = null }) =>
  new Promise((resolve, reject) => {
    const socket = new PassThrough();
    socket.remoteAddress = '127.0.0.1';
    const chunks = [];

    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.originalUrl = url;
    const serialized = body !== null && body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    req.headers = {
      host: 'localhost:5000',
      ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
      ...(serialized ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(serialized)) } : {}),
    };

    const res = new http.ServerResponse(req);
    const originalWrite = res.write.bind(res);
    const originalEnd = res.end.bind(res);

    res.write = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      return originalWrite(chunk, encoding, cb);
    };

    res.end = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      const raw = Buffer.concat(chunks).toString('utf8');
      let parsed = null;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        parsed = raw;
      }
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        body: parsed,
      });
      return originalEnd(chunk, encoding, cb);
    };

    res.assignSocket(socket);
    if (serialized) {
      req.push(serialized);
    }
    req.push(null);

    app.handle(req, res, (err) => {
      if (err) reject(err);
    });
  });

const makeJwt = (expOffsetSeconds, extra = {}) => {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      id: 'user-1',
      role: 'CASE_MANAGER',
      iat: Math.floor(Date.now() / 1000) - 60,
      exp: Math.floor(Date.now() / 1000) + expOffsetSeconds,
      ...extra,
    })
  ).toString('base64url');
  return `${header}.${payload}.sig`;
};

const createStorage = () => {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
};

const loadFrontendAuthModules = async ({ adapterFn, axiosPostFn, pathname = '/product-requests' }) => {
  const localStorageMock = createStorage();
  const sessionStorageMock = createStorage();
  const redirects = [];

  globalThis.localStorage = localStorageMock;
  globalThis.sessionStorage = sessionStorageMock;
  globalThis.window = {
    location: {
      pathname,
      search: '',
      hash: '',
      replace: (url) => redirects.push(url),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  };
  globalThis.Event = class Event {
    constructor(type) {
      this.type = type;
    }
  };
  globalThis.BroadcastChannel = class BroadcastChannel {
    postMessage() {}
    addEventListener() {}
    removeEventListener() {}
  };

  const axiosPkgPath = path.join(root, 'frontend', 'node_modules', 'axios', 'index.js');
  const axiosMod = await import(`file:///${axiosPkgPath.replace(/\\/g, '/')}`);
  const realAxios = axiosMod.default;

  const sessionCode = fs.readFileSync(
    path.join(root, 'frontend', 'src', 'services', 'authSession.js'),
    'utf8'
  );
  const sessionUrl = `data:text/javascript;base64,${Buffer.from(sessionCode).toString('base64')}#${Date.now()}-${Math.random()}`;
  const authSession = await import(sessionUrl);

  const rawAxiosJs = fs.readFileSync(
    path.join(root, 'frontend', 'src', 'api', 'axios.js'),
    'utf8'
  );
  const patchedAxiosJs = rawAxiosJs
    .replace('import axios from "axios";', 'const axios = globalThis.__TEST_AXIOS__;')
    .replace(/import\s*\{[\s\S]*?\}\s*from\s*"\.\.\/services\/authSession";/, 'const { AUTH_EVENTS, broadcastAuthEvent, clearAuthSession, getAccessToken, getRefreshToken, isTokenExpiringSoon, setStoredUser, updateStoredTokens } = globalThis.__TEST_SESSION__;')
    .replaceAll('import.meta.env.VITE_API_URL', '""')
    .replaceAll('import.meta.env.VITE_API_BASE_URL', '""')
    .replaceAll('import.meta.env.DEV', 'true');

  globalThis.__TEST_AXIOS__ = {
    create: (cfg) => realAxios.create({ ...cfg, adapter: adapterFn }),
    post: axiosPostFn,
  };
  globalThis.__TEST_SESSION__ = authSession;

  const axiosModUrl = `data:text/javascript;base64,${Buffer.from(patchedAxiosJs).toString('base64')}#${Date.now()}-${Math.random()}`;
  const apiModule = await import(axiosModUrl);

  const rawAuthService = fs.readFileSync(
    path.join(root, 'frontend', 'src', 'services', 'authService.js'),
    'utf8'
  );
  const patchedAuthService = rawAuthService
    .replace(
      'import api, { refreshAccessToken } from "../api/axios";',
      'const api = globalThis.__TEST_API__.default; const { refreshAccessToken } = globalThis.__TEST_API__;'
    )
    .replace(/import\s*\{[\s\S]*?\}\s*from\s*"\.\/authSession";/, 'const { PASSWORD_CHANGE_TOKEN_KEY, clearAuthSession, getAccessToken, getRefreshToken, isTokenExpiringSoon, hasAuthTokens, setStoredUser, setTokenStorage } = globalThis.__TEST_SESSION__;');

  globalThis.__TEST_API__ = apiModule;
  const authServiceUrl = `data:text/javascript;base64,${Buffer.from(patchedAuthService).toString('base64')}#${Date.now()}-${Math.random()}`;
  const authServiceMod = await import(authServiceUrl);

  return {
    api: apiModule.default,
    refreshAccessToken: apiModule.refreshAccessToken,
    authSession,
    authService: authServiceMod,
    redirects,
    localStorageMock,
    sessionStorageMock,
  };
};

test('backend jwt verification distinguishes expired, malformed, and wrong-purpose tokens', () => {
  const { accessToken, refreshToken } = generateAuthTokens('u-1', 'CASE_MANAGER');
  const pwdChangeToken = generatePasswordChangeToken('u-1');
  const expiredAccess = jwt.sign(
    { id: 'u-1', role: 'CASE_MANAGER', type: 'access' },
    ACCESS_TOKEN_SECRET,
    { expiresIn: -10 }
  );
  const expiredRefresh = jwt.sign(
    { id: 'u-1', type: 'refresh' },
    REFRESH_TOKEN_SECRET,
    { expiresIn: -10 }
  );

  assert.equal(verifyAccessTokenDetailed(accessToken).valid, true);
  assert.equal(verifyRefreshTokenDetailed(refreshToken).valid, true);

  assert.equal(verifyAccessTokenDetailed(expiredAccess).code, 'TOKEN_EXPIRED');
  assert.equal(verifyAccessTokenDetailed('not-a-jwt').code, 'INVALID_TOKEN');
  assert.equal(verifyAccessToken(pwdChangeToken), null, 'Password change token must not pass access verification');
  assert.equal(verifyAccessToken(refreshToken), null);

  assert.equal(verifyRefreshTokenDetailed(expiredRefresh).code, 'REFRESH_TOKEN_EXPIRED');
  assert.equal(verifyRefreshTokenDetailed('bad-token').code, 'INVALID_REFRESH_TOKEN');
  assert.equal(verifyRefreshToken(accessToken), null);
});

test('backend HTTP auth lifecycle: login, protected profile, refresh rotation, logout, and revoked-session rejection for all 5 roles', async () => {
  const roles = ['SUPER_ADMIN', 'CASE_MANAGER', 'TEAM_LEAD', 'MANAGER', 'FINANCE_HEAD'];
  const passwordHash = await bcrypt.hash('Password@123', 6);
  const usersByEmail = new Map();
  const usersById = new Map();
  const sessions = new Map();

  for (const role of roles) {
    const user = {
      id: `user-${role.toLowerCase()}`,
      email: `${role.toLowerCase()}@vms.com`,
      role,
      first_name: role,
      last_name: 'Tester',
      password: passwordHash,
      status: 'ACTIVE',
      deleted_at: null,
      must_change_password: false,
      activated_at: new Date(),
      password_set_at: new Date(),
      failed_login_attempts: 0,
      locked_until: null,
      refresh_token: null,
    };
    usersByEmail.set(user.email, user);
    usersById.set(user.id, user);
  }

  const origUserFindUnique = prisma.user.findUnique;
  const origUserFindFirst = prisma.user.findFirst;
  const origUserUpdate = prisma.user.update;
  const origAuditCreate = prisma.auditLog.create;
  const origSessionCreate = prisma.userSession.create;
  const origSessionFindUnique = prisma.userSession.findUnique;
  const origSessionFindFirst = prisma.userSession.findFirst;
  const origSessionUpdate = prisma.userSession.update;
  const origSessionUpdateMany = prisma.userSession.updateMany;

  prisma.user.findUnique = async ({ where }) => {
    if (where.id) return usersById.get(where.id) || null;
    if (where.email) return usersByEmail.get(where.email) || null;
    return null;
  };
  prisma.user.findFirst = async ({ where }) => {
    if (where?.email) return usersByEmail.get(where.email) || null;
    if (where?.id) return usersById.get(where.id) || null;
    return null;
  };
  prisma.user.update = async ({ where, data }) => {
    const u = usersById.get(where.id);
    if (!u) throw new Error('User not found');
    Object.assign(u, data);
    return u;
  };
  prisma.auditLog.create = async ({ data }) => data;
  prisma.userSession.create = async ({ data }) => {
    const session = {
      id: `sess-${sessions.size + 1}`,
      revoked_at: null,
      replaced_by: null,
      updated_at: new Date(),
      created_at: new Date(),
      ...data,
    };
    sessions.set(session.id, session);
    return session;
  };
  prisma.userSession.findUnique = async ({ where, include }) => {
    const found = [...sessions.values()].find((s) => s.token_hash === where.token_hash);
    if (!found) return null;
    return include?.user ? { ...found, user: usersById.get(found.user_id) } : { ...found };
  };
  prisma.userSession.findFirst = async ({ where, include }) => {
    const found = [...sessions.values()].find((s) => {
      if (where?.replaced_by && s.replaced_by !== where.replaced_by) return false;
      if (where?.user_id && s.user_id !== where.user_id) return false;
      if (where?.revoked_at === null && s.revoked_at !== null) return false;
      return true;
    });
    if (!found) return null;
    return include?.user ? { ...found, user: usersById.get(found.user_id) } : { ...found };
  };
  prisma.userSession.update = async ({ where, data }) => {
    const s = sessions.get(where.id);
    Object.assign(s, data);
    return s;
  };
  prisma.userSession.updateMany = async ({ where, data }) => {
    let count = 0;
    for (const s of sessions.values()) {
      const matchesToken =
        where?.token_hash ? s.token_hash === where.token_hash :
        Array.isArray(where?.OR) ? where.OR.some((cond) => (cond.token_hash && s.token_hash === cond.token_hash) || (cond.replaced_by && s.replaced_by === cond.replaced_by)) :
        where?.user_id ? s.user_id === where.user_id : false;
      if (matchesToken && (where.revoked_at !== null || s.revoked_at === null)) {
        Object.assign(s, data);
        count += 1;
      }
    }
    return { count };
  };

  try {
    for (const role of roles) {
      const loginRes = await invokeApp({
        method: 'POST',
        url: '/api/v1/auth/login',
        body: { email: `${role.toLowerCase()}@vms.com`, password: 'Password@123' },
      });
      assert.equal(loginRes.status, 200);
      assert.equal(loginRes.body.data.user.role, role);
      assert.ok(Array.isArray(loginRes.body.data.user.permissions) && loginRes.body.data.user.permissions.length > 0);
      const cookies = loginRes.headers['set-cookie'] || [];
      assert.ok(cookies.some((c) => c.includes('vms_access_token=')), 'Login sets access cookie');
      assert.ok(cookies.some((c) => c.includes('vms_refresh_token=') && c.includes('HttpOnly')), 'Login sets HttpOnly refresh cookie');

      const accessToken1 = loginRes.body.data.accessToken;
      const refreshToken1 = loginRes.body.data.refreshToken;

      const profileRes = await invokeApp({
        method: 'GET',
        url: '/api/v1/auth/profile',
        headers: { authorization: `Bearer ${accessToken1}` },
      });
      assert.equal(profileRes.status, 200);
      assert.equal(profileRes.body.data.role, role);

      const refreshRes = await invokeApp({
        method: 'POST',
        url: '/api/v1/auth/refresh-token',
        body: { refreshToken: refreshToken1 },
      });
      assert.equal(refreshRes.status, 200);
      const accessToken2 = refreshRes.body.data.accessToken;
      const refreshToken2 = refreshRes.body.data.refreshToken;
      assert.notEqual(refreshToken2, refreshToken1);

      // Concurrent grace refresh with refreshToken1 within 45s preserves refreshToken2
      const graceRes = await invokeApp({
        method: 'POST',
        url: '/api/v1/auth/refresh-token',
        body: { refreshToken: refreshToken1 },
      });
      assert.equal(graceRes.status, 200);
      assert.equal(graceRes.body.data.refreshToken, refreshToken2, 'Grace refresh must preserve current valid refreshToken2');

      // Subsequent refresh with refreshToken2 must still succeed!
      const refreshRes2 = await invokeApp({
        method: 'POST',
        url: '/api/v1/auth/refresh-token',
        body: { refreshToken: refreshToken2 },
      });
      assert.equal(refreshRes2.status, 200);
      const accessToken3 = refreshRes2.body.data.accessToken;
      const refreshToken3 = refreshRes2.body.data.refreshToken;

      // Logout revokes active session and clears cookies
      const logoutRes = await invokeApp({
        method: 'POST',
        url: '/api/v1/auth/logout',
        headers: { authorization: `Bearer ${accessToken3}` },
        body: { refreshToken: refreshToken3 },
      });
      assert.equal(logoutRes.status, 200);

      // Revoked refresh token must be rejected even if another user session exists
      const revokedRes = await invokeApp({
        method: 'POST',
        url: '/api/v1/auth/refresh-token',
        body: { refreshToken: refreshToken3 },
      });
      assert.equal(revokedRes.status, 401);
    }

    // Expired access token returns 401 TOKEN_EXPIRED, malformed returns 401 INVALID_TOKEN
    const expiredAccess = jwt.sign({ id: 'user-case_manager', role: 'CASE_MANAGER', type: 'access' }, ACCESS_TOKEN_SECRET, { expiresIn: -5 });
    const expiredCheck = await invokeApp({
      method: 'GET',
      url: '/api/v1/auth/profile',
      headers: { authorization: `Bearer ${expiredAccess}` },
    });
    assert.equal(expiredCheck.status, 401);
    assert.equal(expiredCheck.body.code, 'TOKEN_EXPIRED');

    const malformedCheck = await invokeApp({
      method: 'GET',
      url: '/api/v1/auth/profile',
      headers: { authorization: 'Bearer malformed.jwt.token' },
    });
    assert.equal(malformedCheck.status, 401);
    assert.equal(malformedCheck.body.code, 'INVALID_TOKEN');
  } finally {
    prisma.user.findUnique = origUserFindUnique;
    prisma.user.findFirst = origUserFindFirst;
    prisma.user.update = origUserUpdate;
    prisma.auditLog.create = origAuditCreate;
    prisma.userSession.create = origSessionCreate;
    prisma.userSession.findUnique = origSessionFindUnique;
    prisma.userSession.findFirst = origSessionFindFirst;
    prisma.userSession.update = origSessionUpdate;
    prisma.userSession.updateMany = origSessionUpdateMany;
  }
});

test('backend sessionService rejects stale replaced token outside 45s grace window and does not hijack other sessions', async () => {
  const userId = 'user-multi-session';
  const activeSession = {
    id: 'sess-active-2',
    user_id: userId,
    token_hash: hashToken(generateAuthTokens(userId, 'CASE_MANAGER').refreshToken),
    replaced_by: null,
    revoked_at: null,
    expires_at: new Date(Date.now() + 86400_000),
    updated_at: new Date(),
  };
  const oldTokens = generateAuthTokens(userId, 'CASE_MANAGER');
  const staleSession = {
    id: 'sess-stale-1',
    user_id: userId,
    token_hash: hashToken(generateAuthTokens(userId, 'CASE_MANAGER').refreshToken),
    replaced_by: hashToken(oldTokens.refreshToken),
    revoked_at: null,
    expires_at: new Date(Date.now() + 86400_000),
    updated_at: new Date(Date.now() - 120_000), // 120s ago (> 45s grace)
  };
  const userObj = {
    id: userId,
    role: 'CASE_MANAGER',
    status: 'ACTIVE',
    deleted_at: null,
    refresh_token: null,
  };

  const origFindUnique = prisma.userSession.findUnique;
  const origFindFirst = prisma.userSession.findFirst;
  prisma.userSession.findUnique = async () => null;
  prisma.userSession.findFirst = async ({ where }) => {
    if (where?.replaced_by === staleSession.replaced_by) {
      return { ...staleSession, user: userObj };
    }
    if (where?.user_id === userId) {
      return { ...activeSession, user: userObj };
    }
    return null;
  };

  try {
    await assert.rejects(
      () => sessionService.rotateSession({ oldRefreshToken: oldTokens.refreshToken }),
      (err) => err.statusCode === 401 && err.code === 'REFRESH_TOKEN_REUSED'
    );
  } finally {
    prisma.userSession.findUnique = origFindUnique;
    prisma.userSession.findFirst = origFindFirst;
  }
});

test('frontend axios response interceptor queues 5 simultaneous 401s into exactly 1 refresh call and retries all 5 once', async () => {
  const nearlyExpired = makeJwt(60); // > 15s proactive threshold so all 5 hit server and return 401 simultaneously
  const freshToken = makeJwt(900);
  let refreshCalls = 0;
  let retryCalls = 0;

  const { api, authSession, redirects } = await loadFrontendAuthModules({
    axiosPostFn: async (url) => {
      assert.match(url, /\/v1\/auth\/refresh-token$/);
      refreshCalls += 1;
      await new Promise((r) => setTimeout(r, 30));
      return {
        data: {
          data: {
            accessToken: freshToken,
            refreshToken: 'rotated-refresh-concurrent',
          },
        },
      };
    },
    adapterFn: async (config) => {
      const authHeader = config.headers.get ? config.headers.get('Authorization') : config.headers.Authorization;
      if (authHeader === `Bearer ${nearlyExpired}`) {
        const err = new Error('Token Expired');
        err.config = config;
        err.response = { status: 401, data: { code: 'TOKEN_EXPIRED' } };
        throw err;
      }
      assert.equal(authHeader, `Bearer ${freshToken}`);
      retryCalls += 1;
      return {
        data: { ok: true, url: config.url },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    },
  });

  authSession.setTokenStorage(true, nearlyExpired, 'refresh-concurrent-0');

  const results = await Promise.all([
    api.get('/v1/dashboard/analytics'),
    api.get('/v1/product-requests'),
    api.get('/v1/vendors'),
    api.get('/v1/purchase-orders'),
    api.get('/v1/invoices'),
  ]);

  assert.equal(results.length, 5);
  assert.ok(results.every((r) => r.status === 200));
  assert.equal(refreshCalls, 1, '5 simultaneous 401s must trigger ONLY 1 refresh-token request');
  assert.equal(retryCalls, 5, 'All 5 queued requests must retry cleanly with the new access token');
  assert.equal(redirects.length, 0);
  assert.equal(authSession.getRefreshToken(), 'rotated-refresh-concurrent');
});

test('frontend axios prevents infinite loops when retried request still returns 401 and deduplicates simultaneous redirects', async () => {
  const nearlyExpired = makeJwt(60);
  const freshToken = makeJwt(900);
  let refreshCalls = 0;

  const { api, authSession, redirects } = await loadFrontendAuthModules({
    axiosPostFn: async () => {
      refreshCalls += 1;
      return {
        data: {
          data: {
            accessToken: freshToken,
            refreshToken: 'refresh-after-retry',
          },
        },
      };
    },
    adapterFn: async (config) => {
      const err = new Error('Still Unauthorized');
      err.config = config;
      err.response = { status: 401, data: { code: 'UNAUTHENTICATED' } };
      throw err;
    },
  });

  authSession.setTokenStorage(true, nearlyExpired, 'refresh-0');
  await assert.rejects(() => api.get('/v1/product-requests'));
  assert.equal(refreshCalls, 1, 'Must never enter infinite refresh loop on persistent 401');

  // Now simulate 4 concurrent 401s when refresh token itself fails with 401 -> only 1 redirect!
  const { api: api2, authSession: session2, redirects: redirects2, sessionStorageMock } = await loadFrontendAuthModules({
    axiosPostFn: async () => {
      await new Promise((r) => setTimeout(r, 20));
      const err = new Error('Refresh expired');
      err.response = { status: 401, data: { code: 'REFRESH_TOKEN_EXPIRED' } };
      throw err;
    },
    adapterFn: async (config) => {
      const err = new Error('Unauthorized');
      err.config = config;
      err.response = { status: 401, data: { code: 'TOKEN_EXPIRED' } };
      throw err;
    },
    pathname: '/three-way-matching',
  });

  session2.setTokenStorage(true, makeJwt(60), 'dead-refresh');
  const settled = await Promise.allSettled([
    api2.get('/v1/three-way-matching'),
    api2.get('/v1/payments'),
    api2.get('/v1/receipt-documents'),
    api2.get('/v1/quotation-comparisons'),
  ]);
  assert.ok(settled.every((r) => r.status === 'rejected'));
  assert.equal(redirects2.length, 1, 'Concurrent refresh failures must trigger only ONE redirect');
  assert.equal(redirects2[0], '/login?redirect=%2Fthree-way-matching');
  assert.equal(sessionStorageMock.getItem('vms_session_expired_reason'), 'expired');
  assert.equal(session2.getAccessToken(), null);
  assert.equal(session2.getRefreshToken(), null);
  void redirects;
});

test('frontend session restoration supports rememberMe=false cookie-backed tab continuity and explicit logout clears state first', async () => {
  const { authService, authSession, redirects } = await loadFrontendAuthModules({
    axiosPostFn: async () => ({
      data: {
        data: {
          accessToken: makeJwt(900),
          refreshToken: null,
          user: { id: 'cm-1', role: 'CASE_MANAGER', permissions: ['VIEW_PRODUCT_REQUESTS'] },
        },
      },
    }),
    adapterFn: async (config) => {
      if (config.url === '/v1/auth/profile') {
        return {
          data: { data: { id: 'cm-1', role: 'CASE_MANAGER', permissions: ['VIEW_PRODUCT_REQUESTS'] } },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      }
      if (config.url === '/v1/auth/logout') {
        return {
          data: { success: true },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      }
      throw new Error(`Unexpected url: ${config.url}`);
    },
  });

  // Simulate new tab where rememberMe=false (so localStorage has vms_remember_me=false, sessionStorage is initially empty, HttpOnly cookie handles refresh)
  globalThis.localStorage.setItem('vms_remember_me', 'false');
  const user = await authService.getCurrentUser();
  assert.equal(user.role, 'CASE_MANAGER');
  assert.ok(authSession.getAccessToken(), 'Restored accessToken stored into active sessionStorage');
  assert.equal(redirects.length, 0);

  await authService.logout();
  assert.equal(authSession.getAccessToken(), null);
  assert.equal(authSession.getRefreshToken(), null);
  assert.equal(globalThis.localStorage.getItem('vms_remember_me'), null);
});


test('sequential role switching (Manager -> Finance -> Team Lead -> Case Manager -> Admin) leaves zero stale email, role, or storage state after logout', async () => {
  const accounts = [
    { id: 'mgr-1', email: 'manager@vms.test', role: 'MANAGER' },
    { id: 'fin-1', email: 'finance@vms.test', role: 'FINANCE_HEAD' },
    { id: 'tl-1', email: 'teamlead@vms.test', role: 'TEAM_LEAD' },
    { id: 'cm-1', email: 'casemanager@vms.test', role: 'CASE_MANAGER' },
    { id: 'adm-1', email: 'admin@vms.test', role: 'SUPER_ADMIN' },
  ];

  const { authService, authSession, localStorageMock, sessionStorageMock } = await loadFrontendAuthModules({
    axiosPostFn: async () => {
      throw new Error('Unexpected refresh during clean login/logout switch');
    },
    adapterFn: async (config) => {
      if (config.url === '/v1/auth/login') {
        const body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
        const account = accounts.find((a) => a.email === body.email);
        assert.ok(account, `Account should match ${body.email}`);
        return {
          data: {
            data: {
              user: account,
              accessToken: makeJwt(900, { id: account.id, role: account.role }),
              refreshToken: `refresh-${account.id}`,
            },
          },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      }
      if (config.url === '/v1/auth/logout') {
        return { data: { success: true }, status: 200, statusText: 'OK', headers: {}, config };
      }
      throw new Error(`Unexpected url: ${config.url}`);
    },
  });

  // Ensure session expired flag never leaks into manual logout
  sessionStorageMock.setItem('vms_session_expired_reason', 'expired');

  for (const account of accounts) {
    const res = await authService.login({ email: account.email, password: 'Password@123', rememberMe: true });
    assert.equal(res.success, true);
    assert.equal(authSession.getStoredUser()?.email, account.email);
    assert.equal(authSession.getStoredUser()?.role, account.role);

    await authService.logout();
    assert.equal(authSession.getStoredUser(), null, `Stored user must be cleared after ${account.role} logout`);
    assert.equal(authSession.getAccessToken(), null);
    assert.equal(authSession.getRefreshToken(), null);
    assert.equal(localStorageMock.getItem('vms_user'), null);
    assert.equal(sessionStorageMock.getItem('vms_user'), null);
    assert.equal(localStorageMock.getItem('vms_profile'), null);
    assert.equal(sessionStorageMock.getItem('vms_profile'), null);
    assert.equal(sessionStorageMock.getItem('vms_session_expired_reason'), null);
  }

  const loginSource = fs.readFileSync(path.join(root, 'frontend', 'src', 'pages', 'Auth', 'Login.jsx'), 'utf8');
  assert.match(loginSource, /email:\s*""/);
  assert.match(loginSource, /password:\s*""/);
  assert.match(loginSource, /autoComplete="off"/);
  assert.match(loginSource, /AUTH_SESSION_CLEARED_EVENT/);
  assert.match(loginSource, /resetLoginForm/);

  const contextSource = fs.readFileSync(path.join(root, 'frontend', 'src', 'context', 'AuthContext.jsx'), 'utf8');
  assert.match(contextSource, /authEpochRef/);
});
