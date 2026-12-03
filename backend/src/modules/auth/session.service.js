import prisma from "../../config/prisma.js";
import ApiError from "../../utils/ApiError.js";
import {
  REFRESH_TOKEN_TTL_MS,
  generateAccessToken,
  generateAuthTokens,
  hashToken,
  verifyRefreshTokenDetailed,
} from "../../utils/jwt.js";
import { AUTH_MESSAGES } from "./auth.constants.js";
import { USER_ACCOUNT_STATUS } from "../users/user-status.constants.js";

const CONCURRENT_REFRESH_GRACE_MS = 45 * 1000;

const createAuthError = (statusCode, message, code) => {
  const err = new ApiError(statusCode, message);
  err.code = code;
  return err;
};

export { REFRESH_TOKEN_TTL_MS };

class SessionService {
  /**
   * Creates a new user session and stores the hashed refresh token in the database.
   */
  async createSession({ userId, refreshToken, userAgent = null, ipAddress = null }) {
    const tokenHash = hashToken(refreshToken);
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

    const session = await prisma.userSession.create({
      data: {
        user_id: userId,
        token_hash: tokenHash,
        expires_at: expiresAt,
        user_agent: userAgent,
        ip_address: ipAddress,
      },
    });
    console.log("[AUTH] Login session created");
    return session;
  }

