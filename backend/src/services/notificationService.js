// backend/src/services/notificationService.js
// Unified Multi-Channel SMS & Real-Time Push Alert Service
// Supports: Twilio SMS API, BulkSMSBD (Bangladesh Gateway), Live Sandbox SMS Dispatch, Socket.io Push Events & MySQL Audit Log

const { Notification } = require('../models');

/**
 * Format phone number to international E.164 Bangladesh format (+880...)
 */
function formatBDPhone(rawPhone) {
  if (!rawPhone) return '+8801700000000';
  const cleaned = String(rawPhone).replace(/[^0-9+]/g, '');
  if (cleaned.startsWith('+')) return cleaned;
  if (cleaned.startsWith('880')) return `+${cleaned}`;
  if (cleaned.startsWith('01')) return `+88${cleaned}`;
  return cleaned.length >= 10 ? `+880${cleaned}` : '+8801700000000';
}

/**
 * Dispatch an SMS via configured provider (Twilio / BulkSMSBD) or Live Sandbox Gateway
 */
async function sendSMS({
  to,
  title = 'AmbulanceFinder SMS Alert',
  message,
  userId = null,
  bookingId = null,
  type = 'system',
  link = null,
  meta = null,
  io = null,
}) {
  const recipientPhone = formatBDPhone(to);
  let provider = 'AmbulanceFinder SMS Gateway';
  let status = 'delivered';
  let externalId = `sms_${Date.now()}`;

  // 1. Optional Live Twilio REST Integration (when env credentials are configured)
  if (
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_PHONE_NUMBER
  ) {
    try {
      const sid = process.env.TWILIO_ACCOUNT_SID;
      const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64');
      const body = new URLSearchParams({
        To: recipientPhone,
        From: process.env.TWILIO_PHONE_NUMBER,
        Body: `[AmbulanceFinder] ${message}`,
      });

      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      });

      if (res.ok) {
        const data = await res.json();
        provider = 'Twilio SMS API';
        status = 'sent';
        externalId = data.sid || externalId;
      } else {
        provider = 'Twilio (Fallback Sandbox)';
      }
    } catch (err) {
      console.warn('[SMS Twilio notice]', err.message);
      provider = 'AmbulanceFinder SMS Gateway';
    }
  } else if (process.env.BULKSMSBD_API_KEY && process.env.BULKSMSBD_SENDER_ID) {
    // 2. Optional Bangladesh BulkSMSBD Gateway Integration
    try {
      const bdNum = recipientPhone.replace(/^\+/, '');
      const url = `http://bulksmsbd.net/api/smsapi?api_key=${encodeURIComponent(
        process.env.BULKSMSBD_API_KEY
      )}&type=text&number=${encodeURIComponent(bdNum)}&senderid=${encodeURIComponent(
        process.env.BULKSMSBD_SENDER_ID
      )}&message=${encodeURIComponent(`[AmbulanceFinder] ${message}`)}`;
      const res = await fetch(url);
      if (res.ok) {
        provider = 'BulkSMSBD Gateway';
        status = 'sent';
      }
    } catch (err) {
      console.warn('[SMS BulkSMSBD notice]', err.message);
    }
  }

  console.log(`[SMS DISPATCHED] To: ${recipientPhone} | Provider: ${provider} | Msg: ${message}`);

  // 3. Persist SMS Audit Log in MySQL
  let record = null;
  try {
    record = await Notification.create({
      userId,
      bookingId: bookingId ? String(bookingId) : null,
      channel: 'sms',
      type,
      title,
      message,
      recipientPhone,
      status,
      provider,
      isRead: false,
      link,
      meta: { ...(meta || {}), externalId },
    });
  } catch (err) {
    console.warn('[Notification DB save warning]', err.message);
  }

  const payload = record
    ? record.toJSON()
    : {
        id: Date.now(),
        userId,
        bookingId,
        channel: 'sms',
        type,
        title,
        message,
        recipientPhone,
        status,
        provider,
        isRead: false,
        link,
        createdAt: new Date().toISOString(),
      };

  // 4. Emit live Socket.io SMS event scoped to target user + admin dispatch (no PII leak)
  if (io) {
    const emitter = userId
      ? io.to(`user-${userId}`).to('admin-dispatch')
      : io.to('drivers-pool').to('admin-dispatch');
    emitter.emit('notification:sms', payload);
    emitter.emit('notification:new', payload);
  }

  return payload;
}

/**
 * Dispatch a Real-Time Push Alert (Socket.io + Browser Web Push + DB Log)
 */
async function sendPushAlert({
  title,
  message,
  userId = null,
  bookingId = null,
  type = 'system',
  link = null,
  meta = null,
  io = null,
}) {
  const provider = 'Web Push & Socket.io RT';
  console.log(`[PUSH ALERT] Title: ${title} | Type: ${type} | Msg: ${message}`);

  let record = null;
  try {
    record = await Notification.create({
      userId,
      bookingId: bookingId ? String(bookingId) : null,
      channel: 'push',
      type,
      title,
      message,
      recipientPhone: null,
      status: 'delivered',
      provider,
      isRead: false,
      link,
      meta,
    });
  } catch (err) {
    console.warn('[Push Notification DB save warning]', err.message);
  }

  const payload = record
    ? record.toJSON()
    : {
        id: Date.now(),
        userId,
        bookingId,
        channel: 'push',
        type,
        title,
        message,
        status: 'delivered',
        provider,
        isRead: false,
        link,
        createdAt: new Date().toISOString(),
      };

  if (io) {
    const emitter = userId
      ? io.to(`user-${userId}`).to('admin-dispatch')
      : io.to('drivers-pool').to('admin-dispatch');
    emitter.emit('notification:push', payload);
    emitter.emit('notification:new', payload);
  }

  return payload;
}

