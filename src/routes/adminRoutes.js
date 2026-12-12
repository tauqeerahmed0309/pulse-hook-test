const express = require('express');

const VALID_UNSTABLE_MODES = new Set(['every-n', 'always-fail', 'always-pass']);
const VALID_FAIL_STATUSES = new Set([500, 502, 503, 504]);

/**
 * Ensure req.body (if sent) is a plain non-array JSON object.
 * @param {unknown} body
 * @returns {body is Record<string, unknown>}
 */
function isPlainObject(body) {
  return typeof body === 'object' && body !== null && !Array.isArray(body);
}

/**
 * Create administrative auth and simulation routes.
 * Every state-changing endpoint requires POST and valid DEMO_ADMIN_TOKEN auth.
 * @param {ReturnType<import('../config').loadConfig>} config
 * @param {ReturnType<import('../state').createSimulationState>} simulation
 * @param {ReturnType<import('../middleware/auth').createAdminAuth>} auth
 * @param {ReturnType<import('../middleware/rateLimiters').createRateLimiters>} limiters
 */
function createAdminRoutes(config, simulation, auth, limiters) {
  const router = express.Router();

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/api/admin/session', (req, res) => {
    const tokenConfigured = auth.isTokenConfigured();
    const authenticated = tokenConfigured && auth.hasValidSession(req);
    return res.status(200).json({
      authenticated,
      tokenConfigured
    });
  });

  router.post(
    '/api/admin/login',
    limiters.adminActionLimiter,
    limiters.authFailureLimiter,
    (req, res) => {
      if (!auth.requireConfiguredToken(res)) {
        return;
      }

      if (!isPlainObject(req.body)) {
        return res.status(400).json({
          error: 'Request body must be a JSON object containing token.',
          code: 'VALIDATION_ERROR'
        });
      }

      const { token } = req.body;
      if (typeof token !== 'string' || token.trim().length === 0 || token.length > 512) {
        return res.status(400).json({
          error: 'Please enter a valid administrator token.',
          code: 'VALIDATION_ERROR'
        });
      }

      if (!auth.safeCompareToken(token.trim(), config.adminToken)) {
        return res.status(401).json({
          error: 'Invalid administrator token.',
          code: 'INVALID_ADMIN_TOKEN'
        });
      }

      const sessionId = auth.createSession();
      auth.setSessionCookie(req, res, sessionId);
      simulation.addLog('ADMIN_LOGIN', 'admin-ui', 'Dashboard administrative controls unlocked');

      return res.status(200).json({
        authenticated: true,
        expiresInSeconds: Math.floor(config.sessionTtlMs / 1000)
      });
    }
  );

  router.post('/api/admin/logout', limiters.adminActionLimiter, (req, res) => {
    if (req.get('x-requested-with') !== 'XMLHttpRequest') {
      return res.status(403).json({
        error: 'Forbidden: missing required request header.',
        code: 'CSRF_VALIDATION_FAILED'
      });
    }

    const hadSession = auth.hasValidSession(req);
    auth.destroySession(req);
    auth.clearSessionCookie(req, res);

    if (hadSession) {
      simulation.addLog('ADMIN_LOGOUT', 'admin-ui', 'Dashboard administrative controls locked');
    }

    return res.status(200).json({
      authenticated: false
    });
  });

  const adminMiddleware = [
    limiters.adminActionLimiter,
    limiters.authFailureLimiter,
    auth.requireAdminAuth
  ];

  router.post('/api/simulate/fail', ...adminMiddleware, (req, res) => {
    const snapshot = simulation.simulateFailure(req.adminActor);
    return res.status(200).json({
      message: 'Simulated failure activated: /health now returns HTTP 503.',
      state: snapshot
    });
  });

  router.post('/api/simulate/recover', ...adminMiddleware, (req, res) => {
    const snapshot = simulation.recoverService(req.adminActor);
    return res.status(200).json({
      message: 'Service recovered: /health now returns HTTP 200.',
      state: snapshot
    });
  });

  router.post('/api/simulate/slow', ...adminMiddleware, (req, res) => {
    const body = req.body === undefined ? {} : req.body;
    if (!isPlainObject(body)) {
      return res.status(400).json({
        error: 'Request body must be a JSON object.',
        code: 'VALIDATION_ERROR'
      });
    }

    const allowedKeys = new Set(['enabled', 'delayMs', 'applyToHealth']);
    for (const key of Object.keys(body)) {
      if (!allowedKeys.has(key)) {
        return res.status(400).json({
          error: `Unsupported parameter: ${key}`,
          code: 'VALIDATION_ERROR'
        });
      }
    }

    let enabled = true;
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') {
        return res.status(400).json({
          error: 'enabled must be a boolean.',
          code: 'VALIDATION_ERROR'
        });
      }
      enabled = body.enabled;
    }

    let delayMs = config.defaultSlowDelayMs;
    if (body.delayMs !== undefined) {
      if (
        typeof body.delayMs !== 'number' ||
        !Number.isInteger(body.delayMs) ||
        body.delayMs < 500 ||
        body.delayMs > 30000
      ) {
        return res.status(400).json({
          error: 'delayMs must be an integer between 500 and 30000 milliseconds.',
          code: 'VALIDATION_ERROR'
        });
      }
      delayMs = body.delayMs;
    }

    let applyToHealth = false;
    if (body.applyToHealth !== undefined) {
      if (typeof body.applyToHealth !== 'boolean') {
        return res.status(400).json({
          error: 'applyToHealth must be a boolean.',
          code: 'VALIDATION_ERROR'
        });
      }
      applyToHealth = body.applyToHealth;
    }

    const snapshot = simulation.simulateSlow({ enabled, delayMs, applyToHealth }, req.adminActor);
    const message = snapshot.slowMode
      ? `Slow response simulation activated (${snapshot.slowDelayMs}ms delay).`
      : `Slow simulation disabled; /slow reset to ${snapshot.slowDelayMs}ms baseline.`;

    return res.status(200).json({
      message,
      state: snapshot
    });
  });

  router.post('/api/simulate/unstable', ...adminMiddleware, (req, res) => {
    if (!isPlainObject(req.body)) {
      return res.status(400).json({
        error: 'Request body must be a JSON object.',
        code: 'VALIDATION_ERROR'
      });
    }

    const allowedKeys = new Set(['mode', 'failEvery', 'failStatus', 'resetCounter']);
    for (const key of Object.keys(req.body)) {
      if (!allowedKeys.has(key)) {
        return res.status(400).json({
          error: `Unsupported parameter: ${key}`,
          code: 'VALIDATION_ERROR'
        });
      }
    }

    const { mode, failEvery, failStatus, resetCounter } = req.body;
    if (
      mode === undefined &&
      failEvery === undefined &&
      failStatus === undefined &&
      resetCounter === undefined
    ) {
      return res.status(400).json({
        error: 'Provide at least one setting: mode, failEvery, failStatus, or resetCounter.',
        code: 'VALIDATION_ERROR'
      });
    }

    if (mode !== undefined && (typeof mode !== 'string' || !VALID_UNSTABLE_MODES.has(mode))) {
      return res.status(400).json({
        error: 'mode must be one of: every-n, always-fail, always-pass.',
        code: 'VALIDATION_ERROR'
      });
    }

    if (
      failEvery !== undefined &&
      (typeof failEvery !== 'number' ||
        !Number.isInteger(failEvery) ||
        failEvery < 1 ||
        failEvery > 100)
    ) {
      return res.status(400).json({
        error: 'failEvery must be an integer between 1 and 100.',
        code: 'VALIDATION_ERROR'
      });
    }

    if (
      failStatus !== undefined &&
      (typeof failStatus !== 'number' || !VALID_FAIL_STATUSES.has(failStatus))
    ) {
      return res.status(400).json({
        error: 'failStatus must be one of: 500, 502, 503, 504.',
        code: 'VALIDATION_ERROR'
      });
    }

    if (resetCounter !== undefined && typeof resetCounter !== 'boolean') {
      return res.status(400).json({
        error: 'resetCounter must be a boolean.',
        code: 'VALIDATION_ERROR'
      });
    }

    const snapshot = simulation.configureUnstable(
      { mode, failEvery, failStatus, resetCounter },
      req.adminActor
    );

    return res.status(200).json({
      message: 'Updated /api/unstable configuration.',
      state: snapshot
    });
  });

  router.post('/api/simulate/reset', ...adminMiddleware, (req, res) => {
    const snapshot = simulation.reset(req.adminActor);
    return res.status(200).json({
      message: 'All simulation settings reset to default healthy state.',
      state: snapshot
    });
  });

  router.all('/api/simulate/*', (req, res, next) => {
    if (req.method === 'POST') {
      return next();
    }
    res.set('Allow', 'POST');
    return res.status(405).json({
      error: 'Method not allowed. Simulation controls accept POST requests only.',
      code: 'METHOD_NOT_ALLOWED'
    });
  });

  return router;
}

module.exports = {
  createAdminRoutes
};
