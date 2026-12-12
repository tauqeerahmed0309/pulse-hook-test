const http = require('http');
const { createApp } = require('./src/app');

const { app, config } = createApp();
const server = http.createServer(app);

// Render reverse-proxy recommendation: keepAliveTimeout > 60s and headersTimeout > keepAliveTimeout
// to prevent intermittent 502 Bad Gateway errors on reused keep-alive sockets.
server.keepAliveTimeout = 120000;
server.headersTimeout = 125000;
// Keep requestTimeout safely above the max configurable /slow delay (30s)
server.requestTimeout = 45000;

server.listen(config.port, '0.0.0.0', () => {
  console.log(
    `[pulsehook-test] Listening on http://0.0.0.0:${config.port} (env=${config.nodeEnv}, defaultSlowDelayMs=${config.defaultSlowDelayMs})`
  );
  if (!config.adminToken) {
    console.warn(
      '[pulsehook-test] WARNING: DEMO_ADMIN_TOKEN is not set. Administrative simulation endpoints will reject requests until configured.'
    );
  }
});

function shutdown(signal) {
  console.log(`[pulsehook-test] Received ${signal}, shutting down gracefully...`);
  server.close((err) => {
    if (err) {
      console.error('[pulsehook-test] Error during shutdown:', err.message);
      process.exit(1);
    }
    process.exit(0);
  });

  setTimeout(() => {
    console.error('[pulsehook-test] Forced shutdown after timeout');
    process.exit(1);
  }, 10000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
