const path = require('path');
const express = require('express');
const helmet = require('helmet');

const { loadConfig } = require('./config');
const { createSimulationState } = require('./state');
const { createAdminAuth } = require('./middleware/auth');
const { createRateLimiters } = require('./middleware/rateLimiters');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const { createMonitorRoutes } = require('./routes/monitorRoutes');
const { createAdminRoutes } = require('./routes/adminRoutes');

/**
 * Construct and configure the Express application without binding a network port.
 * @param {Record<string, unknown>} [configOverrides]
 */
function createApp(configOverrides = {}) {
  const config = loadConfig(configOverrides);
  const simulation = createSimulationState(config);
  const auth = createAdminAuth(config);
  const limiters = createRateLimiters(config);

  const app = express();
  const publicDir = path.join(__dirname, '..', 'public');

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          fontSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          upgradeInsecureRequests: null
        }
      },
      crossOriginEmbedderPolicy: false
    })
  );

  app.use(express.json({ limit: '16kb' }));

  app.get('/', limiters.publicLimiter, (_req, res, next) => {
    const startNs = process.hrtime.bigint();
    res.sendFile(path.join(publicDir, 'index.html'), (err) => {
      if (err) {
        return next(err);
      }
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      simulation.recordHit('/', 200, durationMs);
      return undefined;
    });
  });

  app.use(
    express.static(publicDir, {
      index: false,
      maxAge: config.nodeEnv === 'production' ? '1h' : 0
    })
  );

  app.use(
    ['/health', '/api/status', '/keyword', '/fail', '/slow', '/api/unstable'],
    limiters.publicLimiter
  );
  app.use(createMonitorRoutes(config, simulation));
  app.use(createAdminRoutes(config, simulation, auth, limiters));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return {
    app,
    config,
    simulation
  };
}

module.exports = {
  createApp
};
