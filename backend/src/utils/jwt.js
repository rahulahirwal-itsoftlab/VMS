import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { UserEntity } from '../zodSchema/index.js';
import { getPermissionsForRole } from '../modules/auth/role-permissions.js';

// These would typically be loaded from process.env in a production environment
export const ACCESS_TOKEN_SECRET = process.env.ACCESS_TOKEN_SECRET || process.env.JWT_SECRET || 'vms_access_secret_key_2024';
export const REFRESH_TOKEN_SECRET = process.env.REFRESH_TOKEN_SECRET || 'vms_refresh_secret_key_2024';
export const ACCESS_TOKEN_EXPIRY = process.env.ACCESS_TOKEN_EXPIRY || process.env.JWT_EXPIRES_IN || '15m';
export const REFRESH_TOKEN_EXPIRY = process.env.REFRESH_TOKEN_EXPIRY || process.env.REFRESH_TOKEN_EXPIRES_IN || '7d';
const PASSWORD_CHANGE_TOKEN_EXPIRY = process.env.PASSWORD_CHANGE_TOKEN_EXPIRY || '15m';
const PASSWORD_CHANGE_PURPOSE = 'PASSWORD_CHANGE_REQUIRED';

export const parseExpiryToMs = (expiryStr, fallbackMs) => {
  if (typeof expiryStr === 'number' && Number.isFinite(expiryStr) && expiryStr > 0) {
    return expiryStr * 1000;
  }
  if (!expiryStr) return fallbackMs;
  const match = String(expiryStr).trim().match(/^(\d+)([smhd])$/i);
  if (!match) return fallbackMs;
  const val = parseInt(match[1], 10);
  const unit = match[2].toLowerCase();
  if (unit === 's') return val * 1000;
  if (unit === 'm') return val * 60 * 1000;
  if (unit === 'h') return val * 60 * 60 * 1000;
  if (unit === 'd') return val * 24 * 60 * 60 * 1000;
  return fallbackMs;
};

export const ACCESS_TOKEN_TTL_MS = parseExpiryToMs(ACCESS_TOKEN_EXPIRY, 15 * 60 * 1000);
export const REFRESH_TOKEN_TTL_MS = parseExpiryToMs(REFRESH_TOKEN_EXPIRY, 7 * 24 * 60 * 60 * 1000);

/**
 * Computes SHA-256 hash of a raw token for secure database storage.
 * @param {string} token
 * @returns {string} hex digest hash
 */
export const hashToken = (token) => {
  if (!token || typeof token !== 'string') return '';
  return crypto.createHash('sha256').update(token).digest('hex');
};

/**
 * Generates a short-lived Access Token for a user.
 * @param {string} userId - Unique identifier for the user.
 * @param {string} role - User role for RBAC.
 * @returns {string} Signed JWT access token.
 */
export const generateAccessToken = (userId, role) => {
  const idField = UserEntity.columns.ID;
  const roleField = UserEntity.columns.ROLE;
  const permissions = getPermissionsForRole(role);

  return jwt.sign(
    { [idField]: userId, [roleField]: role, permissions, type: 'access', jti: crypto.randomUUID() },
    ACCESS_TOKEN_SECRET,
    { expiresIn: ACCESS_TOKEN_EXPIRY },
  );
};

/**
 * Generates both Access and Refresh tokens for a user.
 * @param {string} userId - Unique identifier for the user.
 * @param {string} role - User role for RBAC.
 * @returns {object} Object containing accessToken and refreshToken.
 */
