const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createApp } = require('../src/app');

const TEST_ADMIN_TOKEN = 'super-secret-test-token-12345';

async function startTestServer(overrides = {}) {
  const { app, config, simulation } = createApp({
    adminToken: TEST_ADMIN_TOKEN,
    nodeEnv: 'test',
    ...overrides
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    config,
    simulation,
    close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
  };
}

test('Public endpoints, default healthy state, simulation cycle, and security', async () => {
  const srv = await startTestServer();

  try {
    // 1. Homepage returns HTTP 200 and does not leak admin token
    const homeRes = await fetch(`${srv.baseUrl}/`);
    assert.equal(homeRes.status, 200);
    assert.match(homeRes.headers.get('content-type') || '', /text\/html/i);
    const homeHtml = await homeRes.text();
    assert.match(homeHtml, /PulseHook Test Environment/);
    assert.equal(homeHtml.includes(TEST_ADMIN_TOKEN), false);

    // Ensure frontend JS and CSS also never expose admin token
    const appJsRes = await fetch(`${srv.baseUrl}/app.js`);
    assert.equal(appJsRes.status, 200);
    const appJsText = await appJsRes.text();
    assert.equal(appJsText.includes(TEST_ADMIN_TOKEN), false);

    // 2. /health initially returns HTTP 200
    const initialHealthRes = await fetch(`${srv.baseUrl}/health`);
    assert.equal(initialHealthRes.status, 200);
    const initialHealth = await initialHealthRes.json();
    assert.equal(initialHealth.status, 'healthy');
    assert.equal(initialHealth.healthy, true);
    assert.equal(initialHealth.httpStatus, 200);
    assert.equal(initialHealth.mode, 'healthy');
    assert.ok(initialHealth.timestamp);

    // 3. /api/status returns structured JSON without secrets
    const statusRes = await fetch(`${srv.baseUrl}/api/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.status, 'healthy');
    assert.equal(statusJson.healthy, true);
    assert.equal(statusJson.service.name, 'PulseHook Test Environment');
    assert.ok(statusJson.timestamp);
    assert.ok(Array.isArray(statusJson.activityLog));
    assert.equal(statusJson.activityLog[0].action, 'SERVER_START');
    assert.equal(JSON.stringify(statusJson).includes(TEST_ADMIN_TOKEN), false);

    // 4. /keyword contains PULSEHOOK_TEST_OK
    const keywordRes = await fetch(`${srv.baseUrl}/keyword`);
    assert.equal(keywordRes.status, 200);
    const keywordText = await keywordRes.text();
    assert.ok(keywordText.includes('PULSEHOOK_TEST_OK'));
    const keywordJson = JSON.parse(keywordText);
    assert.equal(keywordJson.keyword, 'PULSEHOOK_TEST_OK');

    // 5. /fail always returns HTTP 503
    const failRes = await fetch(`${srv.baseUrl}/fail`);
    assert.equal(failRes.status, 503);
    const failJson = await failRes.json();
    assert.equal(failJson.status, 'failed');
    assert.equal(failJson.healthy, false);
    assert.equal(failJson.httpStatus, 503);

    // 6. /slow delays ~5 seconds by default and returns HTTP 200 JSON
    const slowStart = Date.now();
    const slowRes = await fetch(`${srv.baseUrl}/slow`);
    const slowElapsed = Date.now() - slowStart;
    assert.equal(slowRes.status, 200);
    const slowJson = await slowRes.json();
    assert.equal(slowJson.status, 'ok');
    assert.equal(slowJson.delayed, true);
    assert.equal(slowJson.delayMs, 5000);
    assert.ok(slowElapsed >= 4850, `Expected /slow >= 4850ms, got ${slowElapsed}ms`);

    // 7. /api/unstable is predictable (default: fail every 3rd request)
    const unstableStatuses = [];
    for (let i = 0; i < 6; i += 1) {
      const uRes = await fetch(`${srv.baseUrl}/api/unstable`);
      unstableStatuses.push(uRes.status);
    }
    assert.deepEqual(unstableStatuses, [200, 200, 503, 200, 200, 503]);

    // 8. Admin endpoints reject unauthenticated / wrong-token / wrong-method requests
    const noTokenRes = await fetch(`${srv.baseUrl}/api/simulate/fail`, { method: 'POST' });
    assert.equal(noTokenRes.status, 401);

    const wrongTokenRes = await fetch(`${srv.baseUrl}/api/simulate/fail`, {
      method: 'POST',
      headers: { 'X-Admin-Token': 'wrong-token' }
    });
    assert.equal(wrongTokenRes.status, 401);

    const wrongBearerRes = await fetch(`${srv.baseUrl}/api/simulate/fail`, {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-token' }
    });
    assert.equal(wrongBearerRes.status, 401);

    const wrongMethodRes = await fetch(`${srv.baseUrl}/api/simulate/fail`, {
      method: 'GET',
      headers: { 'X-Admin-Token': TEST_ADMIN_TOKEN }
    });
    assert.equal(wrongMethodRes.status, 405);
    assert.equal(wrongMethodRes.headers.get('allow'), 'POST');

    // 9. Failure simulation makes /health return HTTP 503
    const simFailRes = await fetch(`${srv.baseUrl}/api/simulate/fail`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}` }
    });
    assert.equal(simFailRes.status, 200);
    const failedHealthRes = await fetch(`${srv.baseUrl}/health`);
    assert.equal(failedHealthRes.status, 503);
    const failedHealthJson = await failedHealthRes.json();
    assert.equal(failedHealthJson.status, 'unhealthy');
    assert.equal(failedHealthJson.healthy, false);

    // 10. Recovery makes /health return HTTP 200
    const simRecoverRes = await fetch(`${srv.baseUrl}/api/simulate/recover`, {
      method: 'POST',
      headers: { 'X-Admin-Token': TEST_ADMIN_TOKEN }
    });
    assert.equal(simRecoverRes.status, 200);
    const recoveredHealthRes = await fetch(`${srv.baseUrl}/health`);
    assert.equal(recoveredHealthRes.status, 200);
    const recoveredHealthJson = await recoveredHealthRes.json();
    assert.equal(recoveredHealthJson.status, 'healthy');
    assert.equal(recoveredHealthJson.healthy, true);

    // 11. Slow simulation updates /slow and optional /health delay
    const simSlowRes = await fetch(`${srv.baseUrl}/api/simulate/slow`, {
      method: 'POST',
      headers: {
        'X-Admin-Token': TEST_ADMIN_TOKEN,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ enabled: true, delayMs: 700, applyToHealth: true })
    });
    assert.equal(simSlowRes.status, 200);

    const slowHealthStart = Date.now();
    const slowHealthRes = await fetch(`${srv.baseUrl}/health`);
    const slowHealthElapsed = Date.now() - slowHealthStart;
    assert.equal(slowHealthRes.status, 200);
    assert.ok(slowHealthElapsed >= 650, `Expected slow /health >= 650ms, got ${slowHealthElapsed}ms`);

    const customSlowStart = Date.now();
    const customSlowRes = await fetch(`${srv.baseUrl}/slow`);
    const customSlowElapsed = Date.now() - customSlowStart;
    assert.equal(customSlowRes.status, 200);
    const customSlowJson = await customSlowRes.json();
    assert.equal(customSlowJson.delayMs, 700);
    assert.equal(customSlowJson.slowModeSimulated, true);
    assert.ok(customSlowElapsed >= 650);

    // 12. Configurable /api/unstable behavior + input validation
    const badUnstableRes = await fetch(`${srv.baseUrl}/api/simulate/unstable`, {
      method: 'POST',
      headers: {
        'X-Admin-Token': TEST_ADMIN_TOKEN,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ mode: 'invalid-mode', failEvery: 0 })
    });
    assert.equal(badUnstableRes.status, 400);

    const configUnstableRes = await fetch(`${srv.baseUrl}/api/simulate/unstable`, {
      method: 'POST',
      headers: {
        'X-Admin-Token': TEST_ADMIN_TOKEN,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ mode: 'every-n', failEvery: 2, failStatus: 502, resetCounter: true })
    });
    assert.equal(configUnstableRes.status, 200);

    const u1 = await fetch(`${srv.baseUrl}/api/unstable`);
    const u2 = await fetch(`${srv.baseUrl}/api/unstable`);
    assert.equal(u1.status, 200);
    assert.equal(u2.status, 502);

    // 13. Reset restores default healthy state
    const resetRes = await fetch(`${srv.baseUrl}/api/simulate/reset`, {
      method: 'POST',
      headers: { 'X-Admin-Token': TEST_ADMIN_TOKEN }
    });
    assert.equal(resetRes.status, 200);
    const resetJson = await resetRes.json();
    assert.equal(resetJson.state.healthy, true);
    assert.equal(resetJson.state.slowMode, false);
    assert.equal(resetJson.state.slowDelayMs, 5000);
    assert.equal(resetJson.state.unstable.failEvery, 3);
    assert.equal(resetJson.state.unstable.failStatus, 503);

    // 14. Unknown routes return clean JSON 404
    const notFoundRes = await fetch(`${srv.baseUrl}/does-not-exist`);
    assert.equal(notFoundRes.status, 404);
    const notFoundJson = await notFoundRes.json();
    assert.equal(notFoundJson.error, 'Endpoint not found');
  } finally {
    await srv.close();
  }
});

