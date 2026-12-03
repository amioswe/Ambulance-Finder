// backend/src/routes/notifications.js
const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { protect } = require('../middleware/auth');
const { notificationLimiter } = require('../middleware/security');
const {
  getNotifications,
  sendNotification,
  markAsRead,
  markAllAsRead,
  deleteNotification,
} = require('../controllers/notificationController');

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

// Protected notification endpoints
router.get('/', protect, getNotifications);
router.post(
  '/send',
  protect,
  notificationLimiter,
  [
    body('channel')
      .optional()
      .isIn(['sms', 'push', 'both'])
      .withMessage('channel must be sms, push, or both'),
    body('title')
      .optional()
      .isString()
      .trim()
      .isLength({ max: 160 })
      .withMessage('title must be at most 160 characters'),
    body('message')
      .isString()
      .trim()
      .notEmpty()
      .isLength({ max: 1000 })
      .withMessage('message is required (max 1000 characters)'),
    body('recipientPhone')
      .optional({ nullable: true })
      .isString()
      .isLength({ max: 32 })
      .withMessage('recipientPhone must be a valid phone string'),
  ],
  validate,
  sendNotification
);
router.patch('/read-all', protect, markAllAsRead);
router.patch('/:id/read', protect, markAsRead);
router.delete('/:id', protect, deleteNotification);

module.exports = router;