  /**
   * Validates the browser refresh session and issues a new access token and refresh token (sliding expiration).
   */
  async rotateSession({ oldRefreshToken, userAgent = null, ipAddress = null }) {
    if (!oldRefreshToken || typeof oldRefreshToken !== 'string') {
      console.log("[AUTH] Refresh request missing session token");
      throw createAuthError(401, AUTH_MESSAGES.UNAUTHORIZED, 'REFRESH_TOKEN_MISSING');
    }

    const verification = verifyRefreshTokenDetailed(oldRefreshToken);
    if (!verification.valid || !verification.decoded?.id) {
      const isExpired = verification.reason === 'EXPIRED';
      console.log(`[AUTH] Refresh token ${isExpired ? 'expired' : 'invalid'}`);
      throw createAuthError(
        401,
        isExpired ? 'Session expired. Please log in again.' : AUTH_MESSAGES.UNAUTHORIZED,
        verification.code || (isExpired ? 'REFRESH_TOKEN_EXPIRED' : 'INVALID_REFRESH_TOKEN'),
      );
    }

    const oldHash = hashToken(oldRefreshToken);
    const now = new Date();

    const session = await prisma.userSession.findUnique({
      where: { token_hash: oldHash },
      include: { user: true },
    });

    if (session) {
      const user = session.user;
      if (!user || user.status !== USER_ACCOUNT_STATUS.ACTIVE || user.deleted_at !== null) {
        console.log("[AUTH] Refresh session rejected for inactive account");
        throw createAuthError(401, AUTH_MESSAGES.UNAUTHORIZED, 'UNAUTHENTICATED');
      }

      if (session.revoked_at) {
        console.log("[AUTH] Session revoked");
        throw createAuthError(401, 'Session expired or invalidated. Please log in again.', 'SESSION_REVOKED');
      }

      if (session.expires_at < now) {
        console.log("[AUTH] Session expired");
        throw createAuthError(401, 'Session expired. Please log in again.', 'REFRESH_TOKEN_EXPIRED');
      }

      const { accessToken, refreshToken: newRefreshToken } = generateAuthTokens(user.id, user.role);
      const newHash = hashToken(newRefreshToken);
      const newExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

      await prisma.userSession.update({
        where: { id: session.id },
        data: {
          token_hash: newHash,
          replaced_by: oldHash,
          expires_at: newExpiresAt,
          user_agent: userAgent || session.user_agent,
          ip_address: ipAddress || session.ip_address,
          updated_at: now,
        },
      });

      await prisma.user.update({
        where: { id: user.id },
        data: { refresh_token: newRefreshToken },
      }).catch(() => {});

      console.log("[AUTH] Sliding session window extended & tokens renewed");
      return { accessToken, refreshToken: newRefreshToken, user };
    }

    // Concurrent multi-tab / reload grace check ONLY for this exact replaced token within 45s.
    const replacedSession = await prisma.userSession.findFirst({
      where: {
        replaced_by: oldHash,
      },
      include: { user: true },
      orderBy: { updated_at: 'desc' },
    });

    if (replacedSession) {
      if (replacedSession.revoked_at) {
        console.log("[AUTH] Replaced refresh token belongs to a revoked session");
        throw createAuthError(401, 'Session expired or invalidated. Please log in again.', 'SESSION_REVOKED');
      }

      if (replacedSession.expires_at < now) {
        console.log("[AUTH] Replaced refresh session expired");
        throw createAuthError(401, 'Session expired. Please log in again.', 'REFRESH_TOKEN_EXPIRED');
      }

      const user = replacedSession.user;
      if (!user || user.status !== USER_ACCOUNT_STATUS.ACTIVE || user.deleted_at !== null) {
        throw createAuthError(401, AUTH_MESSAGES.UNAUTHORIZED, 'UNAUTHENTICATED');
      }

      const updatedAtMs = replacedSession.updated_at ? new Date(replacedSession.updated_at).getTime() : 0;
      const withinGraceWindow = updatedAtMs > 0 && (now.getTime() - updatedAtMs) <= CONCURRENT_REFRESH_GRACE_MS;

      if (!withinGraceWindow) {
        console.log("[AUTH] Stale refresh token presented outside grace window");
        throw createAuthError(401, 'Session expired or invalidated. Please log in again.', 'REFRESH_TOKEN_REUSED');
      }

      // Preserve the already-issued current refresh token on concurrent duplicate requests so neither tab invalidates the other.
      if (user.refresh_token && hashToken(user.refresh_token) === replacedSession.token_hash) {
        const accessToken = generateAccessToken(user.id, user.role);
        console.log("[AUTH] Concurrent refresh served within grace window while preserving current refresh token");
        return { accessToken, refreshToken: user.refresh_token, user };
      }

      const { accessToken, refreshToken: newRefreshToken } = generateAuthTokens(user.id, user.role);
      const newHash = hashToken(newRefreshToken);
      const newExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

      await prisma.userSession.update({
        where: { id: replacedSession.id },
        data: {
          token_hash: newHash,
          replaced_by: oldHash,
          expires_at: newExpiresAt,
          user_agent: userAgent || replacedSession.user_agent,
          ip_address: ipAddress || replacedSession.ip_address,
          updated_at: now,
        },
      });

      await prisma.user.update({
        where: { id: user.id },
        data: { refresh_token: newRefreshToken },
      }).catch(() => {});

      console.log("[AUTH] Concurrent grace refresh renewed tokens");
      return { accessToken, refreshToken: newRefreshToken, user };
    }

    console.log("[AUTH] Refresh session revoked or not found");
    throw createAuthError(401, AUTH_MESSAGES.UNAUTHORIZED, 'SESSION_REVOKED');
  }

  /**
   * Revokes a specific session by refresh token (used on logout).
   */
  async revokeSessionByToken(refreshToken) {
    if (!refreshToken) return;
    const tokenHash = hashToken(refreshToken);

    await prisma.userSession.updateMany({
      where: {
        OR: [
          { token_hash: tokenHash },
          { replaced_by: tokenHash },
        ],
        revoked_at: null,
      },
      data: {
        revoked_at: new Date(),
      },
    }).catch(() => {});
    console.log("[AUTH] Session revoked");
  }

  /**
   * Revokes all active sessions for a given user (used on password change / account lock).
   */
  async revokeAllUserSessions(userId) {
    if (!userId) return;
    await prisma.userSession.updateMany({
      where: {
        user_id: userId,
        revoked_at: null,
      },
      data: {
        revoked_at: new Date(),
      },
    }).catch(() => {});
  }
}

export default new SessionService();
