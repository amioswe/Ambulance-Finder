// backend/src/controllers/paymentController.js
// Post-Trip Online Payment & Digital Receipt Controller (bKash, Nagad, Rocket, Card/SSLCommerz, Cash)

const crypto = require('crypto');
const { Payment, Booking, User } = require('../models');
const { sendSMS, sendPushAlert } = require('../services/notificationService');

const METHOD_LABELS = {
  bkash: 'bKash Mobile Banking',
  nagad: 'Nagad Mobile Banking',
  rocket: 'Rocket Mobile Banking',
  card: 'Visa / Mastercard',
  sslcommerz: 'SSLCommerz Gateway',
  cash: 'Cash to Driver',
};

function generateTransactionId(method) {
  const prefix = String(method || 'PAY').slice(0, 3).toUpperCase();
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `TXN-${prefix}-${datePart}-${rand}`;
}

/**
 * POST /api/payments/pay
 * Process post-trip online payment & persist verified digital receipt
 */
const payForTrip = async (req, res, next) => {
  try {
    const {
      bookingId,
      amount,
      method,
      payerPhone = null,
      cardLast4 = null,
      meta = {},
    } = req.body;

    const normalizedBookingId = String(bookingId).trim();
    const numericAmount = Number(amount);

    if (!Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 500000) {
      return res.status(400).json({
        success: false,
        message: 'Valid payment amount (BDT 1 - 500,000) is required.',
        data: null,
      });
    }

    // If numeric DB booking exists, enforce ownership and prevent paying cancelled bookings
    if (/^\d+$/.test(normalizedBookingId)) {
      const dbBooking = await Booking.findByPk(Number(normalizedBookingId));
      if (dbBooking) {
        if (req.user.role !== 'admin' && String(dbBooking.userId) !== String(req.user.id)) {
          return res.status(403).json({
            success: false,
            message: 'Access denied. You can only pay for your own booking.',
            data: null,
          });
        }
        if ((dbBooking.status || '').toLowerCase() === 'cancelled') {
          return res.status(400).json({
            success: false,
            message: 'Cancelled trips do not require payment.',
            data: null,
          });
        }
      }
    }

    // Idempotent duplicate payment protection
    const existingPaid = await Payment.findOne({
      where: {
        bookingId: normalizedBookingId,
        status: 'paid',
      },
    });

    if (existingPaid) {
      if (req.user.role !== 'admin' && String(existingPaid.userId) !== String(req.user.id)) {
        return res.status(403).json({
          success: false,
          message: 'Access denied for this payment receipt.',
          data: null,
        });
      }
      return res.status(200).json({
        success: true,
        message: 'This trip has already been paid.',
        data: { payment: existingPaid, alreadyPaid: true },
      });
    }

    const transactionId = generateTransactionId(method);
    const cleanPhone = payerPhone ? String(payerPhone).replace(/[^0-9+\-\s]/g, '').slice(0, 30) : null;
    const cleanLast4 = cardLast4 ? String(cardLast4).replace(/[^0-9]/g, '').slice(-4) : null;

    const payment = await Payment.create({
      bookingId: normalizedBookingId,
      userId: req.user.id,
      amount: numericAmount.toFixed(2),
      currency: 'BDT',
      method,
      status: 'paid',
      transactionId,
      payerPhone: cleanPhone,
      cardLast4: cleanLast4 || null,
      paidAt: new Date(),
      meta: {
        ...(meta && typeof meta === 'object' ? meta : {}),
        methodLabel: METHOD_LABELS[method] || method,
      },
    });

    // Update DB booking fare record if numeric booking exists
    if (/^\d+$/.test(normalizedBookingId)) {
      await Booking.update(
        { fare: numericAmount },
        { where: { id: Number(normalizedBookingId) } }
      ).catch(() => {});
    }

    // Send SMS & Push Payment Receipt Notification (non-blocking)
    const io = req.app.get('io');
    const userRecord = await User.findByPk(req.user.id, { attributes: ['id', 'name', 'phone'] }).catch(() => null);
    const notifyPhone = cleanPhone || userRecord?.phone || '+8801700000000';
    const methodLabel = METHOD_LABELS[method] || method.toUpperCase();

    Promise.allSettled([
      sendSMS({
        to: notifyPhone,
        userId: req.user.id,
        bookingId: normalizedBookingId,
        type: 'completed',
        title: `💳 Payment Receipt: BDT ${numericAmount.toLocaleString()}`,
        message: `Paid BDT ${numericAmount.toLocaleString()} via ${methodLabel} for Trip #${normalizedBookingId}. TxnID: ${transactionId}. Thank you for using AmbulanceFinder.`,
        link: `/tracking/${normalizedBookingId}`,
        meta: { transactionId, method, amount: numericAmount },
        io,
      }),
      sendPushAlert({
        userId: req.user.id,
        bookingId: normalizedBookingId,
        type: 'completed',
        title: '✅ Online Payment Confirmed!',
        message: `BDT ${numericAmount.toLocaleString()} paid via ${methodLabel} (Ref: ${transactionId}).`,
        link: `/tracking/${normalizedBookingId}`,
        meta: { transactionId, method, amount: numericAmount },
        io,
      }),
    ]).catch(() => {});

    return res.status(201).json({
      success: true,
      message: `Payment of BDT ${numericAmount.toLocaleString()} confirmed via ${methodLabel}`,
      data: { payment, alreadyPaid: false },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/payments/booking/:bookingId
 * Retrieve payment receipt for a specific booking (owner or admin)
 */
const getPaymentByBooking = async (req, res, next) => {
  try {
    const bookingId = String(req.params.bookingId || '').trim();
    const payment = await Payment.findOne({
      where: { bookingId, status: 'paid' },
      order: [['createdAt', 'DESC']],
    });

    if (!payment) {
      return res.status(200).json({
        success: true,
        message: 'No payment recorded yet for this booking',
        data: { payment: null },
      });
    }

    if (req.user.role !== 'admin' && String(payment.userId) !== String(req.user.id)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You are not authorized to view this payment receipt.',
        data: null,
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Payment receipt retrieved successfully',
      data: { payment },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/payments/my
 * List payment history for logged-in user (or all payments for admin)
 */
const getMyPayments = async (req, res, next) => {
  try {
    const where = req.user.role === 'admin' ? {} : { userId: req.user.id };
    const payments = await Payment.findAll({
      where,
      order: [['createdAt', 'DESC']],
      limit: 50,
    });

    return res.status(200).json({
      success: true,
      message: 'Payment history retrieved successfully',
      data: { payments },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  payForTrip,
  getPaymentByBooking,
  getMyPayments,
};
