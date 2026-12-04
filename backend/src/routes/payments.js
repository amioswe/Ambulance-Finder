// backend/src/routes/payments.js
const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { protect } = require('../middleware/auth');
const { payForTrip, getPaymentByBooking, getMyPayments } = require('../controllers/paymentController');

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      data: { errors: errors.array() },
    });
  }
  next();
};

// POST /api/payments/pay — pay for a completed trip
router.post(
  '/pay',
  protect,
  [
    body('bookingId').notEmpty().isLength({ max: 100 }).withMessage('bookingId is required'),
    body('amount').isFloat({ gt: 0, max: 500000 }).withMessage('Valid amount is required'),
    body('method')
      .isIn(['bkash', 'nagad', 'rocket', 'card', 'sslcommerz', 'cash'])
      .withMessage('Valid payment method is required'),
    body('payerPhone').optional({ nullable: true }).isString().isLength({ max: 32 }),
    body('cardLast4').optional({ nullable: true }).isString().isLength({ max: 8 }),
  ],
  validate,
  payForTrip
);

// GET /api/payments/my — list user's payments
router.get('/my', protect, getMyPayments);

// GET /api/payments/booking/:bookingId — check payment status & receipt for a booking
router.get('/booking/:bookingId', protect, getPaymentByBooking);

module.exports = router;
