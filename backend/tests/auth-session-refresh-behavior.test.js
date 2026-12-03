import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';

import {
  generateAuthTokens,
  verifyAccessToken,
  verifyRefreshToken,
} from '../src/utils/jwt.js';
import authService from '../src/modules/auth/auth.service.js';
import sessionService from '../src/modules/auth/session.service.js';

const root = path.resolve(process.cwd(), '..');
const require = createRequire(import.meta.url);

const makeJwt = (expOffsetSeconds) => {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      id: 'admin-1',
      role: 'SUPER_ADMIN',
      exp: Math.floor(Date.now() / 1000) + expOffsetSeconds,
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

// Load frontend modules in-memory with mocked Vite env + browser globals + axios adapter
const loadFrontendAuthModules = async ({ adapterFn, axiosPostFn }) => {
  const localStorageMock = createStorage();
  const sessionStorageMock = createStorage();
  const redirects = [];

  globalThis.localStorage = localStorageMock;
  globalThis.sessionStorage = sessionStorageMock;
  globalThis.window = {
    location: {
      pathname: '/dashboard',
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
  const sessionUrl = `data:text/javascript;base64,${Buffer.from(sessionCode).toString('base64')}`;
  const authSession = await import(sessionUrl);

  const permissionsCode = fs.readFileSync(
    path.join(root, 'frontend', 'src', 'config', 'permissions.js'),
    'utf8'
  );
  const permissionsUrl = `data:text/javascript;base64,${Buffer.from(permissionsCode).toString('base64')}`;
  await import(permissionsUrl);

  const rawAxiosJs = fs.readFileSync(
    path.join(root, 'frontend', 'src', 'api', 'axios.js'),
    'utf8'
  );
  // Create a custom axios harness reusing the exact interceptor code with injectable adapter & post
  const patchedAxiosJs = rawAxiosJs
    .replace('import axios from "axios";', 'const axios = globalThis.__TEST_AXIOS__;')
    .replace(/import\s*\{[\s\S]*?\}\s*from\s*"\.\.\/services\/authSession";/, 'const { AUTH_EVENTS, broadcastAuthEvent, clearAuthSession, getAccessToken, getRefreshToken, isTokenExpiringSoon, setStoredUser, updateStoredTokens } = globalThis.__TEST_SESSION__;')
    .replaceAll('import.meta.env.VITE_API_URL', '""')
    .replaceAll('import.meta.env.VITE_API_BASE_URL', '""')
    .replaceAll('import.meta.env.DEV', 'true');

  const fakeAxios = {
    create: (cfg) => {
      const instance = realAxios.create({ ...cfg, adapter: adapterFn });
      return instance;
    },
    post: axiosPostFn,
  };
  globalThis.__TEST_AXIOS__ = fakeAxios;
  globalThis.__TEST_SESSION__ = authSession;

  const axiosModUrl = `data:text/javascript;base64,${Buffer.from(patchedAxiosJs).toString('base64')}`;
  const apiModule = await import(`${axiosModUrl}#${Date.now()}-${Math.random()}`);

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
  const authServiceUrl = `data:text/javascript;base64,${Buffer.from(patchedAuthService).toString('base64')}`;
  const authServiceMod = await import(`${authServiceUrl}#${Date.now()}-${Math.random()}`);

  return {
    api: apiModule.default,
    refreshAccessToken: apiModule.refreshAccessToken,
    AuthRequiredError: apiModule.AuthRequiredError,
    authSession,
    authService: authServiceMod,
    redirects,
    localStorageMock,
  };
};

test('jwt.js - generates unique tokens even within the same second', () => {
  const first = generateAuthTokens('admin-1', 'SUPER_ADMIN');
  const second = generateAuthTokens('admin-1', 'SUPER_ADMIN');

  assert.notEqual(first.accessToken, second.accessToken);
  assert.notEqual(first.refreshToken, second.refreshToken);
  assert.ok(verifyAccessToken(first.accessToken).jti);
  assert.ok(verifyRefreshToken(first.refreshToken).jti);
});

test('authService.refreshToken - sanitizes user and attaches permissions', async () => {
  const originalRotate = sessionService.rotateSession;
  sessionService.rotateSession = async () => ({
    accessToken: 'new-access',
    refreshToken: 'new-refresh',
    user: {
      id: 'admin-1',
      email: 'admin@vms.com',
      role: 'SUPER_ADMIN',
      password: 'hashed-secret-value',
      refresh_token: 'old-refresh',
    },
  });

  try {
    const res = await authService.refreshToken('valid-refresh-token');
    assert.equal(res.accessToken, 'new-access');
    assert.equal(res.refreshToken, 'new-refresh');
    assert.equal(res.user.password, undefined);
    assert.equal(res.user.refresh_token, undefined);
    assert.ok(Array.isArray(res.user.permissions) && res.user.permissions.length > 0);
  } finally {
    sessionService.rotateSession = originalRotate;
  }
});

test('frontend axios & authService - proactively refreshes expired access token with single-flight concurrency', async () => {
  const expiredToken = makeJwt(-120);
  const freshToken = makeJwt(900);
  let refreshCalls = 0;
  const seenAuthHeaders = [];

  const { api, authSession, redirects } = await loadFrontendAuthModules({
    axiosPostFn: async (url) => {
      assert.match(url, /\/v1\/auth\/refresh-token$/);
      refreshCalls += 1;
      await new Promise((r) => setTimeout(r, 20));
      return {
        data: {
          data: {
            accessToken: freshToken,
            refreshToken: 'rotated-refresh-token',
          },
        },
      };
    },
    adapterFn: async (config) => {
      seenAuthHeaders.push(config.headers.get ? config.headers.get('Authorization') : config.headers.Authorization);
      return {
        data: { success: true },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    },
  });

  authSession.setTokenStorage(true, expiredToken, 'valid-refresh-token');

  const [r1, r2, r3] = await Promise.all([
    api.get('/v1/dashboard/analytics'),
    api.get('/v1/notifications/unread-count'),
    api.get('/v1/users'),
  ]);

  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r3.status, 200);
  assert.equal(refreshCalls, 1, 'Multiple concurrent requests with expired token should share 1 refresh call');
  assert.deepEqual(seenAuthHeaders, [
    `Bearer ${freshToken}`,
    `Bearer ${freshToken}`,
    `Bearer ${freshToken}`,
  ]);
  assert.equal(redirects.length, 0);
  assert.equal(authSession.getRefreshToken(), 'rotated-refresh-token');
});

test('frontend axios - retries failed 401 request once after refresh and does not redirect on transient 5xx error', async () => {
  const nearlyExpired = makeJwt(60); // > 15s threshold so request goes out cleanly, then server returns 401
  const freshToken = makeJwt(900);
  let callCount = 0;
  let refreshMode = 'succeed';

  const { api, authSession, redirects } = await loadFrontendAuthModules({
    axiosPostFn: async () => {
      if (refreshMode === 'server_error') {
        const err = new Error('Bad Gateway');
        err.response = { status: 502, data: {} };
        throw err;
      }
      return {
        data: {
          data: {
            accessToken: freshToken,
            refreshToken: 'rotated-refresh-2',
          },
        },
      };
    },
    adapterFn: async (config) => {
      callCount += 1;
      const authHeader = config.headers.get ? config.headers.get('Authorization') : config.headers.Authorization;
      if (authHeader === `Bearer ${nearlyExpired}`) {
        const err = new Error('Unauthorized');
        err.config = config;
        err.response = { status: 401, data: { code: 'TOKEN_EXPIRED' } };
        throw err;
      }
      return {
        data: { ok: true },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    },
  });

  authSession.setTokenStorage(true, nearlyExpired, 'refresh-1');
  const res = await api.get('/v1/users');
  assert.equal(res.status, 200);
  assert.equal(callCount, 2);
  assert.equal(redirects.length, 0);

  // Now simulate server 502 when token expires and refresh endpoint temporarily fails
  refreshMode = 'server_error';
  authSession.setTokenStorage(true, nearlyExpired, 'refresh-2');
  await assert.rejects(() => api.get('/v1/users'), /Bad Gateway/);
  assert.equal(redirects.length, 0, 'Transient 502 must NOT clear session or redirect to /login');
  assert.equal(authSession.getRefreshToken(), 'refresh-2');
});

test('frontend authService.getCurrentUser - preserves cached session on transient 500 during refresh and clears on confirmed 401', async () => {
  const expiredToken = makeJwt(-60);
  let refreshErrorStatus = 500;

  const { authService: frontendAuthService, authSession } = await loadFrontendAuthModules({
    axiosPostFn: async () => {
      const err = new Error(`HTTP ${refreshErrorStatus}`);
      err.response = { status: refreshErrorStatus, data: {} };
      throw err;
    },
    adapterFn: async (config) => {
      const err = new Error('Unauthorized');
      err.config = config;
      err.response = { status: 401, data: {} };
      throw err;
    },
  });

  authSession.setTokenStorage(true, expiredToken, 'valid-refresh');
  await assert.rejects(() => frontendAuthService.getCurrentUser(), /HTTP 500/);
  assert.equal(authSession.getRefreshToken(), 'valid-refresh');

  refreshErrorStatus = 401;
  const userResult = await frontendAuthService.getCurrentUser();
  assert.equal(userResult, null, 'Confirmed 401 from refresh should return null so AuthContext clears session');
});

test('frontend axios - redirects to /login when refresh token is confirmed 401/expired', async () => {
  const expiredToken = makeJwt(-60);

  const { api, authSession, redirects } = await loadFrontendAuthModules({
    axiosPostFn: async () => {
      const err = new Error('Refresh expired');
      err.response = { status: 401, data: { message: 'Session expired' } };
      throw err;
    },
    adapterFn: async (config) => ({
      data: {},
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }),
  });

  authSession.setTokenStorage(true, expiredToken, 'expired-refresh-token');
  await assert.rejects(() => api.get('/v1/users'));
  assert.equal(authSession.getAccessToken(), null);
  assert.equal(authSession.getRefreshToken(), null);
  assert.deepEqual(redirects, ['/login?redirect=%2Fdashboard']);
});
