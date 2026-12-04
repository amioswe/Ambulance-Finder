/**
 * Ambulance Finder — Comprehensive End-to-End, Security & Deployment Test Suite
 * Zero external test dependencies (runs natively on Node 18+).
 *
 * Usage:
 *   node backend/tests/system.test.js
 *   API_URL=http://localhost:5000/api FRONTEND_URL=http://localhost:3000 node backend/tests/system.test.js
 */

const assert = require('assert');
const { verifyBookingRoomAuthorization } = require('../src/socket/socketHandler');

const API_URL = (process.env.API_URL || 'http://127.0.0.1:5000/api').replace(/\/+$/, '');
const FRONTEND_URL = (process.env.FRONTEND_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');

const results = [];
let passed = 0;
let failed = 0;

async function test(name, fn) {
  const start = Date.now();
  try {
    await fn();
    const ms = Date.now() - start;
    passed += 1;
    results.push({ status: 'PASS', name, ms });
    console.log(`  [PASS] ${name} (${ms}ms)`);
  } catch (err) {
    const ms = Date.now() - start;
    failed += 1;
    results.push({ status: 'FAIL', name, ms, error: err.message });
    console.error(`  [FAIL] ${name} (${ms}ms)\n         -> ${err.message}`);
  }
}

async function apiFetch(path, { method = 'GET', token, body, headers = {} } = {}) {
  const reqHeaders = { 'Content-Type': 'application/json', ...headers };
  if (token) reqHeaders.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json };
}

