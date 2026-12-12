const express = require('express');

/**
 * Delay execution for `ms` milliseconds while cleaning up cleanly if the client disconnects.
 * @param {number} ms
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<boolean>} true if delay completed while client remained connected
 */
function waitForDelay(ms, req, res) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;

    function cleanup() {
      req.off('aborted', onAbort);
      res.off('close', onClose);
    }

    function onAbort() {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      cleanup();
      resolve(false);
    }

    function onClose() {
      if (!res.writableEnded) {
        onAbort();
      }
    }

    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(true);
    }, ms);

    req.on('aborted', onAbort);
    res.on('close', onClose);
  });
}

/**
 * Create public monitoring routes used by PulseHook and the dashboard live probes.
 * @param {ReturnType<import('../config').loadConfig>} config
 * @param {ReturnType<import('../state').createSimulationState>} simulation
 */
function createMonitorRoutes(config, simulation) {
  const router = express.Router();

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/health', async (req, res) => {
    const startNs = process.hrtime.bigint();

    if (simulation.state.slowMode && simulation.state.slowApplyToHealth) {
      const completed = await waitForDelay(simulation.state.slowDelayMs, req, res);
      if (!completed) return;
    }

    const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    const isHealthy = simulation.state.healthy;
    const statusCode = isHealthy ? 200 : 503;

    simulation.recordHit('/health', statusCode, durationMs);

    return res.status(statusCode).json({
      status: isHealthy ? 'healthy' : 'unhealthy',
      healthy: isHealthy,
      httpStatus: statusCode,
      mode: simulation.getSimulationMode(),
      service: config.serviceSlug,
      uptimeSeconds: simulation.getUptimeSeconds(),
      checks: {
        server: 'ok',
        simulatedFailure: !isHealthy,
        slowMode: simulation.state.slowMode,
        slowDelayMs: simulation.state.slowDelayMs,
        slowAppliedToHealth: simulation.state.slowApplyToHealth,
        unstableMode: simulation.state.unstable.mode
      },
      timestamp: new Date().toISOString()
    });
  });

  router.get('/api/status', (_req, res) => {
    const startNs = process.hrtime.bigint();
    const snapshot = simulation.getSnapshot();
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;

    simulation.recordHit('/api/status', 200, durationMs);

    return res.status(200).json({
      status: snapshot.status,
      healthy: snapshot.healthy,
      service: {
        name: config.serviceName,
        slug: config.serviceSlug,
        version: config.version,
        environment: config.nodeEnv,
        uptimeSeconds: snapshot.uptimeSeconds,
        startedAt: snapshot.startedAt
      },
      simulation: {
        mode: snapshot.mode,
        modeLabel: snapshot.modeLabel,
        healthy: snapshot.healthy,
        slowMode: snapshot.slowMode,
        slowDelayMs: snapshot.slowDelayMs,
        slowApplyToHealth: snapshot.slowApplyToHealth,
        unstable: snapshot.unstable,
        lastUpdatedAt: snapshot.lastUpdatedAt
      },
      metrics: snapshot.metrics,
      activityLog: snapshot.activityLog,
      timestamp: new Date().toISOString()
    });
  });

  router.get('/keyword', (_req, res) => {
    const startNs = process.hrtime.bigint();
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    simulation.recordHit('/keyword', 200, durationMs);

    return res.status(200).json({
      status: 'ok',
      keyword: config.keywordToken,
      message: `Keyword check active: ${config.keywordToken}`,
      service: config.serviceSlug,
      timestamp: new Date().toISOString()
    });
  });

  router.get('/fail', (_req, res) => {
    const startNs = process.hrtime.bigint();
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    simulation.recordHit('/fail', 503, durationMs);

    return res.status(503).json({
      status: 'failed',
      healthy: false,
      httpStatus: 503,
      error: 'Dedicated failure endpoint triggered',
      service: config.serviceSlug,
      timestamp: new Date().toISOString()
    });
  });

  router.get('/slow', async (req, res) => {
    const startNs = process.hrtime.bigint();
    const targetDelayMs = simulation.state.slowDelayMs;

    const completed = await waitForDelay(targetDelayMs, req, res);
    if (!completed) return;

    const actualElapsedMs = Number((Number(process.hrtime.bigint() - startNs) / 1e6).toFixed(2));
    simulation.recordHit('/slow', 200, actualElapsedMs);

    return res.status(200).json({
      status: 'ok',
      delayed: true,
      delayMs: targetDelayMs,
      actualElapsedMs,
      slowModeSimulated: simulation.state.slowMode,
      service: config.serviceSlug,
      timestamp: new Date().toISOString()
    });
  });

  router.get('/api/unstable', (_req, res) => {
    const startNs = process.hrtime.bigint();
    const result = simulation.nextUnstableResult();
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;

    simulation.recordHit('/api/unstable', result.statusCode, durationMs);

    const payload = {
      status: result.healthy ? 'healthy' : 'failed',
      healthy: result.healthy,
      httpStatus: result.statusCode,
      requestNumber: result.requestNumber,
      mode: result.mode,
      failEvery: result.failEvery,
      nextFailureIn: result.nextFailureIn,
      service: config.serviceSlug,
      timestamp: new Date().toISOString()
    };

    if (!result.healthy) {
      payload.error =
        result.mode === 'always-fail'
          ? 'Simulated failure (mode: always-fail)'
          : `Simulated intermittent failure (every ${result.failEvery} requests)`;
    }

    return res.status(result.statusCode).json(payload);
  });

  return router;
}

module.exports = {
  createMonitorRoutes
};