test('Dashboard cookie session auth, CSRF protection, and logout flow', async () => {
  const srv = await startTestServer();

  try {
    const initialSessionRes = await fetch(`${srv.baseUrl}/api/admin/session`);
    assert.equal(initialSessionRes.status, 200);
    assert.deepEqual(await initialSessionRes.json(), {
      authenticated: false,
      tokenConfigured: true
    });

    // Wrong token login fails
    const badLoginRes = await fetch(`${srv.baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'bad-token' })
    });
    assert.equal(badLoginRes.status, 401);

    // Valid token login issues HttpOnly cookie
    const loginRes = await fetch(`${srv.baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: TEST_ADMIN_TOKEN })
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie');
    assert.ok(setCookie);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Strict/i);
    const cookiePair = setCookie.split(';')[0];

    // Session endpoint reflects authenticated state
    const activeSessionRes = await fetch(`${srv.baseUrl}/api/admin/session`, {
      headers: { Cookie: cookiePair }
    });
    assert.deepEqual(await activeSessionRes.json(), {
      authenticated: true,
      tokenConfigured: true
    });

    // Cookie mutation without X-Requested-With is rejected by CSRF guard
    const csrfBlockedRes = await fetch(`${srv.baseUrl}/api/simulate/fail`, {
      method: 'POST',
      headers: { Cookie: cookiePair }
    });
    assert.equal(csrfBlockedRes.status, 403);

    // Cookie mutation with X-Requested-With succeeds
    const cookieActionRes = await fetch(`${srv.baseUrl}/api/simulate/fail`, {
      method: 'POST',
      headers: {
        Cookie: cookiePair,
        'X-Requested-With': 'XMLHttpRequest'
      }
    });
    assert.equal(cookieActionRes.status, 200);
    const healthAfterCookieFail = await fetch(`${srv.baseUrl}/health`);
    assert.equal(healthAfterCookieFail.status, 503);

    // Logout revokes session
    const logoutRes = await fetch(`${srv.baseUrl}/api/admin/logout`, {
      method: 'POST',
      headers: {
        Cookie: cookiePair,
        'X-Requested-With': 'XMLHttpRequest'
      }
    });
    assert.equal(logoutRes.status, 200);

    const postLogoutActionRes = await fetch(`${srv.baseUrl}/api/simulate/recover`, {
      method: 'POST',
      headers: {
        Cookie: cookiePair,
        'X-Requested-With': 'XMLHttpRequest'
      }
    });
    assert.equal(postLogoutActionRes.status, 401);
  } finally {
    await srv.close();
  }
});

