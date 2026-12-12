const rateLimit = require('express-rate-limit');

/**
 * Create rate-limit middleware configured for monitoring endpoints,
 * administrative actions, and brute-force protection on failed auth.
 * @param {ReturnType<import('../config').loadConfig>} config
 */
function createRateLimiters(config) {
  const publicLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: config.rateLimitMaxPublic,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: 'Too many monitoring requests from this IP. Please slow down and try again shortly.',
      code: 'RATE_LIMIT_PUBLIC'
    }
  });

  const adminActionLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: config.rateLimitMaxAdmin,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: 'Too many administrative simulation requests. Please wait a moment.',
      code: 'RATE_LIMIT_ADMIN'
    }
  });

  const authFailureLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: config.rateLimitMaxAuthFailures,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.statusCode !== 401,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: 'Too many failed authentication attempts. Please wait before trying again.',
      code: 'RATE_LIMIT_AUTH'
    }
  });

  return {
    publicLimiter,
    adminActionLimiter,
    authFailureLimiter
  };
}

module.exports = {
  createRateLimiters
};
