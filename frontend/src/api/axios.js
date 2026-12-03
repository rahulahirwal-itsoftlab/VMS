import axios from "axios";
import {
  AUTH_EVENTS,
  broadcastAuthEvent,
  clearAuthSession,
  getAccessToken,
  getRefreshToken,
<<<<<<< HEAD
  getStoredUser,
=======
  isTokenExpiringSoon,
  setStoredUser,
>>>>>>> 541c8ed96bc09d1383963829667aa78aa3fd1add
  updateStoredTokens,
} from "../services/authSession";

const API_BASE_URL =
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.DEV
    ? "http://localhost:5001/api"
    : "https://vms-5rht.onrender.com/api");

export class AuthRequiredError extends Error {
  constructor(message = "Authentication required. Redirecting to login.") {
    super(message);
    this.name = "AuthRequiredError";
    this.code = "AUTH_REQUIRED";
    this.isAuthRequired = true;
  }
}

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 60000,
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

let isRefreshing = false;
let refreshPromise = null;
let failedQueue = [];

const processQueue = (error, token = null) => {
  const pending = failedQueue;
  failedQueue = [];
  for (const subscriber of pending) {
    if (error) {
      subscriber.reject(error);
    } else {
      subscriber.resolve(token);
    }
  }
};

const enqueueRefreshWaiter = () =>
  new Promise((resolve, reject) => {
    failedQueue.push({ resolve, reject });
  });

const PUBLIC_AUTH_PATHS = [
  "/v1/auth/login",
  "/v1/auth/refresh-token",
  "/v1/auth/forgot-password",
  "/v1/auth/verify-otp",
  "/v1/auth/reset-password",
  "/v1/auth/validate-activation-token",
  "/v1/auth/set-password",
  "/v1/auth/activate-account",
  "/v1/auth/resend-activation",
  "/v1/auth/complete-temporary-password",
];

const isSkippedAuthPath = (url = "") =>
  PUBLIC_AUTH_PATHS.some((path) => url.includes(path)) ||
  url.includes("/health");

const PUBLIC_UI_PATHS = [
  "/login",
  "/warehouse/login",
  "/forgot-password",
  "/reset-password",
  "/activate-account",
  "/change-temporary-password",
];

let redirectInProgress = false;
let terminalAuthHandled = false;

const markSessionExpiredNotice = () => {
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem("vms_session_expired_reason", "expired");
    }
  } catch {
    // ignore
  }
};

const hasCookieSessionHint = () => {
  try {
    if (typeof localStorage !== "undefined") {
      const rememberPref = localStorage.getItem("vms_remember_me");
      return rememberPref === "true" || rememberPref === "false";
    }
  } catch {
    // ignore
  }
  return false;
};

const redirectToLogin = () => {
  if (typeof window === "undefined" || redirectInProgress) return;
  const path = window.location.pathname;
  if (PUBLIC_UI_PATHS.includes(path)) return;
  redirectInProgress = true;

  const isInvalid =
    path === "/404" ||
    path === "/403" ||
    path === "/login" ||
    path === "/" ||
    !path;

  if (isInvalid) {
    window.location.replace("/login");
  } else {
    const currentPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.location.replace(`/login?redirect=${encodeURIComponent(currentPath)}`);
  }
};

const handleTerminalAuthFailure = ({ skipClear = false, skipRedirect = false } = {}) => {
  if (terminalAuthHandled) return;
  terminalAuthHandled = true;
  if (!skipClear) {
    markSessionExpiredNotice();
    clearAuthSession();
  }
  if (!skipRedirect) {
    redirectToLogin();
  }
};

const getHeaderToken = (headers) => {
  const authHeader =
    typeof headers?.get === "function"
      ? headers.get("Authorization")
      : headers?.Authorization || headers?.authorization;
  if (typeof authHeader !== "string") return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
};

const setAuthHeader = (config, token) => {
  config.headers = config.headers || {};
  if (typeof config.headers.set === "function") {
    config.headers.set("Authorization", `Bearer ${token}`);
  }
  config.headers.Authorization = `Bearer ${token}`;
};

const isTransientRefreshFailure = (err) => {
  const status = err?.response?.status;
  const code = err?.response?.data?.code;
  return (
    !err?.response ||
    status === 503 ||
    code === "DATABASE_UNAVAILABLE" ||
    status >= 500
  );
};

