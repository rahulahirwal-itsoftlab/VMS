import authService from "./auth.service.js";
import { AUTH_MESSAGES } from "./auth.constants.js";
import asyncHandler from "../../middleware/asyncHandler.middleware.js";
import { ACCESS_TOKEN_TTL_MS, REFRESH_TOKEN_TTL_MS } from "../../utils/jwt.js";

const getCookieOptions = (req = null, maxAgeMs = REFRESH_TOKEN_TTL_MS) => {
  const isProduction = process.env.NODE_ENV === 'production';
  const isHttps = req?.secure || req?.headers?.['x-forwarded-proto'] === 'https';
  const secure = isProduction || Boolean(isHttps);
  return {
    httpOnly: true,
    secure,
    sameSite: secure ? 'none' : 'lax',
    path: '/',
    maxAge: maxAgeMs,
  };
};

const setAuthCookies = (req, res, accessToken, refreshToken) => {
  if (accessToken) {
    res.cookie('vms_access_token', accessToken, getCookieOptions(req, ACCESS_TOKEN_TTL_MS));
  }
  if (refreshToken) {
    res.cookie('vms_refresh_token', refreshToken, getCookieOptions(req, REFRESH_TOKEN_TTL_MS));
  }
};

/**
 * @class AuthController
 * @description Handles HTTP requests for authentication, such as login, logout, and token refreshing.
 */
class AuthController {
  /**
   * @desc    Authenticate user & get token
   * @route   POST /api/v1/auth/login
   * @access  Public
   */
  login = asyncHandler(async (req, res) => {
    console.log("[AUTH] Login request received");
    const { email, password, selectedRole } = req.body;
    const result = await authService.login(
      email,
      password,
      {
        userAgent: req.headers['user-agent'],
        ipAddress: req.ip,
        selectedRole,
      },
    );
    if (result.requiresPasswordChange) {
      return res.status(200).json({
        success: true,
        message: 'Password change required before accessing VMS.',
        data: result,
      });
    }

    setAuthCookies(req, res, result.accessToken, result.refreshToken);

    const safeData = {
      user: result.user,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    };

    console.log("[AUTH] Login successful");
    res.status(200).json({
      success: true,
      message: AUTH_MESSAGES.LOGIN_SUCCESS,
      data: safeData,
    });
  });

  /**
   * @desc    Log user out
   * @route   POST /api/v1/auth/logout
   * @access  Private
   */
  logout = asyncHandler(async (req, res) => {
    console.log("[AUTH] Explicit logout requested");
    const cookieToken = req.cookies?.vms_refresh_token;
    const bodyToken = req.body?.refreshToken;
    const refreshToken = cookieToken || bodyToken;
    const message = await authService.logout(req.user.id, refreshToken);
    if (cookieToken && bodyToken && cookieToken !== bodyToken) {
      await authService.logout(req.user.id, bodyToken).catch(() => {});
    }
    const { maxAge: _ignored, ...clearOpts } = getCookieOptions(req);
    res.clearCookie('vms_access_token', clearOpts);
    res.clearCookie('vms_refresh_token', clearOpts);
    console.log("[AUTH] Logout completed");
    res.status(200).json({ success: true, message });
  });

  /**
   * @desc    Refresh access token
   * @route   POST /api/v1/auth/refresh-token
   * @access  Public
   */
  refreshToken = asyncHandler(async (req, res) => {
    console.log("[AUTH] Refresh request received");
    const bodyToken = req.body?.refreshToken;
    const cookieToken = req.cookies?.vms_refresh_token;
    const meta = {
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    };

    let result;
    const primaryToken = bodyToken || cookieToken;
    const fallbackToken = bodyToken && cookieToken && bodyToken !== cookieToken ? cookieToken : null;

    try {
      result = await authService.refreshToken(primaryToken, meta);
    } catch (err) {
      if (fallbackToken && err?.statusCode === 401) {
        console.log("[AUTH] Primary refresh token attempt failed; trying fallback cookie token");
        result = await authService.refreshToken(fallbackToken, meta);
      } else {
        throw err;
      }
    }

    const { accessToken, refreshToken, user } = result;

    setAuthCookies(req, res, accessToken, refreshToken);

    res.status(200).json({
      success: true,
      message: AUTH_MESSAGES.REFRESH_SUCCESS,
      data: { accessToken, refreshToken, user },
    });
  });

