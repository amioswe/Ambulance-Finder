const jwt = require('jsonwebtoken');

/**
 * Pure authorization function: verifies if a user has permission to access a booking room
 *
 * @param {Object} params
 * @param {Object} params.user - Decoded/authenticated user { id, role }
 * @param {number|null} [params.driverId] - Driver ID if user has a driver profile
 * @param {Object} params.booking - Booking instance { id, userId, driverId, status }
 * @returns {{ authorized: boolean, reason: string }}
 */
const verifyBookingRoomAuthorization = ({ user, driverId, booking }) => {
  if (!user || !user.id || !user.role) {
    return { authorized: false, reason: 'Unauthenticated or invalid user context' };
  }

  if (!booking) {
    return { authorized: false, reason: 'Booking does not exist' };
  }

  // 1. Admin: System-wide dispatch oversight
  if (user.role === 'admin') {
    return { authorized: true, reason: 'admin_oversight' };
  }

  // 2. Patient / User: Strict ownership check
  if (user.role === 'user') {
    if (booking.userId === user.id) {
      return { authorized: true, reason: 'booking_owner' };
    }
    return { authorized: false, reason: 'User does not own this booking' };
  }

  // 3. Driver: Must be assigned driver OR booking is pending in open dispatch pool
  if (user.role === 'driver') {
    if (driverId && booking.driverId === driverId) {
      return { authorized: true, reason: 'assigned_driver' };
    }
    if (!booking.driverId && booking.status === 'pending') {
      return { authorized: true, reason: 'pending_dispatch_pool' };
    }
    return { authorized: false, reason: 'Driver not assigned to this booking' };
  }

  // 4. Any other role is strictly unauthorized
  return { authorized: false, reason: `Unauthorized role: ${user.role}` };
};

/**
 * Socket.io event handler
 * @param {import('socket.io').Server} io
 */