test('Fails closed when DEMO_ADMIN_TOKEN is missing and enforces auth rate limiting', async () => {
  const unconfiguredSrv = await startTestServer({ adminToken: '' });
  try {
    const sessionRes = await fetch(`${unconfiguredSrv.baseUrl}/api/admin/session`);
    assert.deepEqual(await sessionRes.json(), {
      authenticated: false,
      tokenConfigured: false
    });

    const failClosedRes = await fetch(`${unconfiguredSrv.baseUrl}/api/simulate/fail`, {
      method: 'POST',
      headers: { 'X-Admin-Token': 'anything' }
    });
    assert.equal(failClosedRes.status, 503);
  } finally {
    await unconfiguredSrv.close();
  }

  const rateLimitedSrv = await startTestServer({ rateLimitMaxAuthFailures: 3 });
  try {
    for (let i = 0; i < 3; i += 1) {
      const res = await fetch(`${rateLimitedSrv.baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'wrong' })
      });
      assert.equal(res.status, 401);
    }

    const blockedRes = await fetch(`${rateLimitedSrv.baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'wrong' })
    });
    assert.equal(blockedRes.status, 429);
  } finally {
    await rateLimitedSrv.close();
  }
});

test('Input validation, malformed JSON handling, and unstable always-fail/always-pass modes', async () => {
  const srv = await startTestServer();

  try {
    // Malformed JSON returns 400 without leaking stack trace
    const malformedRes = await fetch(`${srv.baseUrl}/api/simulate/slow`, {
      method: 'POST',
      headers: {
        'X-Admin-Token': TEST_ADMIN_TOKEN,
        'Content-Type': 'application/json'
      },
      body: '{"delayMs": '
    });
    assert.equal(malformedRes.status, 400);
    const malformedJson = await malformedRes.json();
    assert.equal(malformedJson.code, 'INVALID_JSON');

    // Out-of-bounds slow delay rejected
    const badSlowRes = await fetch(`${srv.baseUrl}/api/simulate/slow`, {
      method: 'POST',
      headers: {
        'X-Admin-Token': TEST_ADMIN_TOKEN,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ delayMs: 999999 })
    });
    assert.equal(badSlowRes.status, 400);

    // Unknown field rejected
    const unknownFieldRes = await fetch(`${srv.baseUrl}/api/simulate/slow`, {
      method: 'POST',
      headers: {
        'X-Admin-Token': TEST_ADMIN_TOKEN,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ extra: true })
    });
    assert.equal(unknownFieldRes.status, 400);

    // always-fail mode
    await fetch(`${srv.baseUrl}/api/simulate/unstable`, {
      method: 'POST',
      headers: {
        'X-Admin-Token': TEST_ADMIN_TOKEN,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ mode: 'always-fail', failStatus: 500, resetCounter: true })
    });
    assert.equal((await fetch(`${srv.baseUrl}/api/unstable`)).status, 500);
    assert.equal((await fetch(`${srv.baseUrl}/api/unstable`)).status, 500);

    // always-pass mode
    await fetch(`${srv.baseUrl}/api/simulate/unstable`, {
      method: 'POST',
      headers: {
        'X-Admin-Token': TEST_ADMIN_TOKEN,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ mode: 'always-pass', resetCounter: true })
    });
    assert.equal((await fetch(`${srv.baseUrl}/api/unstable`)).status, 200);
    assert.equal((await fetch(`${srv.baseUrl}/api/unstable`)).status, 200);
  } finally {
    await srv.close();
  }
});

test('Dashboard DOM element IDs match frontend script bindings', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const idsInJs = [...appJs.matchAll(/getElementById\('([^']+)'\)/g)].map((match) => match[1]);

  assert.ok(idsInJs.length > 20, 'Expected dashboard element IDs in public/app.js');
  const missing = idsInJs.filter((id) => !html.includes(`id="${id}"`));
  assert.deepEqual(missing, []);
});
