# Ambulance Finder — Final Testing, Deployment & Security Guide

## 1. Security Architecture & Hardening Summary

| Area | Control Implemented | Files |
|---|---|---|
| **Privilege Escalation Prevention** | Public `/api/auth/register` always assigns least-privilege `user` role; `admin`/`driver` roles can only be granted by an authenticated Admin. | `backend/src/controllers/authController.js` |
| **Google OAuth Hardening** | Verifies `email_verified` and `aud === GOOGLE_CLIENT_ID`; unverified dev profile fallback is strictly disabled in `NODE_ENV=production` and blocked from privileged accounts even in dev. | `backend/src/controllers/authController.js` |
| **Broken Object-Level Auth (IDOR)** | Enforced strict ownership checks on bookings (`GET`, `PATCH/DELETE cancel`, `PUT/PATCH status`) and notifications (`PATCH /:id/read`, `DELETE /:id`). | `backend/src/controllers/bookingController.js`, `backend/src/controllers/notificationController.js` |
| **Real-Time Socket Privacy** | Socket.IO JWT handshake auth, room authorization (`verifyBookingRoomAuthorization`), and room-scoped SMS/Push/Booking emissions (`user-<id>`, `drivers-pool`, `admin-dispatch`) preventing cross-user PII leaks. | `backend/src/socket/socketHandler.js`, `backend/src/services/notificationService.js` |
| **HTTP Security Headers** | Helmet-grade headers on both Express API and Next.js (`X-Content-Type-Options: nosniff`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `HSTS` in prod, `X-Powered-By` disabled). | `backend/src/middleware/security.js`, `frontend/next.config.js`, `frontend/vercel.json` |
| **Strict CORS Allowlist** | Production enforces `CLIENT_URL` / `ALLOWED_ORIGINS` strictly for both REST and Socket.IO; dev permits `localhost` and private LAN IPs. | `backend/src/middleware/security.js`, `backend/src/app.js`, `backend/server.js` |
| **Rate Limiting & Payload Caps** | Per-IP rate limiters (`authLimiter`: 30/15m, `notificationLimiter`: 40/15m, `apiLimiter`: 400/15m) + 1MB JSON payload cap + `trust proxy` enabled. | `backend/src/middleware/security.js`, `backend/src/app.js` |
| **SQL & Coordinate Input Safety** | Parameterized Sequelize queries, validated `DB_NAME` identifier, strict finite coordinate/radius bounds (`-90..90`, `-180..180`, `<=500km`) and clamped `acos` in Haversine formula. | `backend/src/config/db.js`, `backend/src/controllers/ambulanceController.js` |
| **Startup Secret Validation** | Refuses production startup if `JWT_SECRET` or `JWT_REFRESH_SECRET` is missing, short (<24 chars), or uses dev defaults. | `backend/src/middleware/security.js`, `backend/server.js` |
| **Firebase RTDB Validation** | Root write disabled; coordinate bounds (`lat`/`lng`) and status string lengths validated in `database.rules.json`. | `database.rules.json` |

---

## 2. Cloud Deployment (Recommended: Vercel + Render + Managed MySQL)

### Step A — Managed MySQL Database
Provision a MySQL 8 instance on **Aiven**, **Railway**, **PlanetScale (MySQL)**, or **AWS RDS**, and note:
`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME=ambulance_finder`.

### Step B — Backend API + Socket.IO (Render / Railway)
Use the included [`render.yaml`](../render.yaml) Blueprint or deploy the `backend/` folder:
- **Root Directory:** `backend`
- **Build Command:** `npm install --omit=dev`
- **Start Command:** `node server.js`
- **Health Check Path:** `/api/health`
- **Required Environment Variables:**
  - `NODE_ENV=production`
  - `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`
  - `JWT_SECRET` (32+ random bytes — e.g. `openssl rand -hex 32`)
  - `JWT_REFRESH_SECRET` (32+ random bytes — different from `JWT_SECRET`)
  - `CLIENT_URL=https://<your-frontend-domain>`
  - `ALLOWED_ORIGINS=https://<your-frontend-domain>`
  - Optional: `GOOGLE_CLIENT_ID`, `TWILIO_*` or `BULKSMSBD_*`

### Step C — Frontend (Vercel)
Import the repository into Vercel with [`frontend/vercel.json`](../frontend/vercel.json):
- **Root Directory:** `frontend`
- **Framework Preset:** Next.js
- **Required Environment Variables:**
  - `NEXT_PUBLIC_API_URL=https://<your-backend-domain>/api`
  - `NEXT_PUBLIC_SOCKET_URL=https://<your-backend-domain>`
  - Optional: `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_FIREBASE_*`

---

## 3. Containerized Deployment (Docker Compose)

1. Export strong secrets in a root `.env` (never commit `.env`):
   ```bash
   DB_PASSWORD=<strong-db-password>
   JWT_SECRET=<64-char-hex-secret>
   JWT_REFRESH_SECRET=<64-char-hex-secret>
   CLIENT_URL=https://your-domain.com
   ALLOWED_ORIGINS=https://your-domain.com
   NEXT_PUBLIC_API_URL=https://api.your-domain.com/api
   NEXT_PUBLIC_SOCKET_URL=https://api.your-domain.com
   ```
2. Build and launch all services (MySQL 8 + Backend + Frontend):
   ```bash
   docker compose up -d --build
   ```
3. Verify health:
   ```bash
   curl http://localhost:5000/api/health
   ```

---

## 4. Automated Final Test Suite

Run the full API, security, RBAC, lifecycle, and frontend verification suite from the repository root:

```bash
npm test
```

> **Note:** Ensure `npm run dev` (or `npm start`) is running before executing live end-to-end tests.