const socketHandler = (io) => {
  // ─── Middleware: authenticate socket connection via JWT ─────────────────────
  io.use(async (socket, next) => {
    try {
      const rawToken =
        socket.handshake.auth?.token ||
        socket.handshake.headers?.authorization ||
        socket.handshake.query?.token;

      if (!rawToken) {
        return next(new Error('Authentication error: No token provided'));
      }

      const token = rawToken.startsWith('Bearer ')
        ? rawToken.slice(7).trim()
        : rawToken.trim();

      if (!token) {
        return next(new Error('Authentication error: Empty token'));
      }

      let decoded;
      try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
      } catch (jwtErr) {
        if (jwtErr.name === 'TokenExpiredError') {
          return next(new Error('Authentication error: Token expired'));
        }
        return next(new Error('Authentication error: Invalid token'));
      }

      const { User, Driver } = require('../models');
      const user = await User.findByPk(decoded.id, {
        attributes: ['id', 'name', 'email', 'role'],
      });

      if (!user) {
        return next(new Error('Authentication error: User no longer exists'));
      }

      socket.user = {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      };

      if (user.role === 'driver') {
        const driver = await Driver.findOne({
          where: { userId: user.id },
          attributes: ['id', 'isOnline'],
        });
        socket.driverId = driver ? driver.id : null;
      } else {
        socket.driverId = null;
      }

      next();
    } catch (err) {
      console.error('Socket authentication error:', err.message);
      return next(new Error('Authentication error: Server error during auth'));
    }
  });

  // ─── Connection Handler ─────────────────────────────────────────────────────
  io.on('connection', (socket) => {
    console.log(
      `Socket connected: ${socket.id} | User: ${socket.user?.id} (${socket.user?.role})`
    );

    // Join personal user room for private notifications
    if (socket.user?.id) {
      socket.join(`user-${socket.user.id}`);
    }

    // Role-specific channels
    if (socket.user?.role === 'admin') {
      socket.join('admin-dispatch');
    } else if (socket.user?.role === 'driver') {
      socket.join('drivers-pool');
      if (socket.driverId) {
        socket.join(`driver-${socket.driverId}`);
      }
    }

    /**
     * Join a booking room to receive real-time updates for that booking
     * Client emits: { bookingId: number|string } with optional callback ack
     */
    socket.on('join:booking', async (data, callback) => {
      const ack = typeof callback === 'function' ? callback : () => {};

      try {
        const bookingId =
          typeof data === 'object' && data !== null ? data.bookingId : data;
        const parsedBookingId = parseInt(bookingId, 10);

        if (!parsedBookingId || isNaN(parsedBookingId) || parsedBookingId <= 0) {
          const errMsg = 'Invalid booking ID';
          socket.emit('error', { message: errMsg, code: 'INVALID_ID' });
          socket.emit('booking:error', {
            message: errMsg,
            code: 'INVALID_ID',
            bookingId,
          });
          return ack({ success: false, message: errMsg, code: 'INVALID_ID' });
        }

        const { Booking } = require('../models');
        const booking = await Booking.findByPk(parsedBookingId, {
          attributes: ['id', 'userId', 'driverId', 'status'],
        });

        if (!booking) {
          const errMsg = 'Booking not found';
          socket.emit('error', { message: errMsg, code: 'NOT_FOUND' });
          socket.emit('booking:error', {
            message: errMsg,
            code: 'NOT_FOUND',
            bookingId: parsedBookingId,
          });
          return ack({ success: false, message: errMsg, code: 'NOT_FOUND' });
        }

        // Enforce strict booking room authorization
        const authResult = verifyBookingRoomAuthorization({
          user: socket.user,
          driverId: socket.driverId,
          booking,
        });

        if (!authResult.authorized) {
          const errMsg = 'Unauthorized access to booking room';
          console.warn(
            `[Socket Auth Denied] Socket ${socket.id} (User ${socket.user?.id}, Role: ${socket.user?.role}) denied from booking ${parsedBookingId}: ${authResult.reason}`
          );
          socket.emit('error', {
            message: errMsg,
            code: 'FORBIDDEN',
            reason: authResult.reason,
          });
          socket.emit('booking:error', {
            message: errMsg,
            code: 'FORBIDDEN',
            bookingId: parsedBookingId,
          });
          return ack({ success: false, message: errMsg, code: 'FORBIDDEN' });
        }

        const room = `booking-${parsedBookingId}`;
        socket.join(room);

        console.log(
          `[Socket Auth Success] Socket ${socket.id} (User ${socket.user.id}, ${socket.user.role}) joined ${room} [${authResult.reason}]`
        );

        socket.emit('joined:booking', {
          success: true,
          bookingId: parsedBookingId,
          room,
          status: booking.status,
          message: `Joined booking room ${room}`,
        });

        return ack({
          success: true,
          bookingId: parsedBookingId,
          room,
          status: booking.status,
        });
      } catch (err) {
        console.error('Socket room auth internal error:', err);
        const errMsg = 'Internal error verifying booking room authorization';
        socket.emit('error', { message: errMsg, code: 'INTERNAL_ERROR' });
        return ack({ success: false, message: errMsg, code: 'INTERNAL_ERROR' });
      }
    });

    /**
     * Leave a booking room
     * Client emits: { bookingId: number|string }
     */
    socket.on('leave:booking', (data, callback) => {
      const ack = typeof callback === 'function' ? callback : () => {};
      const bookingId =
        typeof data === 'object' && data !== null ? data.bookingId : data;
      const parsedBookingId = parseInt(bookingId, 10);

      if (!parsedBookingId) {
        return ack({ success: false, message: 'Invalid booking ID' });
      }

      const room = `booking-${parsedBookingId}`;
      socket.leave(room);
      console.log(`Socket ${socket.id} left room: ${room}`);

      socket.emit('left:booking', {
        success: true,
        bookingId: parsedBookingId,
        room,
      });
      return ack({ success: true, bookingId: parsedBookingId, room });
    });

    /**
     * Driver sends location update
     * Client emits: { bookingId, driverId, ambulanceId, lat, lng, speed, heading }
     * Server verifies authorization and broadcasts to `booking-${bookingId}` room
     */
    socket.on('driver:location-update', async (data, callback) => {
      const ack = typeof callback === 'function' ? callback : () => {};

      try {
        const { bookingId, driverId, ambulanceId, lat, lng, speed, heading } =
          data || {};
        const parsedBookingId = parseInt(bookingId, 10);

        if (
          !parsedBookingId ||
          typeof lat !== 'number' ||
          typeof lng !== 'number' ||
          lat < -90 ||
          lat > 90 ||
          lng < -180 ||
          lng > 180
        ) {
          const errMsg = 'Valid bookingId, numeric lat (-90..90) and lng (-180..180) are required';
          socket.emit('error', { message: errMsg, code: 'INVALID_PAYLOAD' });
          return ack({ success: false, message: errMsg });
        }

        // Authorization check: must be driver or admin
        if (socket.user.role !== 'driver' && socket.user.role !== 'admin') {
          const errMsg = 'Unauthorized: Only drivers or admins can emit location updates';
          socket.emit('error', { message: errMsg, code: 'FORBIDDEN' });
          return ack({ success: false, message: errMsg });
        }

        // If driver, verify driver is actually assigned to this booking
        if (socket.user.role === 'driver') {
          const { Booking } = require('../models');
          const booking = await Booking.findByPk(parsedBookingId, {
            attributes: ['id', 'driverId', 'status'],
          });

          if (!booking || booking.driverId !== socket.driverId) {
            const errMsg = 'Unauthorized: You are not the assigned driver for this booking';
            socket.emit('error', { message: errMsg, code: 'FORBIDDEN' });
            return ack({ success: false, message: errMsg });
          }
        }

        const room = `booking-${parsedBookingId}`;
        const payload = {
          bookingId: parsedBookingId,
          driverId: socket.driverId || driverId || null,
          ambulanceId: ambulanceId || null,
          location: { lat, lng },
          speed: typeof speed === 'number' ? speed : null,
          heading: typeof heading === 'number' ? heading : null,
          timestamp: new Date().toISOString(),
        };

        io.to(room).emit('ambulance:location', payload);
        return ack({ success: true });
      } catch (err) {
        console.error('Error in driver:location-update:', err.message);
        return ack({ success: false, message: 'Internal server error' });
      }
    });

    /**
     * Driver emits generic location
     */
    socket.on('driver:location', async (data) => {
      try {
        if (socket.user.role !== 'driver' || !socket.driverId) return;
        const { lat, lng } = data || {};
        if (typeof lat !== 'number' || typeof lng !== 'number') return;

        socket.broadcast.emit('driver:global-location', {
          driverId: socket.driverId,
          lat,
          lng,
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        console.error('Error in driver:location:', err.message);
      }
    });

    /**
     * Booking status change notification
     * Only admin or assigned driver can broadcast status changes
     */
    socket.on(
      'booking:status-change',
      async ({ bookingId, status, booking }, callback) => {
        const ack = typeof callback === 'function' ? callback : () => {};

        try {
          const parsedBookingId = parseInt(bookingId, 10);
          if (!parsedBookingId || !status) {
            const errMsg = 'bookingId and status are required';
            socket.emit('error', { message: errMsg, code: 'INVALID_PAYLOAD' });
            return ack({ success: false, message: errMsg });
          }

          if (socket.user.role !== 'admin' && socket.user.role !== 'driver') {
            const errMsg = 'Unauthorized to push booking status changes';
            socket.emit('error', { message: errMsg, code: 'FORBIDDEN' });
            return ack({ success: false, message: errMsg });
          }

          if (socket.user.role === 'driver') {
            const { Booking } = require('../models');
            const b = await Booking.findByPk(parsedBookingId, {
              attributes: ['id', 'driverId'],
            });
            if (!b || b.driverId !== socket.driverId) {
              const errMsg = 'Unauthorized: Driver not assigned to this booking';
              socket.emit('error', { message: errMsg, code: 'FORBIDDEN' });
              return ack({ success: false, message: errMsg });
            }
          }

          const room = `booking-${parsedBookingId}`;
          const eventPayload = {
            bookingId: parsedBookingId,
            status,
            booking: booking || null,
            timestamp: new Date().toISOString(),
          };

          io.to(room).emit('booking:status-change', eventPayload);
          io.to(room).emit('booking:status', eventPayload);

          return ack({ success: true });
        } catch (err) {
          console.error('Error in booking:status-change:', err.message);
          return ack({ success: false, message: 'Internal server error' });
        }
      }
    );

    /**
     * Driver comes online notification
     */
    socket.on('driver:online', ({ driverId, ambulanceId, location }) => {
      if (socket.user.role !== 'driver' && socket.user.role !== 'admin') return;
      socket.broadcast.emit('driver:online', {
        driverId: socket.driverId || driverId,
        ambulanceId,
        location,
      });
    });

    socket.on('disconnect', (reason) => {
      console.log(`Socket disconnected: ${socket.id} | Reason: ${reason}`);
    });

    socket.on('error', (err) => {
      console.error(`Socket error [${socket.id}]:`, err.message);
    });
  });
};

module.exports = socketHandler;
module.exports.verifyBookingRoomAuthorization = verifyBookingRoomAuthorization;
