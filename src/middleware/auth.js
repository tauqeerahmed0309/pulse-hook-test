const crypto = require('crypto');

const SESSION_COOKIE_NAME = 'pulsehook_admin_session';
const MAX_ACTIVE_SESSIONS = 100;

/**
 * Constant-time token comparison using SHA-256 digests so lengths never leak.
 * @param {unknown} provided
 * @param {string} expected
 * @returns {boolean}
 */
function safeCompareToken(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !expected) {
    return false;
  }
  const providedDigest = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

/**
 * Safely parse Cookie header into a key/value map.
 * @param {string | undefined} cookieHeader
 * @returns {Record<string, string>}
 */
function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') {
    return cookies;
  }

  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

/**
 * Extract bearer or X-Admin-Token header if explicitly provided.
 * @param {import('express').Request} req
 * @returns {{ present: boolean, token: string | null }}
 */
function extractHeaderToken(req) {
  const xAdminToken = req.get('x-admin-token');
  if (typeof xAdminToken === 'string' && xAdminToken.length > 0) {
    return { present: true, token: xAdminToken.trim() };
  }

  const authHeader = req.get('authorization');
  if (typeof authHeader === 'string' && authHeader.length > 0) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match && match[1]) {
      return { present: true, token: match[1].trim() };
    }
    return { present: true, token: '' };
  }

  return { present: false, token: null };
}

/**
 * Verify same-origin + custom header defense for cookie-authenticated mutations.
 * @param {import('express').Request} req
 * @returns {boolean}
 */
function passesCookieCsrfChecks(req) {
  if (req.get('x-requested-with') !== 'XMLHttpRequest') {
    return false;
  }

  const host = req.get('host');
  if (!host) {
    return false;
  }

  const origin = req.get('origin');
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }

  const referer = req.get('referer');
  if (referer) {
    try {
      return new URL(referer).host === host;
    } catch {
      return false;
    }
  }

  return true;
}

/**
 * Factory for admin authentication middleware and session management.
 * @param {ReturnType<import('../config').loadConfig>} config
 */
function createAdminAuth(config) {
  const sessions = new Map();

  function pruneExpiredSessions() {
    const now = Date.now();
    for (const [id, session] of sessions.entries()) {
      if (session.expiresAt <= now) {
        sessions.delete(id);
      }
    }
  }

  function createSession() {
    pruneExpiredSessions();
    if (sessions.size >= MAX_ACTIVE_SESSIONS) {
      const oldestKey = sessions.keys().next().value;
      if (oldestKey) {
        sessions.delete(oldestKey);
      }
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    sessions.set(sessionId, {
      createdAt: now,
      expiresAt: now + config.sessionTtlMs
    });
    return sessionId;
  }

  function getSessionIdFromRequest(req) {
    const cookies = parseCookies(req.headers.cookie);
    const raw = cookies[SESSION_COOKIE_NAME];
    if (!raw || !/^[a-f0-9]{64}$/i.test(raw)) {
      return null;
    }
    return raw;
  }

  function hasValidSession(req) {
    const sessionId = getSessionIdFromRequest(req);
    if (!sessionId) return false;
    const session = sessions.get(sessionId);
    if (!session) return false;
    if (session.expiresAt <= Date.now()) {
      sessions.delete(sessionId);
      return false;
    }
    return true;
  }

  function destroySession(req) {
    const sessionId = getSessionIdFromRequest(req);
    if (sessionId) {
      sessions.delete(sessionId);
    }
  }

  function buildCookieHeader(req, value, maxAgeSeconds) {
    const attrs = [
      `${SESSION_COOKIE_NAME}=${value}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${maxAgeSeconds}`
    ];
    if (req.secure) {
      attrs.push('Secure');
    }
    return attrs.join('; ');
  }

  function setSessionCookie(req, res, sessionId) {
    const maxAgeSeconds = Math.floor(config.sessionTtlMs / 1000);
    res.setHeader('Set-Cookie', buildCookieHeader(req, sessionId, maxAgeSeconds));
  }

  function clearSessionCookie(req, res) {
    res.setHeader('Set-Cookie', buildCookieHeader(req, '', 0));
  }

  function isTokenConfigured() {
    return Boolean(config.adminToken);
  }

  function requireConfiguredToken(res) {
    if (!isTokenConfigured()) {
      res.status(503).json({
        error: 'Administrator controls are disabled because DEMO_ADMIN_TOKEN is not configured on the server.',
        code: 'ADMIN_TOKEN_UNCONFIGURED'
      });
      return false;
    }
    return true;
  }

  function requireAdminAuth(req, res, next) {
    if (!requireConfiguredToken(res)) {
      return;
    }

    const headerAuth = extractHeaderToken(req);
    if (headerAuth.present) {
      if (safeCompareToken(headerAuth.token, config.adminToken)) {
        req.adminActor = 'admin-api';
        return next();
      }
      return res.status(401).json({
        error: 'Unauthorized: invalid administrator token.',
        code: 'INVALID_ADMIN_TOKEN'
      });
    }

    if (hasValidSession(req)) {
      if (!passesCookieCsrfChecks(req)) {
        return res.status(403).json({
          error: 'Forbidden: missing required same-origin request headers.',
          code: 'CSRF_VALIDATION_FAILED'
        });
      }
      req.adminActor = 'admin-ui';
      return next();
    }

    return res.status(401).json({
      error: 'Unauthorized: provide a valid DEMO_ADMIN_TOKEN or unlock controls in the dashboard.',
      code: 'ADMIN_AUTH_REQUIRED'
    });
  }

  return {
    safeCompareToken,
    extractHeaderToken,
    createSession,
    hasValidSession,
    destroySession,
    setSessionCookie,
    clearSessionCookie,
    isTokenConfigured,
    requireConfiguredToken,
    requireAdminAuth
  };
}

module.exports = {
  createAdminAuth,
  safeCompareToken
};
