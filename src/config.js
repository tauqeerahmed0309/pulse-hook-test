const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ quiet: true });

const pkg = require(path.join(__dirname, '..', 'package.json'));

/**
 * Parse a bounded integer from an unknown environment/override value.
 * @param {unknown} rawValue
 * @param {number} fallback
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function parseBoundedInt(rawValue, fallback, min, max) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return fallback;
  }
  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    return fallback;
  }
  return parsed;
}

/**
 * Build runtime configuration from environment variables and optional overrides.
 * Never exposes secret values directly in serialized API payloads.
 * @param {Record<string, unknown>} [overrides]
 */
function loadConfig(overrides = {}) {
  const rawToken =
    overrides.adminToken !== undefined
      ? overrides.adminToken
      : process.env.DEMO_ADMIN_TOKEN;

  const adminToken = typeof rawToken === 'string' ? rawToken.trim() : '';

  return {
    port: parseBoundedInt(overrides.port ?? process.env.PORT, 3000, 1, 65535),
    nodeEnv: String(overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development'),
    adminToken,
    defaultSlowDelayMs: parseBoundedInt(
      overrides.defaultSlowDelayMs ?? process.env.SLOW_DELAY_MS,
      5000,
      100,
      30000
    ),
    serviceName: 'PulseHook Test Environment',
    serviceSlug: 'pulsehook-test-environment',
    version: pkg.version || '1.0.0',
    keywordToken: 'PULSEHOOK_TEST_OK',
    sessionTtlMs: parseBoundedInt(overrides.sessionTtlMs, 4 * 60 * 60 * 1000, 60000, 86400000),
    rateLimitMaxPublic: parseBoundedInt(overrides.rateLimitMaxPublic, 300, 10, 10000),
    rateLimitMaxAdmin: parseBoundedInt(overrides.rateLimitMaxAdmin, 60, 5, 1000),
    rateLimitMaxAuthFailures: parseBoundedInt(overrides.rateLimitMaxAuthFailures, 15, 3, 500)
  };
}

module.exports = {
  loadConfig,
  parseBoundedInt
};