export const generateAuthTokens = (userId, role, extra = {}) => {
  const idField = UserEntity.columns.ID;
<<<<<<< HEAD
  const roleField = UserEntity.columns.ROLE;
  const permissions = getPermissionsForRole(role);
  const orgId = extra.org_id || extra.OrgID || extra.orgId;

  const payload = {
    [idField]: userId,
    [roleField]: role,
    permissions,
    ...(orgId ? { org_id: orgId, OrgID: orgId } : {}),
  };

  const accessToken = jwt.sign(
    payload,
    ACCESS_TOKEN_SECRET,
    { expiresIn: ACCESS_TOKEN_EXPIRY },
  );

  const refreshToken = jwt.sign(
    { [idField]: userId, ...(orgId ? { org_id: orgId, OrgID: orgId } : {}) },
    REFRESH_TOKEN_SECRET,
    {
      expiresIn: REFRESH_TOKEN_EXPIRY,
    },
  );

=======
  const accessToken = generateAccessToken(userId, role);

  const refreshToken = jwt.sign(
    { [idField]: userId, type: 'refresh', jti: crypto.randomUUID() },
    REFRESH_TOKEN_SECRET,
    { expiresIn: REFRESH_TOKEN_EXPIRY },
  );

>>>>>>> 541c8ed96bc09d1383963829667aa78aa3fd1add
  return { accessToken, refreshToken };
};

/**
 * Verifies an access token and distinguishes expired tokens from invalid/wrong-purpose tokens.
 */
export const verifyAccessTokenDetailed = (token) => {
  if (!token || typeof token !== 'string') {
    return { valid: false, reason: 'INVALID', code: 'INVALID_TOKEN' };
  }
  try {
    const decoded = jwt.verify(token, ACCESS_TOKEN_SECRET);
    if (!decoded || decoded.purpose === PASSWORD_CHANGE_PURPOSE || decoded.type === 'refresh') {
      return { valid: false, reason: 'INVALID', code: 'INVALID_TOKEN' };
    }
    return { valid: true, decoded };
  } catch (error) {
    if (error?.name === 'TokenExpiredError') {
      return { valid: false, reason: 'EXPIRED', code: 'TOKEN_EXPIRED' };
    }
    return { valid: false, reason: 'INVALID', code: 'INVALID_TOKEN' };
  }
};

/**
 * Verifies an access token.
 * @param {string} token - JWT access token.
 * @returns {object|null} Decoded payload or null if invalid.
 */
export const verifyAccessToken = (token) => {
  const result = verifyAccessTokenDetailed(token);
  return result.valid ? result.decoded : null;
};

/**
 * Verifies a refresh token and distinguishes expired tokens from invalid/wrong-purpose tokens.
 */
export const verifyRefreshTokenDetailed = (token) => {
  if (!token || typeof token !== 'string') {
    return { valid: false, reason: 'INVALID', code: 'INVALID_REFRESH_TOKEN' };
  }
  try {
    const decoded = jwt.verify(token, REFRESH_TOKEN_SECRET);
    if (!decoded || decoded.purpose === PASSWORD_CHANGE_PURPOSE || decoded.type === 'access') {
      return { valid: false, reason: 'INVALID', code: 'INVALID_REFRESH_TOKEN' };
    }
    return { valid: true, decoded };
  } catch (error) {
    if (error?.name === 'TokenExpiredError') {
      return { valid: false, reason: 'EXPIRED', code: 'REFRESH_TOKEN_EXPIRED' };
    }
    return { valid: false, reason: 'INVALID', code: 'INVALID_REFRESH_TOKEN' };
  }
};

/**
 * Verifies a refresh token.
 * @param {string} token - JWT refresh token.
 * @returns {object|null} Decoded payload or null if invalid.
 */
export const verifyRefreshToken = (token) => {
  const result = verifyRefreshTokenDetailed(token);
  return result.valid ? result.decoded : null;
};

export const generatePasswordChangeToken = (userId) => {
  const idField = UserEntity.columns.ID;
  return jwt.sign(
    { [idField]: userId, purpose: PASSWORD_CHANGE_PURPOSE },
    ACCESS_TOKEN_SECRET,
    { expiresIn: PASSWORD_CHANGE_TOKEN_EXPIRY },
  );
};

export const verifyPasswordChangeToken = (token) => {
  try {
    const decoded = jwt.verify(token, ACCESS_TOKEN_SECRET);
    return decoded?.purpose === PASSWORD_CHANGE_PURPOSE ? decoded : null;
  } catch {
    return null;
  }
};