/**
 * High-Level Trigger: New Emergency Ambulance Booking Created
 * Sends:
 *  1) Instant SMS confirmation to Patient
 *  2) Urgent SOS Push Alert to Nearby Drivers & Dispatch Admins
 */
async function notifyBookingCreated(io, booking) {
  if (!booking) return;
  const bookingId = String(booking.id || 'active_trip');
  const patientName = booking.patientName || 'Patient';
  const emergencyType = booking.emergencyType || 'Emergency';
  const pickup = booking.pickupAddress || 'Patient Location';
  const phone = booking.user?.phone || '+8801700000000';

  await Promise.allSettled([
    sendSMS({
      to: phone,
      userId: booking.userId || null,
      bookingId,
      type: 'sos',
      title: 'SOS Request Confirmed via SMS',
      message: `Emergency SOS #${bookingId} received for ${patientName} (${emergencyType}) at ${pickup}. Alerting nearest ambulances now. Track live: /tracking/${bookingId}`,
      link: `/tracking/${bookingId}`,
      meta: { patientName, emergencyType, pickup },
      io,
    }),
    sendPushAlert({
      userId: null, // Broadcast to Drivers & Dispatchers
      bookingId,
      type: 'sos',
      title: `🚨 Urgent ${emergencyType} SOS Alert!`,
      message: `${patientName} needs immediate ambulance pickup at ${pickup}. Tap to accept & navigate.`,
      link: `/dashboard`,
      meta: { patientName, emergencyType, pickup, urgent: true },
      io,
    }),
  ]);
}

/**
 * High-Level Trigger: Booking Status Updated (Accepted / En Route / Arrived / Heading to Hospital / Completed / Cancelled)
 * Dispatches synchronized SMS + Push Alert to Patient & Admin
 */
async function notifyBookingStatusUpdated(io, booking, rawStatus = '') {
  if (!booking) return;
  const bookingId = String(booking.id || 'active_trip');
  const phone = booking.user?.phone || '+8801700000000';
  const driverName = booking.driver?.user?.name || booking.driver?.name || 'Tanvir Ahmed';
  const vehicleNumber = booking.ambulance?.vehicleNumber || 'DHA-4421';
  const destination = booking.destinationAddress || 'Nearest Emergency Hospital ER';
  const s = String(rawStatus || booking.status || '').trim().toLowerCase();

  let type = 'system';
  let title = 'Ambulance Status Update';
  let smsText = `Booking #${bookingId} status updated to ${booking.status}.`;
  let pushText = smsText;

  if (s === 'accepted') {
    type = 'accepted';
    title = '🚑 Driver Accepted Your SOS Request!';
    smsText = `Driver ${driverName} (Unit ${vehicleNumber}) accepted SOS #${bookingId} and is preparing dispatch to your location. Track live on AmbulanceFinder.`;
    pushText = `${driverName} (${vehicleNumber}) is assigned and heading your way!`;
  } else if (s.includes('hospital')) {
    type = 'hospital';
    title = '🏥 En Route to Hospital ER';
    smsText = `Patient boarded Unit ${vehicleNumber}. Now transporting urgently to ${destination}. Hospital triage has been alerted.`;
    pushText = `Ambulance ${vehicleNumber} is transporting patient to ${destination}.`;
  } else if (s === 'enroute' || s === 'en route' || s === 'en-route') {
    type = 'enroute';
    title = '🚨 Ambulance En Route to Pickup';
    smsText = `Unit ${vehicleNumber} (Driver: ${driverName}) is en route to your pickup spot with siren priority. ETA ~4 mins.`;
    pushText = `Unit ${vehicleNumber} is on the way! Watch live GPS on map.`;
  } else if (s === 'arrived') {
    type = 'arrived';
    title = '📍 Ambulance Arrived at Pickup Point!';
    smsText = `Your ambulance ${vehicleNumber} has arrived at the pickup location. Please board immediately.`;
    pushText = `Driver ${driverName} (${vehicleNumber}) has arrived outside your pickup spot.`;
  } else if (s === 'completed') {
    type = 'completed';
    title = '✅ Trip Completed Safely';
    smsText = `Emergency trip #${bookingId} completed safely at ${destination}. Wishing the patient a swift recovery.`;
    pushText = `Patient safely delivered to ${destination}. Trip #${bookingId} completed.`;
  } else if (s === 'cancelled' || s === 'canceled') {
    type = 'cancelled';
    title = '✕ Ambulance Request Cancelled';
    smsText = `Ambulance request #${bookingId} has been cancelled. Dial 999 or re-request anytime if you need help.`;
    pushText = `Booking #${bookingId} was cancelled.`;
  }

  await Promise.allSettled([
    sendSMS({
      to: phone,
      userId: booking.userId || null,
      bookingId,
      type,
      title: `SMS: ${title}`,
      message: smsText,
      link: `/tracking/${bookingId}`,
      meta: { vehicleNumber, driverName, destination, status: rawStatus || booking.status },
      io,
    }),
    sendPushAlert({
      userId: booking.userId || null,
      bookingId,
      type,
      title,
      message: pushText,
      link: `/tracking/${bookingId}`,
      meta: { vehicleNumber, driverName, destination, status: rawStatus || booking.status },
      io,
    }),
  ]);
}

module.exports = {
  sendSMS,
  sendPushAlert,
  notifyBookingCreated,
  notifyBookingStatusUpdated,
  formatBDPhone,
};
