// backend/src/middleware/security.js
// Centralized Security Middleware: HTTP Headers, Strict CORS, Rate Limiting & Startup Config Guard

const PRIVATE_LAN_ORIGIN_REGEX =
  /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$/;

/**
 * Build allowed CORS origins from environment variables.
 */
function getAllowedOrigins() {
  const configured = [
    process.env.CLIENT_URL,
    ...(process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : []),
  ]
    .map((o) => String(o || '').trim().replace(/\/+$/, ''))
    .filter(Boolean);

  return new Set(configured);
}

/**
 * Shared CORS options for Express and Socket.IO.
 * - Production: strictly enforces CLIENT_URL / ALLOWED_ORIGINS allowlist.
 * - Development: also allows localhost, 127.0.0.1, and private LAN IPs for mobile testing.
 */
function createCorsOptions() {
  const isProd = process.env.NODE_ENV === 'production';

  return {
    origin: (origin, callback) => {
      // Allow non-browser / server-to-server / curl / health probes with no Origin header
      if (!origin) return callback(null, true);

      const normalized = origin.replace(/\/+$/, '');
      const allowedOrigins = getAllowedOrigins();

      if (allowedOrigins.has(normalized)) {
        return callback(null, true);
      }

      if (!isProd && PRIVATE_LAN_ORIGIN_REGEX.test(normalized)) {
        return callback(null, true);
      }

      const err = new Error(`CORS policy blocked origin: ${origin}`);
      err.statusCode = 403;
      return callback(err, false);
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Idempotency-Key'],
    credentials: true,
    maxAge: 600,
  };
}

/**
 * Helmet-equivalent HTTP security headers middleware (zero external dependencies).
 */
function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('X-Download-Options', 'noopen');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  next();
}

/**
 * Lightweight, memory-bounded fixed-window IP rate limiter.
 */
function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 300,
  keyPrefix = 'rl',
  message = 'Too many requests from this IP, please try again later.',
} = {}) {
  const hits = new Map();

  // Periodic garbage collection so memory stays bounded
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits.entries()) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }, Math.min(windowMs, 5 * 60 * 1000));

  if (typeof cleanup.unref === 'function') {
    cleanup.unref();
  }

  return (req, res, next) => {
    const ip =
      req.ip ||
      req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
      req.socket?.remoteAddress ||
      'unknown';
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();

    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }

    entry.count += 1;

    const remaining = Math.max(0, max - entry.count);
    const resetSeconds = Math.ceil((entry.resetAt - now) / 1000);

    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, resetSeconds)));
      return res.status(429).json({
        success: false,
        message,
        data: { retryAfterSeconds: Math.max(1, resetSeconds) },
      });
    }

    return next();
  };
}

const apiLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.API_RATE_LIMIT_MAX || '400', 10),
  keyPrefix: 'api',
  message: 'API rate limit exceeded. Please wait a moment and try again.',
});

const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.AUTH_RATE_LIMIT_MAX || '30', 10),
  keyPrefix: 'auth',
  message: 'Too many authentication attempts. Please try again in 15 minutes.',
});

const notificationLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.NOTIFICATION_RATE_LIMIT_MAX || '40', 10),
  keyPrefix: 'notif',
  message: 'Too many notification dispatch requests. Please slow down.',
});

/**
 * Validate critical security environment variables on boot.
 */
function validateSecurityConfig() {
  const isProd = process.env.NODE_ENV === 'production';
  const jwtSecret = process.env.JWT_SECRET || '';
  const refreshSecret = process.env.JWT_REFRESH_SECRET || '';

  const weakDefaults = [
    'ambulance_finder_jwt_secret_dev_2024',
    'ambulance_finder_refresh_secret_dev_2024',
    'secret',
    'changeme',
  ];

  const warnings = [];
  if (!jwtSecret || jwtSecret.length < 24 || weakDefaults.includes(jwtSecret)) {
    warnings.push('JWT_SECRET is missing, short (<24 chars), or uses a default dev value.');
  }
  if (!refreshSecret || refreshSecret.length < 24 || weakDefaults.includes(refreshSecret)) {
    warnings.push('JWT_REFRESH_SECRET is missing, short (<24 chars), or uses a default dev value.');
  }
  if (isProd && getAllowedOrigins().size === 0) {
    warnings.push('CLIENT_URL or ALLOWED_ORIGINS must be configured in production for CORS.');
  }

  if (warnings.length > 0) {
    if (isProd) {
      console.error('FATAL SECURITY CONFIGURATION ERROR:\n - ' + warnings.join('\n - '));
      throw new Error('Insecure production configuration detected. Aborting startup.');
    } else {
      console.warn('[Security Advisory - Dev Mode]: ' + warnings.join(' | '));
    }
  }
}

module.exports = {
  createCorsOptions,
  securityHeaders,
  createRateLimiter,
  apiLimiter,
  authLimiter,
  notificationLimiter,
  validateSecurityConfig,
};
