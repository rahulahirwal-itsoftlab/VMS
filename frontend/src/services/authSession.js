export const ACCESS_TOKEN_KEY = "vms_access_token";
export const REFRESH_TOKEN_KEY = "vms_refresh_token";
export const USER_KEY = "vms_user";
export const PASSWORD_CHANGE_TOKEN_KEY = "vms_password_change_token";
export const AUTH_SESSION_CLEARED_EVENT = "vms:auth-session-cleared";
export const REMEMBER_ME_KEY = "vms_remember_me";
export const SESSION_EXPIRED_REASON_KEY = "vms_session_expired_reason";

export const AUTH_EVENTS = {
  LOGIN: "AUTH_LOGIN",
  LOGOUT: "AUTH_LOGOUT",
  SESSION_UPDATED: "AUTH_SESSION_UPDATED",
};

const AUTH_CHANNEL_NAME = "vms_auth_channel";

let authChannel = null;
if (typeof window !== "undefined" && "BroadcastChannel" in window) {
  try {
    authChannel = new BroadcastChannel(AUTH_CHANNEL_NAME);
  } catch {
    authChannel = null;
  }
}

export const broadcastAuthEvent = (eventType, data = null) => {
  if (authChannel) {
    try {
      authChannel.postMessage({ type: eventType, data, timestamp: Date.now() });
    } catch {
      // Fallback
    }
  }
  try {
    localStorage.setItem("vms_auth_event", JSON.stringify({ type: eventType, timestamp: Date.now() }));
    localStorage.removeItem("vms_auth_event");
  } catch {
    // ignore
  }
};

export const subscribeToAuthEvents = (callback) => {
  if (typeof window === "undefined") return () => {};

  const handleBroadcast = (event) => {
    if (event?.data?.type) {
      callback(event.data);
    }
  };

  const handleStorage = (event) => {
    if (event.key === "vms_auth_event" && event.newValue) {
      try {
        const data = JSON.parse(event.newValue);
        if (data?.type) {
          callback(data);
        }
      } catch {
        // ignore
      }
    }
  };

  if (authChannel) {
    authChannel.addEventListener("message", handleBroadcast);
  }
  window.addEventListener("storage", handleStorage);

  return () => {
    if (authChannel) {
      authChannel.removeEventListener("message", handleBroadcast);
    }
    window.removeEventListener("storage", handleStorage);
  };
};

export const getRememberMe = () => {
  try {
    return localStorage.getItem(REMEMBER_ME_KEY) === "true";
  } catch {
    return false;
  }
};

export const hasRememberMePreference = () => {
  try {
    const val = localStorage.getItem(REMEMBER_ME_KEY);
    return val === "true" || val === "false";
  } catch {
    return false;
  }
};

export const getActiveStorage = () => {
  try {
    if (
      localStorage.getItem(ACCESS_TOKEN_KEY) ||
      localStorage.getItem(REFRESH_TOKEN_KEY) ||
      getRememberMe()
    ) {
      return localStorage;
    }
    if (
      sessionStorage.getItem(ACCESS_TOKEN_KEY) ||
      sessionStorage.getItem(REFRESH_TOKEN_KEY) ||
      localStorage.getItem(REMEMBER_ME_KEY) === "false"
    ) {
      return sessionStorage;
    }
    return localStorage;
  } catch {
    return sessionStorage;
  }
};

const normalizeToken = (token) => (typeof token === "string" && token.trim() ? token.trim() : null);

export const getAccessToken = () => {
  try {
    return normalizeToken(localStorage.getItem(ACCESS_TOKEN_KEY)) || normalizeToken(sessionStorage.getItem(ACCESS_TOKEN_KEY));
  } catch {
    return null;
  }
};

export const getRefreshToken = () => {
  try {
    return normalizeToken(localStorage.getItem(REFRESH_TOKEN_KEY)) || normalizeToken(sessionStorage.getItem(REFRESH_TOKEN_KEY));
  } catch {
    return null;
  }
};

