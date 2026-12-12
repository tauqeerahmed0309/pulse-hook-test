(() => {
  'use strict';

  const elements = {
    overallServerBadge: document.getElementById('overallServerBadge'),
    overallServerText: document.getElementById('overallServerText'),
    envBadge: document.getElementById('envBadge'),
    uptimeBadge: document.getElementById('uptimeBadge'),
    autoRefreshToggle: document.getElementById('autoRefreshToggle'),
    refreshNowBtn: document.getElementById('refreshNowBtn'),
    feedbackBanner: document.getElementById('feedbackBanner'),
    feedbackMessage: document.getElementById('feedbackMessage'),
    dismissFeedbackBtn: document.getElementById('dismissFeedbackBtn'),

    healthCodeBadge: document.getElementById('healthCodeBadge'),
    healthIndicatorDot: document.getElementById('healthIndicatorDot'),
    healthStatusText: document.getElementById('healthStatusText'),
    healthFootText: document.getElementById('healthFootText'),

    modeShortBadge: document.getElementById('modeShortBadge'),
    simulationModeText: document.getElementById('simulationModeText'),
    unstableSummaryText: document.getElementById('unstableSummaryText'),

    probeHealthBtn: document.getElementById('probeHealthBtn'),
    responseTimeText: document.getElementById('responseTimeText'),
    responseTimeFoot: document.getElementById('responseTimeFoot'),

    authStatusBadge: document.getElementById('authStatusBadge'),
    lockBtn: document.getElementById('lockBtn'),
    adminLoginForm: document.getElementById('adminLoginForm'),
    adminTokenInput: document.getElementById('adminTokenInput'),
    unlockBtn: document.getElementById('unlockBtn'),
    tokenUnconfiguredAlert: document.getElementById('tokenUnconfiguredAlert'),

    simulateFailBtn: document.getElementById('simulateFailBtn'),
    recoverServiceBtn: document.getElementById('recoverServiceBtn'),
    resetStateBtn: document.getElementById('resetStateBtn'),
    slowDelaySelect: document.getElementById('slowDelaySelect'),
    slowApplyHealthCheckbox: document.getElementById('slowApplyHealthCheckbox'),
    simulateSlowBtn: document.getElementById('simulateSlowBtn'),

    unstableForm: document.getElementById('unstableForm'),
    unstableModeSelect: document.getElementById('unstableModeSelect'),
    unstableFailEveryInput: document.getElementById('unstableFailEveryInput'),
    unstableFailStatusSelect: document.getElementById('unstableFailStatusSelect'),
    unstableResetCounterCheckbox: document.getElementById('unstableResetCounterCheckbox'),
    applyUnstableBtn: document.getElementById('applyUnstableBtn'),

    hitsRoot: document.getElementById('hits-root'),
    hitsHealth: document.getElementById('hits-health'),
    hitsStatus: document.getElementById('hits-status'),
    hitsKeyword: document.getElementById('hits-keyword'),
    hitsFail: document.getElementById('hits-fail'),
    hitsSlow: document.getElementById('hits-slow'),
    hitsUnstable: document.getElementById('hits-unstable'),

    inspectorEndpoint: document.getElementById('inspectorEndpoint'),
    inspectorStatus: document.getElementById('inspectorStatus'),
    inspectorLatency: document.getElementById('inspectorLatency'),
    inspectorBody: document.getElementById('inspectorBody'),

    activityCountBadge: document.getElementById('activityCountBadge'),
    activityLogList: document.getElementById('activityLogList')
  };

  let isAuthenticated = false;
  let isTokenConfigured = true;
  let refreshTimer = null;
  let lastSlowDelayMs = 5000;

  function showFeedback(message, type = 'info') {
    elements.feedbackMessage.textContent = message;
    elements.feedbackBanner.className = `feedback-banner ${type}`;
  }

  function hideFeedback() {
    elements.feedbackBanner.className = 'feedback-banner hidden';
    elements.feedbackMessage.textContent = '';
  }

  function formatUptime(seconds) {
    const total = Math.floor(Number(seconds) || 0);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
    if (mins > 0) return `${mins}m ${secs}s`;
    return `${secs}s`;
  }

  function formatTimestamp(isoString) {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return isoString || '--';
    return date.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function updateAuthUI() {
    const simButtons = document.querySelectorAll('.sim-btn');
    const canSimulate = isAuthenticated && isTokenConfigured;

    simButtons.forEach((btn) => {
      btn.disabled = !canSimulate;
    });

    if (!isTokenConfigured) {
      elements.authStatusBadge.textContent = 'Admin Token Unconfigured';
      elements.authStatusBadge.className = 'badge badge-slow';
      elements.tokenUnconfiguredAlert.classList.remove('hidden');
      elements.adminLoginForm.classList.add('hidden');
      elements.lockBtn.classList.add('hidden');
      return;
    }

    elements.tokenUnconfiguredAlert.classList.add('hidden');

    if (isAuthenticated) {
      elements.authStatusBadge.textContent = 'Unlocked (Admin Active)';
      elements.authStatusBadge.className = 'badge badge-healthy';
      elements.adminLoginForm.classList.add('hidden');
      elements.lockBtn.classList.remove('hidden');
    } else {
      elements.authStatusBadge.textContent = 'Locked (Read-Only)';
      elements.authStatusBadge.className = 'badge badge-neutral';
      elements.adminLoginForm.classList.remove('hidden');
      elements.lockBtn.classList.add('hidden');
    }
  }

  function renderActivityLog(entries) {
    elements.activityCountBadge.textContent = `${entries.length} ${entries.length === 1 ? 'event' : 'events'}`;
    elements.activityLogList.innerHTML = '';

    if (!entries.length) {
      const emptyItem = document.createElement('li');
      emptyItem.className = 'activity-empty';
      emptyItem.textContent = 'No simulation events recorded yet.';
      elements.activityLogList.appendChild(emptyItem);
      return;
    }

    entries.forEach((entry) => {
      const li = document.createElement('li');
      li.className = 'activity-item';

      const head = document.createElement('div');
      head.className = 'activity-item-head';

      const actionSpan = document.createElement('span');
      actionSpan.className = 'activity-action';
      actionSpan.dataset.action = entry.action;
      actionSpan.textContent = entry.action;

      const timeSpan = document.createElement('span');
      timeSpan.className = 'activity-time';
      timeSpan.title = entry.timestamp;
      timeSpan.textContent = formatTimestamp(entry.timestamp);

      head.append(actionSpan, timeSpan);

      const msgP = document.createElement('p');
      msgP.className = 'activity-message';
      msgP.textContent = entry.message;

      const actorSpan = document.createElement('span');
      actorSpan.className = 'activity-actor';
      actorSpan.textContent = `actor: ${entry.actor} • mode: ${entry.mode}`;

      li.append(head, msgP, actorSpan);
      elements.activityLogList.appendChild(li);
    });
  }

  function renderStatus(data) {
    const sim = data.simulation;
    const svc = data.service;
    const metrics = data.metrics;

    // Header badges
    elements.envBadge.textContent = `env: ${svc.environment}`;
    elements.uptimeBadge.textContent = `uptime: ${formatUptime(svc.uptimeSeconds)}`;
    elements.overallServerBadge.dataset.state = data.status;

    if (data.status === 'failed') {
      elements.overallServerText.textContent = 'Simulated Failure Active';
    } else if (data.status === 'degraded') {
      elements.overallServerText.textContent = 'Slow Simulation Active';
    } else {
      elements.overallServerText.textContent = 'Server Operational';
    }

    // Health KPI
    if (sim.healthy) {
      elements.healthCodeBadge.textContent = 'HTTP 200';
      elements.healthCodeBadge.className = 'badge badge-healthy';
      elements.healthIndicatorDot.classList.remove('failed');
      elements.healthStatusText.textContent = 'Healthy';
      elements.healthFootText.textContent = sim.slowMode && sim.slowApplyToHealth
        ? `Returning HTTP 200 OK (delayed ${sim.slowDelayMs} ms)`
        : 'Returning HTTP 200 OK for PulseHook checks';
    } else {
      elements.healthCodeBadge.textContent = 'HTTP 503';
      elements.healthCodeBadge.className = 'badge badge-failed';
      elements.healthIndicatorDot.classList.add('failed');
      elements.healthStatusText.textContent = 'Failed';
      elements.healthFootText.textContent = 'Returning HTTP 503 Service Unavailable on /health';
    }

    // Simulation mode KPI
    elements.modeShortBadge.textContent = sim.mode;
    elements.modeShortBadge.className =
      sim.mode === 'healthy'
        ? 'badge badge-healthy'
        : sim.mode === 'slow'
          ? 'badge badge-slow'
          : 'badge badge-failed';
    elements.simulationModeText.textContent = sim.modeLabel;

    const unstable = sim.unstable;
    if (unstable.mode === 'every-n') {
      elements.unstableSummaryText.textContent = `Unstable: fail every ${unstable.failEvery} reqs (HTTP ${unstable.failStatus}, count=${unstable.requestCount})`;
    } else if (unstable.mode === 'always-fail') {
      elements.unstableSummaryText.textContent = `Unstable: always fail (HTTP ${unstable.failStatus}, count=${unstable.requestCount})`;
    } else {
      elements.unstableSummaryText.textContent = `Unstable: always pass (HTTP 200, count=${unstable.requestCount})`;
    }

    // Sync slow/unstable form values when idle
    lastSlowDelayMs = sim.slowDelayMs;
    if (document.activeElement !== elements.slowDelaySelect) {
      const matchingOption = Array.from(elements.slowDelaySelect.options).find(
        (opt) => Number(opt.value) === sim.slowDelayMs
      );
      if (matchingOption) {
        elements.slowDelaySelect.value = String(sim.slowDelayMs);
      }
    }
    if (document.activeElement !== elements.slowApplyHealthCheckbox) {
      elements.slowApplyHealthCheckbox.checked = Boolean(sim.slowApplyToHealth);
    }
    if (document.activeElement !== elements.unstableModeSelect) {
      elements.unstableModeSelect.value = unstable.mode;
    }
    if (document.activeElement !== elements.unstableFailEveryInput) {
      elements.unstableFailEveryInput.value = String(unstable.failEvery);
    }
    if (document.activeElement !== elements.unstableFailStatusSelect) {
      elements.unstableFailStatusSelect.value = String(unstable.failStatus);
    }
    elements.unstableFailEveryInput.disabled = elements.unstableModeSelect.value !== 'every-n';

    // Response time & hit counters
    if (typeof metrics.lastMeasuredResponseMs === 'number') {
      elements.responseTimeText.textContent = `${metrics.lastMeasuredResponseMs.toFixed(1)} ms`;
    }
    elements.responseTimeFoot.textContent = `/slow delay: ${sim.slowDelayMs} ms • Total hits: ${metrics.totalRequests}`;

    const hits = metrics.endpointHits || {};
    elements.hitsRoot.textContent = String(hits['/'] ?? 0);
    elements.hitsHealth.textContent = String(hits['/health'] ?? 0);
    elements.hitsStatus.textContent = String(hits['/api/status'] ?? 0);
    elements.hitsKeyword.textContent = String(hits['/keyword'] ?? 0);
    elements.hitsFail.textContent = String(hits['/fail'] ?? 0);
    elements.hitsSlow.textContent = String(hits['/slow'] ?? 0);
    elements.hitsUnstable.textContent = String(hits['/api/unstable'] ?? 0);

    renderActivityLog(data.activityLog || []);
  }

  async function fetchSessionState() {
    const res = await fetch('/api/admin/session', { cache: 'no-store' });
    if (!res.ok) {
      throw new Error('Failed to check admin session status');
    }
    const payload = await res.json();
    isAuthenticated = Boolean(payload.authenticated);
    isTokenConfigured = Boolean(payload.tokenConfigured);
    updateAuthUI();
  }

  async function refreshStatus({ silent = false } = {}) {
    try {
      const start = performance.now();
      const res = await fetch('/api/status', { cache: 'no-store' });
      const elapsed = performance.now() - start;
      if (!res.ok) {
        throw new Error(`Status check returned HTTP ${res.status}`);
      }
      const data = await res.json();
      renderStatus(data);

      if (!silent) {
        elements.responseTimeText.textContent = `${elapsed.toFixed(1)} ms`;
      }
    } catch (err) {
      showFeedback(err.message || 'Unable to reach testing server.', 'error');
    }
  }

  async function postAdminAction(url, body = {}) {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify(body)
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) {
        isAuthenticated = false;
        updateAuthUI();
      }
      throw new Error(data.error || `Request failed with HTTP ${res.status}`);
    }
    return data;
  }

  async function probeEndpoint(endpoint) {
    elements.inspectorEndpoint.textContent = endpoint;
    elements.inspectorStatus.textContent =
      endpoint === '/slow' ? `Waiting ~${(lastSlowDelayMs / 1000).toFixed(1)}s...` : 'Probing...';
    elements.inspectorStatus.className = 'badge badge-slow';
    elements.inspectorLatency.textContent = '...';
    elements.inspectorBody.textContent = 'Sending live request...';

    const start = performance.now();
    try {
      const res = await fetch(endpoint, { cache: 'no-store' });
      const elapsed = performance.now() - start;
      const contentType = res.headers.get('content-type') || '';
      const rawText = await res.text();

      elements.inspectorStatus.textContent = `HTTP ${res.status}`;
      elements.inspectorStatus.className = res.ok ? 'badge badge-healthy' : 'badge badge-failed';
      elements.inspectorLatency.textContent = `${elapsed.toFixed(1)} ms`;

      if (endpoint === '/health') {
        elements.responseTimeText.textContent = `${elapsed.toFixed(1)} ms`;
      }

      if (contentType.includes('application/json')) {
        try {
          const parsed = JSON.parse(rawText);
          elements.inspectorBody.textContent = JSON.stringify(parsed, null, 2);
        } catch {
          elements.inspectorBody.textContent = rawText;
        }
      } else {
        elements.inspectorBody.textContent = rawText.slice(0, 1200) +
          (rawText.length > 1200 ? '\n... [HTML response truncated]' : '');
      }

      await refreshStatus({ silent: true });
    } catch (err) {
      elements.inspectorStatus.textContent = 'Network Error';
      elements.inspectorStatus.className = 'badge badge-failed';
      elements.inspectorBody.textContent = err.message || 'Failed to probe endpoint.';
    }
  }

  function setupAutoRefresh() {
    if (refreshTimer) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
    if (elements.autoRefreshToggle.checked) {
      refreshTimer = setInterval(() => {
        refreshStatus({ silent: true });
      }, 5000);
    }
  }

  // Event Listeners
  elements.dismissFeedbackBtn.addEventListener('click', hideFeedback);

  elements.refreshNowBtn.addEventListener('click', async () => {
    await refreshStatus();
    showFeedback('Status refreshed from backend.', 'info');
  });

  elements.autoRefreshToggle.addEventListener('change', setupAutoRefresh);

  elements.unstableModeSelect.addEventListener('change', () => {
    elements.unstableFailEveryInput.disabled = elements.unstableModeSelect.value !== 'every-n';
  });

  elements.probeHealthBtn.addEventListener('click', () => probeEndpoint('/health'));

  document.querySelectorAll('.test-endpoint-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const endpoint = btn.getAttribute('data-endpoint');
      if (endpoint) {
        probeEndpoint(endpoint);
      }
    });
  });

  elements.adminLoginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const token = elements.adminTokenInput.value;
    if (!token.trim()) {
      showFeedback('Please enter the DEMO_ADMIN_TOKEN.', 'error');
      return;
    }

    elements.unlockBtn.disabled = true;
    try {
      await postAdminAction('/api/admin/login', { token });
      elements.adminTokenInput.value = '';
      isAuthenticated = true;
      updateAuthUI();
      showFeedback('Admin controls unlocked for this session.', 'success');
      await refreshStatus({ silent: true });
    } catch (err) {
      showFeedback(err.message, 'error');
    } finally {
      elements.unlockBtn.disabled = false;
    }
  });

  elements.lockBtn.addEventListener('click', async () => {
    try {
      await postAdminAction('/api/admin/logout', {});
      isAuthenticated = false;
      updateAuthUI();
      showFeedback('Admin controls locked.', 'info');
      await refreshStatus({ silent: true });
    } catch (err) {
      showFeedback(err.message, 'error');
    }
  });

  elements.simulateFailBtn.addEventListener('click', async () => {
    try {
      const data = await postAdminAction('/api/simulate/fail');
      showFeedback(data.message, 'success');
      await refreshStatus({ silent: true });
    } catch (err) {
      showFeedback(err.message, 'error');
    }
  });

  elements.recoverServiceBtn.addEventListener('click', async () => {
    try {
      const data = await postAdminAction('/api/simulate/recover');
      showFeedback(data.message, 'success');
      await refreshStatus({ silent: true });
    } catch (err) {
      showFeedback(err.message, 'error');
    }
  });

  elements.simulateSlowBtn.addEventListener('click', async () => {
    const delayMs = Number(elements.slowDelaySelect.value);
    const applyToHealth = elements.slowApplyHealthCheckbox.checked;
    try {
      const data = await postAdminAction('/api/simulate/slow', {
        enabled: true,
        delayMs,
        applyToHealth
      });
      showFeedback(data.message, 'success');
      await refreshStatus({ silent: true });
    } catch (err) {
      showFeedback(err.message, 'error');
    }
  });

  elements.resetStateBtn.addEventListener('click', async () => {
    try {
      const data = await postAdminAction('/api/simulate/reset');
      showFeedback(data.message, 'success');
      await refreshStatus({ silent: true });
    } catch (err) {
      showFeedback(err.message, 'error');
    }
  });

  elements.unstableForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const mode = elements.unstableModeSelect.value;
    const failEvery = Number(elements.unstableFailEveryInput.value);
    const failStatus = Number(elements.unstableFailStatusSelect.value);
    const resetCounter = elements.unstableResetCounterCheckbox.checked;

    try {
      const data = await postAdminAction('/api/simulate/unstable', {
        mode,
        failEvery,
        failStatus,
        resetCounter
      });
      showFeedback(data.message, 'success');
      await refreshStatus({ silent: true });
    } catch (err) {
      showFeedback(err.message, 'error');
    }
  });

  // Initialize dashboard
  Promise.all([fetchSessionState(), refreshStatus()])
    .then(() => {
      setupAutoRefresh();
    })
    .catch((err) => {
      showFeedback(err.message || 'Initialization error.', 'error');
    });
})();