  /**
   * @desc    Get current user profile
   * @route   GET /api/v1/auth/profile
   * @access  Private
   */
  getProfile = asyncHandler(async (req, res) => {
    const profile = await authService.getProfile(req.user.id);
    res.status(200).json({ success: true, data: profile });
  });

  /**
   * @desc    Change user password
   * @route   PUT /api/v1/auth/password
   * @access  Private
   */
  changePassword = asyncHandler(async (req, res) => {
    const { oldPassword, newPassword } = req.body;
    const message = await authService.changePassword(
      req.user.id,
      oldPassword,
      newPassword,
    );
    res.status(200).json({ success: true, message });
  });

  forgotPassword = asyncHandler(async (req, res) => {
    const { email } = req.body;
    console.log(`\n[HTTP ROUTE] 👉 POST /api/v1/auth/forgot-password - Incoming request for email: ${email || 'none'}`);

    const message = await authService.forgotPassword(email);

    console.log(`[HTTP ROUTE] ✅ POST /api/v1/auth/forgot-password - Responding 200 OK`);
    return res.status(200).json({
      success: true,
      message: message || "OTP sent successfully",
    });
  });

  verifyOtp = asyncHandler(async (req, res) => {
    const { email, otp } = req.body;
    console.log(`\n[HTTP ROUTE] 👉 POST /api/v1/auth/verify-otp - Incoming request for email: ${email || 'none'}`);

    const message = await authService.verifyOtp(email, otp);

    console.log(`[HTTP ROUTE] ✅ POST /api/v1/auth/verify-otp - Responding 200 OK`);
    res.status(200).json({ success: true, message });
  });

  resetPassword = asyncHandler(async (req, res) => {
    const { email, otp, newPassword } = req.body;
    console.log(`\n[HTTP ROUTE] 👉 POST /api/v1/auth/reset-password - Incoming request for email: ${email || 'none'}`);

    const message = await authService.resetPassword(
      email,
      otp,
      newPassword,
    );

    console.log(`[HTTP ROUTE] ✅ POST /api/v1/auth/reset-password - Responding 200 OK`);
    res.status(200).json({ success: true, message });
  });

  completeTemporaryPasswordChange = asyncHandler(async (req, res) => {
    const { passwordChangeToken, newPassword } = req.body;
    const result = await authService.completeTemporaryPasswordChange(passwordChangeToken, newPassword);
    setAuthCookies(req, res, result.accessToken, result.refreshToken);

    res.status(200).json({
      success: true,
      message: 'Password changed successfully.',
      data: {
        user: result.user,
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      },
    });
  });

  validateActivationToken = asyncHandler(async (req, res) => {
    const data = await authService.validateActivationToken(req.query.token);
    res.status(200).json({ success: true, data });
  });

  setPassword = asyncHandler(async (req, res) => {
    const user = await authService.setPassword(req.body.token, req.body.newPassword);
    res.status(200).json({ success: true, message: 'Password set successfully. You can now log in.', data: user });
  });

  activateAccount = asyncHandler(async (req, res) => {
    const user = await authService.activateAccount(req.body.token, req.body.newPassword);
    res.status(200).json({ success: true, message: 'Account activated successfully.', data: user });
  });

  resendActivation = asyncHandler(async (req, res) => {
    const message = await authService.resendActivation(
      req.body.email,
      req.user || null,
      req.ip,
      req.headers['user-agent'],
    );
    res.status(200).json({ success: true, message });
  });
}

export default new AuthController();
