import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  login as loginService,
  logout as logoutService,
  getCurrentUser,
  completeTemporaryPasswordChange,
} from "../services/authService";
import {
  AUTH_EVENTS,
  AUTH_SESSION_CLEARED_EVENT,
  broadcastAuthEvent,
  clearAuthSession,
  getAccessToken,
  getRefreshToken,
  getStoredUser,
  hasRememberMePreference,
  isTokenExpiringSoon,
  subscribeToAuthEvents,
} from "../services/authSession";
import { refreshAccessToken } from "../api/axios";

export const AUTH_STATUS = {
  INITIALIZING: "INITIALIZING",
  AUTHENTICATED: "AUTHENTICATED",
  UNAUTHENTICATED: "UNAUTHENTICATED",
};

const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState(AUTH_STATUS.INITIALIZING);
  const visibilityRevalidatingRef = useRef(false);
  const lastVisibilityCheckRef = useRef(0);
  const authEpochRef = useRef(0);

  const clearSession = useCallback(() => {
    authEpochRef.current += 1;
    clearAuthSession();
    setUser(null);
    setStatus(AUTH_STATUS.UNAUTHENTICATED);
  }, []);

  useEffect(() => {
    const bootstrap = async () => {
      const epoch = authEpochRef.current;
      try {
        console.log("[AUTH] App authentication initialization started");
        setStatus(AUTH_STATUS.INITIALIZING);
        const cachedUser = getStoredUser();
        const hasAccessToken = Boolean(getAccessToken());
        const hasRefreshToken = Boolean(getRefreshToken());
        const hasRememberHint = hasRememberMePreference();
        console.log("[AUTH] Existing authentication state detected", {
          hasCachedUser: Boolean(cachedUser),
          hasAccessToken,
          hasRefreshToken,
          hasRememberHint,
        });
        if (!hasAccessToken && !hasRefreshToken && !cachedUser && !hasRememberHint) {
          if (epoch === authEpochRef.current) {
            setStatus(AUTH_STATUS.UNAUTHENTICATED);
          }
          return;
        }

        console.log("[AUTH] Session restoration started");
        const currentUser = await getCurrentUser();
        if (epoch !== authEpochRef.current) return;
        if (currentUser) {
          setUser(currentUser);
          setStatus(AUTH_STATUS.AUTHENTICATED);
        } else {
          clearAuthSession({ notify: false });
          setUser(null);
          setStatus(AUTH_STATUS.UNAUTHENTICATED);
        }
      } catch {
        if (epoch !== authEpochRef.current) return;
        const cachedUser = getStoredUser();
        const hasTokens = Boolean(getAccessToken() || getRefreshToken());
        if (cachedUser && hasTokens) {
          console.log("[AUTH] Session restoration deferred; keeping cached authenticated state");
          setUser(cachedUser);
          setStatus(AUTH_STATUS.AUTHENTICATED);
          return;
        }
        console.log("[AUTH] Authentication restoration failed");
        clearAuthSession({ notify: false });
        setUser(null);
        setStatus(AUTH_STATUS.UNAUTHENTICATED);
      }
    };

    bootstrap();
  }, []);

  useEffect(() => {
    const handleSessionCleared = () => {
      authEpochRef.current += 1;
      setUser(null);
      setStatus(AUTH_STATUS.UNAUTHENTICATED);
    };

    window.addEventListener(AUTH_SESSION_CLEARED_EVENT, handleSessionCleared);
    return () => window.removeEventListener(AUTH_SESSION_CLEARED_EVENT, handleSessionCleared);
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeToAuthEvents(async (event) => {
      const epoch = authEpochRef.current;
      if (event?.type === AUTH_EVENTS.LOGIN) {
        try {
          const refreshedUser = await getCurrentUser();
          if (epoch !== authEpochRef.current) return;
          if (refreshedUser) {
            setUser(refreshedUser);
            setStatus(AUTH_STATUS.AUTHENTICATED);
          }
        } catch {
          // Another tab may refresh while the backend is temporarily unavailable.
        }
      } else if (event?.type === AUTH_EVENTS.SESSION_UPDATED) {
        const cached = getStoredUser();
        if (cached) {
          setUser(cached);
          setStatus(AUTH_STATUS.AUTHENTICATED);
        } else {
          try {
            const refreshedUser = await getCurrentUser();
            if (epoch !== authEpochRef.current) return;
            if (refreshedUser) {
              setUser(refreshedUser);
              setStatus(AUTH_STATUS.AUTHENTICATED);
            }
          } catch {
            // Preserve state if backend temporarily unavailable.
          }
        }
      } else if (event?.type === AUTH_EVENTS.LOGOUT) {
        authEpochRef.current += 1;
        setUser(null);
        setStatus(AUTH_STATUS.UNAUTHENTICATED);
      }
    });

    return () => unsubscribe();
  }, []);

  // Proactive background silent refresh loop (runs every 45s while authenticated)
  useEffect(() => {
    if (status !== AUTH_STATUS.AUTHENTICATED) return;

    const checkAndRefresh = async () => {
      const epoch = authEpochRef.current;
      const token = getAccessToken();
      const refreshToken = getRefreshToken();
      const canRefresh = Boolean(refreshToken) || hasRememberMePreference();
      if (canRefresh && (!token || isTokenExpiringSoon(token, 120))) {
        console.log("[AUTH] Access token missing or expiring within threshold; performing proactive silent refresh");
        try {
          await refreshAccessToken();
          if (epoch !== authEpochRef.current) return;
          const storedUser = getStoredUser();
          if (storedUser) {
            setUser(storedUser);
          }
        } catch (err) {
          if (epoch !== authEpochRef.current) return;
          const errStatus = err?.response?.status;
          if (errStatus === 401 || errStatus === 403) {
            console.log("[AUTH] Refresh token expired or revoked; clearing session");
            clearSession();
          } else {
            console.log("[AUTH] Proactive silent refresh deferred:", err?.message || err);
          }
        }
      }
    };

    const interval = setInterval(checkAndRefresh, 45000);
    return () => clearInterval(interval);
  }, [status, clearSession]);

  useEffect(() => {
    const handleVisibilityChange = async () => {
      if (document.visibilityState !== "visible" || status !== AUTH_STATUS.AUTHENTICATED) {
        return;
      }

      const now = Date.now();
      if (visibilityRevalidatingRef.current || now - lastVisibilityCheckRef.current < 2000) {
        return;
      }

      const token = getAccessToken();
      const refreshToken = getRefreshToken();
      const canRefresh = Boolean(refreshToken) || hasRememberMePreference();
      if (canRefresh && (!token || isTokenExpiringSoon(token, 120))) {
        const epoch = authEpochRef.current;
        visibilityRevalidatingRef.current = true;
        lastVisibilityCheckRef.current = now;
        console.log("[AUTH] Tab became active and token is expiring/expired; performing proactive refresh");
        try {
          await refreshAccessToken();
          if (epoch !== authEpochRef.current) return;
          if (!getStoredUser()) {
            const currentUser = await getCurrentUser();
            if (epoch !== authEpochRef.current) return;
            if (currentUser) {
              setUser(currentUser);
              setStatus(AUTH_STATUS.AUTHENTICATED);
            }
          }
        } catch (err) {
          if (epoch !== authEpochRef.current) return;
          const errStatus = err?.response?.status;
          if (errStatus === 401 || errStatus === 403) {
            console.log("[AUTH] Refresh failed with 401/403 on tab revisit; clearing session");
            clearSession();
          }
        } finally {
          visibilityRevalidatingRef.current = false;
        }
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleVisibilityChange);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleVisibilityChange);
    };
  }, [status, clearSession]);

  const login = async (credentials) => {
    const result = await loginService(credentials);
    if (result.success && !result.requiresPasswordChange) {
      authEpochRef.current += 1;
      setUser(result.user);
      setStatus(AUTH_STATUS.AUTHENTICATED);
      broadcastAuthEvent(AUTH_EVENTS.LOGIN, result.user);
    }
    return result;
  };

  const completeLogin = (nextUser) => {
    authEpochRef.current += 1;
    setUser(nextUser);
    setStatus(AUTH_STATUS.AUTHENTICATED);
    broadcastAuthEvent(AUTH_EVENTS.LOGIN, nextUser);
  };

  const completeRequiredPasswordChange = async (payload) => {
    const result = await completeTemporaryPasswordChange(payload);
    if (result.success) {
      authEpochRef.current += 1;
      setUser(result.user);
      setStatus(AUTH_STATUS.AUTHENTICATED);
      broadcastAuthEvent(AUTH_EVENTS.LOGIN, result.user);
    }
    return result;
  };

  const logout = async () => {
    console.log("[AUTH] Logging out");
    authEpochRef.current += 1;
    setUser(null);
    setStatus(AUTH_STATUS.UNAUTHENTICATED);
    try {
      await logoutService();
    } catch {
      clearAuthSession();
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        status,
        login,
        completeLogin,
        completeRequiredPasswordChange,
        logout,
        clearSession,
        isAuthenticated: status === AUTH_STATUS.AUTHENTICATED && Boolean(user),
        bootstrapping: status === AUTH_STATUS.INITIALIZING,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