export const refreshAccessToken = async () => {
  if (refreshPromise) {
    console.log("[AUTH] Access token refresh already running; waiting");
    return refreshPromise;
  }

  isRefreshing = true;
  refreshPromise = (async () => {
    console.log("[AUTH] Access token refresh started");

    const storedRefreshToken = getRefreshToken();
    const response = await axios.post(
      `${API_BASE_URL}/v1/auth/refresh-token`,
      storedRefreshToken ? { refreshToken: storedRefreshToken } : {},
      {
        headers: { "Content-Type": "application/json" },
        withCredentials: true,
        timeout: 60000,
      }
    );
    const { accessToken, refreshToken: newRefreshToken, user } = response.data?.data || {};
    if (!accessToken) {
      throw new Error("Refresh did not return an access token");
    }
    updateStoredTokens(accessToken, newRefreshToken || storedRefreshToken);
    if (user && !user.password && Array.isArray(user.permissions)) {
      setStoredUser(user);
    }
    redirectInProgress = false;
    terminalAuthHandled = false;
    broadcastAuthEvent(AUTH_EVENTS.SESSION_UPDATED);
    console.log("[AUTH] Access token refresh successful");
    processQueue(null, accessToken);
    return accessToken;
  })()
    .catch((err) => {
      processQueue(err, null);
      throw err;
    })
    .finally(() => {
      isRefreshing = false;
      refreshPromise = null;
    });

  return refreshPromise;
};

api.interceptors.request.use(async (config) => {
  const requestUrl = config.url || "";
  if (isSkippedAuthPath(requestUrl)) {
    return config;
  }

  // Wait for any active refresh before attaching an access token.
  if (refreshPromise && !config.__skipAuthRefresh) {
    try {
      await refreshPromise;
    } catch {
      // Preserve existing token state if in-flight refresh failed transiently.
    }
  }

  let token = getAccessToken();
  const refreshToken = getRefreshToken();
  const canAttemptRefresh = Boolean(refreshToken) || hasCookieSessionHint();

  if (
    !config.__skipAuthRefresh &&
    !config.__isRetryRequest &&
    canAttemptRefresh &&
    (!token || isTokenExpiringSoon(token, 15))
  ) {
    try {
      token = await refreshAccessToken();
    } catch (refreshError) {
      const refreshStatus = refreshError?.response?.status;
      if (refreshStatus === 401 || refreshStatus === 403) {
        handleTerminalAuthFailure({
          skipClear: Boolean(config.__skipAuthClear),
          skipRedirect: Boolean(config.__skipAuthRedirect),
        });
        refreshError.__skipAuthRefresh = true;
        return Promise.reject(refreshError);
      }
      token = getAccessToken();
    }
  }

  if (!token) {
    if (config.__skipAuthRedirect || config.__skipAuthClear || getRefreshToken() || hasCookieSessionHint()) {
      return config;
    }
    clearAuthSession();
    redirectToLogin();
    return Promise.reject(new AuthRequiredError());
  }

  if (token) {
<<<<<<< HEAD
    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${token}`;
    const storedUser = getStoredUser();
    const orgId = storedUser?.org_id || storedUser?.OrgID;
    if (orgId) {
      config.headers["X-Org-ID"] = orgId;
    }
=======
    terminalAuthHandled = false;
    redirectInProgress = false;
    setAuthHeader(config, token);
>>>>>>> 541c8ed96bc09d1383963829667aa78aa3fd1add
  }

  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config || {};
    const status = error.response?.status;

    if (
      error?.__skipAuthRefresh ||
      !error?.config ||
      status !== 401 ||
      originalRequest.__isRetryRequest ||
      originalRequest.__skipAuthRefresh ||
      isSkippedAuthPath(originalRequest.url)
    ) {
      return Promise.reject(error);
    }

    const sentToken = getHeaderToken(originalRequest.headers);
    const latestToken = getAccessToken();

    // Another request already rotated the token while this call was in-flight.
    if (!isRefreshing && latestToken && latestToken !== sentToken && !isTokenExpiringSoon(latestToken, 10)) {
      originalRequest.__isRetryRequest = true;
      setAuthHeader(originalRequest, latestToken);
      return api(originalRequest);
    }

    console.log("[AUTH] Access token expired");

    if (isRefreshing) {
      try {
        const queuedToken = await enqueueRefreshWaiter();
        originalRequest.__isRetryRequest = true;
        setAuthHeader(originalRequest, queuedToken);
        return api(originalRequest);
      } catch (queueError) {
        if (isTransientRefreshFailure(queueError)) {
          queueError.__skipAuthRefresh = true;
        }
        return Promise.reject(queueError);
      }
    }

    try {
      const token = await refreshAccessToken();
      originalRequest.__isRetryRequest = true;
      setAuthHeader(originalRequest, token);
      console.log("[AUTH] Original request retrying");
      return api(originalRequest);
    } catch (refreshError) {
      const refreshStatus = refreshError.response?.status;

      if (isTransientRefreshFailure(refreshError)) {
        console.log("[AUTH] Refresh failed due to network/server unavailability; preserving session");
        refreshError.__skipAuthRefresh = true;
        return Promise.reject(refreshError);
      }

      if (refreshStatus === 401 || refreshStatus === 403) {
        console.log("[AUTH] Refresh failed with 401/403: Session expired or invalid");
        handleTerminalAuthFailure({
          skipClear: Boolean(originalRequest.__skipAuthClear),
          skipRedirect: Boolean(originalRequest.__skipAuthRedirect),
        });
      }
      return Promise.reject(refreshError);
    }
  }
);

export default api;
