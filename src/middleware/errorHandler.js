/**
 * Handle 404 routes cleanly without leaking internal paths.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
function notFoundHandler(req, res) {
  res.status(404).json({
    error: 'Endpoint not found',
    path: req.path,
    method: req.method,
    timestamp: new Date().toISOString()
  });
}

/**
 * Global Express error handler. Handles malformed JSON bodies explicitly
 * and prevents stack-trace or environment variable leaks.
 * @param {Error & { status?: number, statusCode?: number, type?: string }} err
 * @param {import('express').Request} _req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} _next
 */
function errorHandler(err, _req, res, _next) {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: 'Invalid JSON request body.',
      code: 'INVALID_JSON'
    });
  }

  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({
      error: 'Request payload exceeds maximum allowed size.',
      code: 'PAYLOAD_TOO_LARGE'
    });
  }

  const statusCode =
    Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 600
      ? err.statusCode
      : 500;

  if (statusCode >= 500) {
    console.error('[server-error]', err?.message || 'Unexpected error');
  }

  return res.status(statusCode).json({
    error: statusCode >= 500 ? 'Internal server error' : err.message || 'Request error',
    code: statusCode >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR'
  });
}

module.exports = {
  notFoundHandler,
  errorHandler
};