async function loginAs(email, password = 'password123') {
  const res = await apiFetch('/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.strictEqual(res.status, 200, `Expected 200 logging in as ${email}, got ${res.status}: ${JSON.stringify(res.json)}`);
  const token = res.json?.token || res.json?.data?.accessToken;
  const refreshToken = res.json?.refreshToken || res.json?.data?.refreshToken;
  const user = res.json?.user || res.json?.data?.user;
  assert.ok(token, 'Missing access token');
  assert.ok(user?.id, 'Missing user id');
  return { token, refreshToken, user };
}

async function run() {
  console.log('\n==============================================================');
  console.log(' Ambulance Finder — Final System, Security & Deployment Tests');
  console.log('==============================================================');
  console.log(`API_URL      : ${API_URL}`);
  console.log(`FRONTEND_URL : ${FRONTEND_URL}\n`);

  let adminAuth;
  let userAuth;
  let driverAuth;
  let createdBookingId = null;
  let createdAdminNotifId = null;

  // ── 1. Health, Readiness & HTTP Security Headers ──────────────────────────
  console.log('1. Health Check & HTTP Security Headers');
  await test('GET /api/health returns 200 with database=connected', async () => {
    const res = await apiFetch('/health');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.json?.success, true);
    assert.strictEqual(res.json?.data?.database, 'connected');
  });

  await test('API sets Helmet-grade security headers and hides X-Powered-By', async () => {
    const res = await apiFetch('/health');
    assert.strictEqual(res.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(res.headers.get('x-frame-options'), 'DENY');
    assert.strictEqual(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.strictEqual(res.headers.get('x-powered-by'), null);
  });

  await test('API rate limit headers are present on /api routes', async () => {
    const res = await apiFetch('/ambulances/nearby?lat=23.8103&lng=90.4125');
    assert.strictEqual(res.status, 200);
    assert.ok(res.headers.get('x-ratelimit-limit'), 'Missing X-RateLimit-Limit');
    assert.ok(res.headers.get('x-ratelimit-remaining'), 'Missing X-RateLimit-Remaining');
  });

  await test('CORS blocks unauthorized external origin', async () => {
    const res = await apiFetch('/health', {
      headers: { Origin: 'https://evil-attacker.example.com' },
    });
    assert.strictEqual(res.status, 403, `Expected 403 for blocked CORS origin, got ${res.status}`);
  });

  // ── 2. Authentication & Security Penetration Checks ───────────────────────
  console.log('\n2. Authentication, RBAC & Security Penetration Tests');
  await test('Login succeeds for Admin, User, and Driver demo accounts', async () => {
    adminAuth = await loginAs('admin@ambulance.com');
    userAuth = await loginAs('user@ambulance.com');
    driverAuth = await loginAs('driver1@ambulance.com');
    assert.strictEqual(adminAuth.user.role, 'admin');
    assert.strictEqual(userAuth.user.role, 'user');
    assert.strictEqual(driverAuth.user.role, 'driver');
  });

  await test('Unauthenticated access to /api/auth/me returns 401', async () => {
    const res = await apiFetch('/auth/me');
    assert.strictEqual(res.status, 401);
  });

  await test('Invalid credentials return 401', async () => {
    const res = await apiFetch('/auth/login', {
      method: 'POST',
      body: { email: 'user@ambulance.com', password: 'wrongpassword!' },
    });
    assert.strictEqual(res.status, 401);
  });

  await test('SECURITY: Register with role="admin" cannot escalate privileges', async () => {
    const email = `sectest_${Date.now()}@example.com`;
    const res = await apiFetch('/auth/register', {
      method: 'POST',
      body: {
        name: 'Security Test User',
        email,
        phone: '+8801711009988',
        password: 'TestPassword123!',
        role: 'admin',
      },
    });
    assert.strictEqual(res.status, 201, `Unexpected status ${res.status}: ${JSON.stringify(res.json)}`);
    assert.strictEqual(
      res.json?.user?.role,
      'user',
      `PRIVILEGE ESCALATION: expected role "user", got "${res.json?.user?.role}"`
    );
  });

  await test('SECURITY: Unverified Google OAuth profile cannot hijack Admin account', async () => {
    const res = await apiFetch('/auth/google', {
      method: 'POST',
      body: {
        profile: {
          email: 'admin@ambulance.com',
          name: 'Spoofed Admin',
        },
      },
    });
    assert.ok(
      res.status === 401 || res.status === 403,
      `ACCOUNT TAKEOVER: expected 401/403, got ${res.status}`
    );
  });

  await test('SECURITY: Non-admin user blocked from /api/admin/stats (403)', async () => {
    const res = await apiFetch('/admin/stats', { token: userAuth.token });
    assert.strictEqual(res.status, 403);
  });

  await test('Admin can retrieve /api/admin/stats and /api/admin/reports (200)', async () => {
    const [statsRes, reportsRes] = await Promise.all([
      apiFetch('/admin/stats', { token: adminAuth.token }),
      apiFetch('/admin/reports', { token: adminAuth.token }),
    ]);
    assert.strictEqual(statsRes.status, 200);
    assert.strictEqual(reportsRes.status, 200);
    assert.ok(typeof statsRes.json?.data?.stats?.totalUsers === 'number');
  });

  await test('SECURITY: Invalid coordinates on /api/ambulances/nearby return 400 (no SQL error)', async () => {
    const bad1 = await apiFetch('/ambulances/nearby?lat=abc&lng=90.41');
    const bad2 = await apiFetch('/ambulances/nearby?lat=999&lng=90.41');
    const bad3 = await apiFetch('/ambulances/nearby?lat=23.81&lng=90.41&radius=99999');
    assert.strictEqual(bad1.status, 400);
    assert.strictEqual(bad2.status, 400);
    assert.strictEqual(bad3.status, 400);
  });

  // ── 3. Notification IDOR & Dispatch Tests ─────────────────────────────────
  console.log('\n3. SMS & Push Notification System + IDOR Security');
  await test('Admin can dispatch SMS + Push notification via /api/notifications/send', async () => {
    const res = await apiFetch('/notifications/send', {
      method: 'POST',
      token: adminAuth.token,
      body: {
        channel: 'both',
        type: 'system',
        title: 'Final System Security Audit Test',
        message: 'Automated E2E verification alert for SMS & Push pipeline.',
        recipientPhone: '+8801711000000',
      },
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.json?.data?.notifications?.length, 2);
    createdAdminNotifId = res.json.data.notifications[0].id;
  });

  await test('SECURITY: Normal user cannot mark or delete Admin private notification (IDOR 403)', async () => {
    assert.ok(createdAdminNotifId, 'Admin notification id required');
    const readRes = await apiFetch(`/notifications/${createdAdminNotifId}/read`, {
      method: 'PATCH',
      token: userAuth.token,
    });
    const delRes = await apiFetch(`/notifications/${createdAdminNotifId}`, {
      method: 'DELETE',
      token: userAuth.token,
    });
    assert.strictEqual(readRes.status, 403, `Expected 403 on cross-user markAsRead, got ${readRes.status}`);
    assert.strictEqual(delRes.status, 403, `Expected 403 on cross-user delete, got ${delRes.status}`);
  });

  await test('Admin can delete own test notification (200)', async () => {
    const delRes = await apiFetch(`/notifications/${createdAdminNotifId}`, {
      method: 'DELETE',
      token: adminAuth.token,
    });
    assert.strictEqual(delRes.status, 200);
  });

  // ── 4. End-to-End Booking Lifecycle, Idempotency & FSM ───────────────────
  console.log('\n4. End-to-End Emergency Booking Lifecycle & FSM');
  const idemKey = `e2e-test-${Date.now()}`;

  await test('User creates emergency booking with Idempotency-Key (201)', async () => {
    const res = await apiFetch('/bookings', {
      method: 'POST',
      token: userAuth.token,
      headers: { 'Idempotency-Key': idemKey },
      body: {
        patientName: `E2E Patient ${Date.now()}`,
        emergencyType: 'cardiac',
        pickupLocation: {
          address: 'Khilkhet Bus Stand, Dhaka',
          lat: 23.8282,
          lng: 90.4163,
        },
        destinationLocation: {
          address: 'Kurmitola General Hospital, Dhaka',
          lat: 23.8199,
          lng: 90.4095,
        },
        notes: 'Automated E2E verification trip',
      },
    });
    assert.strictEqual(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.json)}`);
    createdBookingId = res.json?.data?.booking?.id;
    assert.ok(createdBookingId, 'Missing created booking ID');
  });

  await test('Duplicate submission with same Idempotency-Key returns 409 Conflict', async () => {
    const res = await apiFetch('/bookings', {
      method: 'POST',
      token: userAuth.token,
      headers: { 'Idempotency-Key': idemKey },
      body: {
        patientName: 'Duplicate Attempt',
        emergencyType: 'cardiac',
        pickupLocation: { address: 'Khilkhet Bus Stand, Dhaka', lat: 23.8282, lng: 90.4163 },
      },
    });
    assert.strictEqual(res.status, 409);
  });

  await test('FSM: Invalid direct jump pending -> completed is rejected (400)', async () => {
    const res = await apiFetch(`/bookings/${createdBookingId}/status`, {
      method: 'PATCH',
      token: adminAuth.token,
      body: { status: 'completed' },
    });
    assert.strictEqual(res.status, 400);
  });

  await test('Driver accepts -> enroute -> arrived -> completed lifecycle succeeds', async () => {
    for (const nextStatus of ['accepted', 'enroute', 'arrived', 'completed']) {
      const res = await apiFetch(`/bookings/${createdBookingId}/status`, {
        method: 'PATCH',
        token: driverAuth.token,
        body: { status: nextStatus },
      });
      assert.strictEqual(
        res.status,
        200,
        `Transition to "${nextStatus}" failed (${res.status}): ${JSON.stringify(res.json)}`
      );
      assert.strictEqual(res.json?.data?.booking?.status, nextStatus);
    }
  });

  await test('FSM: Completed booking is immutable (cannot be cancelled -> 400)', async () => {
    const res = await apiFetch(`/bookings/${createdBookingId}/cancel`, {
      method: 'PATCH',
      token: userAuth.token,
    });
    assert.strictEqual(res.status, 400);
  });

  // ── 4B. Post-Trip Online Payment & Receipt Verification ──────────────────
  console.log('\n4B. Post-Trip Online Payment System & IDOR Security');
  await test('User can pay online via bKash after trip completion (201)', async () => {
    const res = await apiFetch('/payments/pay', {
      method: 'POST',
      token: userAuth.token,
      body: {
        bookingId: String(createdBookingId),
        amount: 2300,
        method: 'bkash',
        payerPhone: '01711000000',
      },
    });
    assert.strictEqual(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.json)}`);
    assert.ok(res.json?.data?.payment?.transactionId?.startsWith('TXN-BKA-'));
    assert.strictEqual(res.json?.data?.payment?.status, 'paid');
  });

  await test('Duplicate payment for same completed trip returns alreadyPaid=true (200)', async () => {
    const res = await apiFetch('/payments/pay', {
      method: 'POST',
      token: userAuth.token,
      body: {
        bookingId: String(createdBookingId),
        amount: 2300,
        method: 'nagad',
        payerPhone: '01711000000',
      },
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.json?.data?.alreadyPaid, true);
  });

  await test('Owner can fetch payment receipt & driver cannot read user receipt (IDOR 403)', async () => {
    const ownerRes = await apiFetch(`/payments/booking/${createdBookingId}`, { token: userAuth.token });
    const strangerRes = await apiFetch(`/payments/booking/${createdBookingId}`, { token: driverAuth.token });
    assert.strictEqual(ownerRes.status, 200);
    assert.strictEqual(ownerRes.json?.data?.payment?.status, 'paid');
    assert.strictEqual(strangerRes.status, 403);
  });

  // ── 5. Socket.IO Room Authorization Unit Tests ────────────────────────────
  console.log('\n5. Socket.IO Room Authorization Unit Checks');
  await test('Socket auth allows owner, assigned driver, admin, and blocks strangers', async () => {
    const booking = { id: 10, userId: 2, driverId: 5, status: 'enroute' };
    assert.strictEqual(
      verifyBookingRoomAuthorization({ user: { id: 2, role: 'user' }, booking }).authorized,
      true
    );
    assert.strictEqual(
      verifyBookingRoomAuthorization({ user: { id: 99, role: 'user' }, booking }).authorized,
      false
    );
    assert.strictEqual(
      verifyBookingRoomAuthorization({ user: { id: 7, role: 'driver' }, driverId: 5, booking }).authorized,
      true
    );
    assert.strictEqual(
      verifyBookingRoomAuthorization({ user: { id: 8, role: 'driver' }, driverId: 6, booking }).authorized,
      false
    );
    assert.strictEqual(
      verifyBookingRoomAuthorization({ user: { id: 1, role: 'admin' }, booking }).authorized,
      true
    );
  });

  // ── 6. Frontend Route & Security Header Verification ──────────────────────
  console.log('\n6. Frontend Pages & Security Header Verification');
  const pages = ['/', '/login', '/register', '/home', '/request', '/history', '/dashboard', '/active', '/admin'];
  await test(`All ${pages.length} core frontend routes respond with 200 OK & security headers`, async () => {
    for (const p of pages) {
      const res = await fetch(`${FRONTEND_URL}${p}`);
      assert.strictEqual(res.status, 200, `Frontend route ${p} returned ${res.status}`);
      if (p === '/') {
        assert.strictEqual(res.headers.get('x-content-type-options'), 'nosniff');
        assert.strictEqual(res.headers.get('x-frame-options'), 'SAMEORIGIN');
        assert.strictEqual(res.headers.get('x-powered-by'), null);
      }
    }
  });

  // ── Summary ───────────────────────────────────────────────────────────────
  console.log('\n==============================================================');
  console.log(` TEST SUMMARY: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  console.log('==============================================================\n');

  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
