require('dotenv').config();
const express = require('express');
const cors = require('cors');

// Route imports
const authRoutes = require('./routes/auth');
const ambulanceRoutes = require('./routes/ambulances');
const bookingRoutes = require('./routes/bookings');
const driverRoutes = require('./routes/drivers');
const adminRoutes = require('./routes/admin');
const notificationRoutes = require('./routes/notifications');
const paymentRoutes = require('./routes/payments');

// Middleware imports
const errorHandler = require('./middleware/errorHandler');
const { createCorsOptions, securityHeaders, apiLimiter } = require('./middleware/security');
const { sequelize } = require('./config/db');

const app = express();

// ─── Trust Reverse Proxy (Render, Railway, Nginx, Docker) ────────────────────
app.set('trust proxy', 1);
app.disable('x-powered-by');

// ─── Security Headers ────────────────────────────────────────────────────────
app.use(securityHeaders);

// ─── CORS ────────────────────────────────────────────────────────────────────
app.use(cors(createCorsOptions()));

// ─── Body Parsers (bounded to prevent memory DoS) ────────────────────────────
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// ─── Health & Readiness Check ────────────────────────────────────────────────
app.get('/api/health', async (req, res) => {
  let dbStatus = 'connected';
  try {
    await sequelize.authenticate();
  } catch {
    dbStatus = 'disconnected';
  }

  const healthy = dbStatus === 'connected';
  res.status(healthy ? 200 : 503).json({
    success: healthy,
    message: healthy ? 'Ambulance Finder API is running' : 'Database unavailable',
    data: {
      status: healthy ? 'ok' : 'degraded',
      database: dbStatus,
      timestamp: new Date().toISOString(),
      uptime: Math.round(process.uptime()),
      environment: process.env.NODE_ENV || 'development',
    },
  });
});

// ─── Global API Rate Limiter ─────────────────────────────────────────────────
app.use('/api', apiLimiter);

// ─── API Routes ───────────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/ambulances', ambulanceRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/drivers', driverRoutes);
app.use('/api/driver', driverRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/payments', paymentRoutes);

// ─── 404 Handler ──────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route '${req.originalUrl}' not found`,
    data: null,
  });
});

// ─── Global Error Handler ─────────────────────────────────────────────────────
app.use(errorHandler);

module.exports = app;
