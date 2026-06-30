// middleware/rateLimiter.js

import rateLimit from "express-rate-limit";

const commonConfig = {
  standardHeaders: true,
  legacyHeaders: false,
};

// Login Limiter
export const loginLimiter = rateLimit({
  ...commonConfig,

  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,

  // Only count failed login attempts
  skipSuccessfulRequests: true,

  message: {
    success: false,
    message:
      "Too many failed login attempts. Please try again after 15 minutes.",
  },
});

// Register Limiter
export const registerLimiter = rateLimit({
  ...commonConfig,

  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3,

  message: {
    success: false,
    message: "Too many registration attempts. Please try again later.",
  },
});

// Refresh Token Limiter
export const refreshLimiter = rateLimit({
  ...commonConfig,

  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,

  message: {
    success: false,
    message: "Too many token refresh requests. Please login again.",
  },
});

// Forgot Password Limiter
export const forgotPasswordLimiter = rateLimit({
  ...commonConfig,

  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3,

  message: {
    success: false,
    message: "Too many password reset requests. Please try again later.",
  },
});