export const parseJwt = (token) => {
  if (!token || typeof token !== "string") return null;
  try {
    const base64Url = token.split(".")[1];
    if (!base64Url) return null;
    const base64Unpadded = base64Url.replace(/-/g, "+").replace(/_/g, "/");
    const padLength = (4 - (base64Unpadded.length % 4)) % 4;
    const base64 = base64Unpadded + "=".repeat(padLength);
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
        .join("")
    );
    return JSON.parse(jsonPayload);
  } catch {
    return null;
  }
};

export const isTokenExpiringSoon = (token, thresholdSeconds = 300) => {
  const decoded = parseJwt(token);
  if (!decoded || !decoded.exp) return true;
  const expMs = decoded.exp * 1000;
  const nowMs = Date.now();
  let effectiveThreshold = thresholdSeconds;
  if (typeof decoded.iat === "number" && decoded.exp > decoded.iat) {
    const lifetimeSeconds = decoded.exp - decoded.iat;
    effectiveThreshold = Math.min(thresholdSeconds, Math.max(5, Math.floor(lifetimeSeconds / 3)));
  }
  return expMs - nowMs < effectiveThreshold * 1000;
};

export const getStoredUser = () => {
  try {
    const cached = localStorage.getItem(USER_KEY) || sessionStorage.getItem(USER_KEY);
    return cached ? JSON.parse(cached) : null;
  } catch {
    return null;
  }
};

export const setStoredUser = (user) => {
  const storage = getActiveStorage();
  try {
    storage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // ignore
  }
};

export const setTokenStorage = (rememberMe, accessToken, refreshToken = null) => {
  const isRemember = Boolean(rememberMe);
  const storage = isRemember ? localStorage : sessionStorage;

  try {
    localStorage.setItem(REMEMBER_ME_KEY, isRemember ? "true" : "false");
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    sessionStorage.removeItem(ACCESS_TOKEN_KEY);
    sessionStorage.removeItem(REFRESH_TOKEN_KEY);
    sessionStorage.removeItem(SESSION_EXPIRED_REASON_KEY);

    if (accessToken) storage.setItem(ACCESS_TOKEN_KEY, accessToken);
    if (refreshToken) storage.setItem(REFRESH_TOKEN_KEY, refreshToken);
  } catch {
    // ignore
  }
};

export const updateStoredTokens = (accessToken, refreshToken = null) => {
  const storage = getActiveStorage();
  try {
    if (accessToken) storage.setItem(ACCESS_TOKEN_KEY, accessToken);
    if (refreshToken) storage.setItem(REFRESH_TOKEN_KEY, refreshToken);
    const altStorage = storage === localStorage ? sessionStorage : localStorage;
    altStorage.removeItem(ACCESS_TOKEN_KEY);
    altStorage.removeItem(REFRESH_TOKEN_KEY);
    sessionStorage.removeItem(SESSION_EXPIRED_REASON_KEY);
  } catch {
    // ignore
  }
};

export const consumeSessionExpiredReason = () => {
  try {
    const reason = sessionStorage.getItem(SESSION_EXPIRED_REASON_KEY);
    if (reason) {
      sessionStorage.removeItem(SESSION_EXPIRED_REASON_KEY);
    }
    return reason;
  } catch {
    return null;
  }
};

export const clearAuthSession = ({ notify = true } = {}) => {
  try {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(REMEMBER_ME_KEY);
    localStorage.removeItem("vms_profile");
    sessionStorage.removeItem(ACCESS_TOKEN_KEY);
    sessionStorage.removeItem(REFRESH_TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
    sessionStorage.removeItem(PASSWORD_CHANGE_TOKEN_KEY);
    sessionStorage.removeItem("vms_profile");
    if (notify) {
      window.dispatchEvent(new Event(AUTH_SESSION_CLEARED_EVENT));
      broadcastAuthEvent(AUTH_EVENTS.LOGOUT);
    }
  } catch {
    // Browser storage can be unavailable in restricted modes. Treat as cleared.
  }
};

export const hasAuthTokens = () => Boolean(getAccessToken()) || Boolean(getRefreshToken());
