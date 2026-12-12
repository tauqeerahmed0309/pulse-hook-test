const crypto = require('crypto');

const MAX_ACTIVITY_LOG_ENTRIES = 50;

/**
 * Creates isolated in-memory simulation state and server-side activity log.
 * Default state on startup/restart is always healthy.
 * @param {ReturnType<import('./config').loadConfig>} config
 */
function createSimulationState(config) {
  const startedAt = new Date().toISOString();
  const startMs = Date.now();

  const state = {
    healthy: true,
    slowMode: false,
    slowDelayMs: config.defaultSlowDelayMs,
    slowApplyToHealth: false,
    unstable: {
      mode: 'every-n',
      failEvery: 3,
      failStatus: 503,
      requestCount: 0,
      lastStatus: null
    },
    startedAt,
    lastUpdatedAt: startedAt,
    metrics: {
      totalRequests: 0,
      lastHealthStatus: 200,
      lastMeasuredResponseMs: 0,
      endpointHits: {
        '/': 0,
        '/health': 0,
        '/api/status': 0,
        '/keyword': 0,
        '/fail': 0,
        '/slow': 0,
        '/api/unstable': 0
      }
    },
    activityLog: []
  };

  function getSimulationMode() {
    if (!state.healthy && state.slowMode) {
      return 'failed+slow';
    }
    if (!state.healthy) {
      return 'failed';
    }
    if (state.slowMode) {
      return 'slow';
    }
    return 'healthy';
  }

  function getSimulationLabel() {
    const mode = getSimulationMode();
    switch (mode) {
      case 'failed+slow':
        return `Simulated Failure + Slow (${state.slowDelayMs}ms)`;
      case 'failed':
        return 'Simulated Failure (/health -> 503)';
      case 'slow':
        return `Slow Response Simulation (${state.slowDelayMs}ms)`;
      default:
        return 'Healthy (Default)';
    }
  }

  function addLog(action, actor, message) {
    const entry = {
      id: crypto.randomBytes(6).toString('hex'),
      timestamp: new Date().toISOString(),
      action,
      actor,
      message,
      mode: getSimulationMode()
    };

    state.activityLog.unshift(entry);
    if (state.activityLog.length > MAX_ACTIVITY_LOG_ENTRIES) {
      state.activityLog.length = MAX_ACTIVITY_LOG_ENTRIES;
    }
    return entry;
  }

  function recordHit(endpoint, statusCode, durationMs) {
    state.metrics.totalRequests += 1;
    if (Object.prototype.hasOwnProperty.call(state.metrics.endpointHits, endpoint)) {
      state.metrics.endpointHits[endpoint] += 1;
    }
    if (endpoint === '/health') {
      state.metrics.lastHealthStatus = statusCode;
    }
    if (typeof durationMs === 'number' && Number.isFinite(durationMs)) {
      state.metrics.lastMeasuredResponseMs = Number(durationMs.toFixed(2));
    }
  }

  function simulateFailure(actor = 'admin') {
    state.healthy = false;
    state.lastUpdatedAt = new Date().toISOString();
    addLog('SIMULATE_FAILURE', actor, 'Simulated service failure: /health now returns HTTP 503');
    return getSnapshot();
  }

  function recoverService(actor = 'admin') {
    state.healthy = true;
    state.lastUpdatedAt = new Date().toISOString();
    addLog('RECOVER_SERVICE', actor, 'Service recovered: /health now returns HTTP 200');
    return getSnapshot();
  }

  function simulateSlow({ enabled = true, delayMs, applyToHealth = false } = {}, actor = 'admin') {
    if (!enabled) {
      state.slowMode = false;
      state.slowDelayMs = config.defaultSlowDelayMs;
      state.slowApplyToHealth = false;
      state.lastUpdatedAt = new Date().toISOString();
      addLog(
        'SIMULATE_SLOW_DISABLED',
        actor,
        `Slow simulation disabled: /slow restored to ${config.defaultSlowDelayMs}ms baseline`
      );
      return getSnapshot();
    }

    state.slowMode = true;
    state.slowDelayMs = delayMs ?? config.defaultSlowDelayMs;
    state.slowApplyToHealth = Boolean(applyToHealth);
    state.lastUpdatedAt = new Date().toISOString();

    const targetScope = state.slowApplyToHealth ? '/slow and /health' : '/slow';
    addLog(
      'SIMULATE_SLOW',
      actor,
      `Slow response simulation active on ${targetScope} (${state.slowDelayMs}ms delay)`
    );
    return getSnapshot();
  }

  function configureUnstable({ mode, failEvery, failStatus, resetCounter = false } = {}, actor = 'admin') {
    if (mode !== undefined) {
      state.unstable.mode = mode;
    }
    if (failEvery !== undefined) {
      state.unstable.failEvery = failEvery;
    }
    if (failStatus !== undefined) {
      state.unstable.failStatus = failStatus;
    }
    if (resetCounter) {
      state.unstable.requestCount = 0;
      state.unstable.lastStatus = null;
    }
    state.lastUpdatedAt = new Date().toISOString();

    const detail =
      state.unstable.mode === 'every-n'
        ? `mode=every-n, failEvery=${state.unstable.failEvery}, status=${state.unstable.failStatus}`
        : `mode=${state.unstable.mode}, status=${state.unstable.failStatus}`;

    addLog('CONFIGURE_UNSTABLE', actor, `Updated /api/unstable configuration (${detail})`);
    return getSnapshot();
  }

  function reset(actor = 'admin') {
    state.healthy = true;
    state.slowMode = false;
    state.slowDelayMs = config.defaultSlowDelayMs;
    state.slowApplyToHealth = false;
    state.unstable.mode = 'every-n';
    state.unstable.failEvery = 3;
    state.unstable.failStatus = 503;
    state.unstable.requestCount = 0;
    state.unstable.lastStatus = null;
    state.lastUpdatedAt = new Date().toISOString();
    addLog('RESET_STATE', actor, 'Reset all simulation controls to default healthy state');
    return getSnapshot();
  }

  function nextUnstableResult() {
    state.unstable.requestCount += 1;
    const reqNum = state.unstable.requestCount;
    const { mode, failEvery, failStatus } = state.unstable;

    let shouldFail = false;
    let nextFailureIn = null;

    if (mode === 'always-fail') {
      shouldFail = true;
      nextFailureIn = 0;
    } else if (mode === 'always-pass') {
      shouldFail = false;
      nextFailureIn = null;
    } else {
      const remainder = reqNum % failEvery;
      shouldFail = remainder === 0;
      nextFailureIn = shouldFail ? 0 : failEvery - remainder;
    }

    const statusCode = shouldFail ? failStatus : 200;
    state.unstable.lastStatus = statusCode;

    return {
      healthy: !shouldFail,
      statusCode,
      requestNumber: reqNum,
      mode,
      failEvery,
      failStatus,
      nextFailureIn
    };
  }

  function getUptimeSeconds() {
    return Number(((Date.now() - startMs) / 1000).toFixed(2));
  }

  function getSnapshot() {
    return {
      status: !state.healthy ? 'failed' : state.slowMode ? 'degraded' : 'healthy',
      healthy: state.healthy,
      mode: getSimulationMode(),
      modeLabel: getSimulationLabel(),
      slowMode: state.slowMode,
      slowDelayMs: state.slowDelayMs,
      slowApplyToHealth: state.slowApplyToHealth,
      unstable: { ...state.unstable },
      startedAt: state.startedAt,
      lastUpdatedAt: state.lastUpdatedAt,
      uptimeSeconds: getUptimeSeconds(),
      metrics: {
        ...state.metrics,
        endpointHits: { ...state.metrics.endpointHits }
      },
      activityLog: state.activityLog.map((entry) => ({ ...entry }))
    };
  }

  addLog('SERVER_START', 'system', 'Server initialized in default healthy state');

  return {
    state,
    addLog,
    recordHit,
    getSimulationMode,
    getSimulationLabel,
    simulateFailure,
    recoverService,
    simulateSlow,
    configureUnstable,
    reset,
    nextUnstableResult,
    getUptimeSeconds,
    getSnapshot
  };
}

module.exports = {
  createSimulationState,
  MAX_ACTIVITY_LOG_ENTRIES
};
