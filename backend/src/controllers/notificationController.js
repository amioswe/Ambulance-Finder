// backend/src/controllers/notificationController.js
const { Op } = require('sequelize');
const { Notification } = require('../models');
const { sendSMS, sendPushAlert } = require('../services/notificationService');

/**
 * GET /api/notifications
 * List notifications for logged-in user (plus role broadcasts) with unread & channel stats
 */
const getNotifications = async (req, res, next) => {
  try {
    const { channel, limit = 30 } = req.query;
    const maxRows = Math.min(Math.max(parseInt(limit, 10) || 30, 1), 100);

    const where = {};
    if (req.user.role !== 'admin') {
      where[Op.or] = [{ userId: req.user.id }, { userId: null }];
    }
    if (channel && ['sms', 'push', 'both'].includes(channel)) {
      where.channel = channel;
    }

    const notifications = await Notification.findAll({
      where,
      order: [['createdAt', 'DESC']],
      limit: maxRows,
    });

    const unreadCount = notifications.filter((n) => !n.isRead).length;
    const smsCount = notifications.filter((n) => n.channel === 'sms' || n.channel === 'both').length;
    const pushCount = notifications.filter((n) => n.channel === 'push' || n.channel === 'both').length;

    return res.status(200).json({
      success: true,
      message: 'Notifications retrieved successfully',
      data: {
        notifications,
        unreadCount,
        smsCount,
        pushCount,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/notifications/send
 * Send an SMS, Push Alert, or both channels (used by booking flows, admin broadcast & live demo test)
 */
const sendNotification = async (req, res, next) => {
  try {
    const {
      channel = 'both',
      type = 'system',
      title = 'AmbulanceFinder Alert',
      message,
      recipientPhone,
      bookingId = null,
      link = null,
      meta = null,
    } = req.body;

    if (!message || !String(message).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Notification message is required.',
        data: null,
      });
    }

    const io = req.app.get('io');
    const results = [];

    if (channel === 'sms' || channel === 'both') {
      const smsRes = await sendSMS({
        to: recipientPhone || '+8801700000000',
        userId: req.user?.id || null,
        bookingId,
        type,
        title,
        message,
        link,
        meta,
        io,
      });
      results.push(smsRes);
    }

    if (channel === 'push' || channel === 'both') {
      const pushRes = await sendPushAlert({
        userId: req.user?.id || null,
        bookingId,
        type,
        title,
        message,
        link,
        meta,
        io,
      });
      results.push(pushRes);
    }

    return res.status(201).json({
      success: true,
      message: `Notification dispatched via ${channel.toUpperCase()}`,
      data: { notifications: results },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/notifications/:id/read
 */
const markAsRead = async (req, res, next) => {
  try {
    const notif = await Notification.findByPk(req.params.id);
    if (!notif) {
      return res.status(404).json({
        success: false,
        message: 'Notification not found',
        data: null,
      });
    }

    // Security: Prevent IDOR — user can only mark own notifications or global broadcasts as read
    const isOwner = notif.userId !== null && String(notif.userId) === String(req.user.id);
    const isBroadcast = notif.userId === null;
    if (req.user.role !== 'admin' && !isOwner && !isBroadcast) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You cannot modify another user\'s notification.',
        data: null,
      });
    }

    notif.isRead = true;
    await notif.save();

    return res.status(200).json({
      success: true,
      message: 'Notification marked as read',
      data: { notification: notif },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/notifications/read-all
 */
const markAllAsRead = async (req, res, next) => {
  try {
    const where =
      req.user.role === 'admin'
        ? { isRead: false }
        : { isRead: false, [Op.or]: [{ userId: req.user.id }, { userId: null }] };

    await Notification.update({ isRead: true }, { where });

    return res.status(200).json({
      success: true,
      message: 'All notifications marked as read',
      data: null,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/notifications/:id
 */
const deleteNotification = async (req, res, next) => {
  try {
    const notif = await Notification.findByPk(req.params.id);
    if (!notif) {
      return res.status(404).json({
        success: false,
        message: 'Notification not found',
        data: null,
      });
    }

    // Security: Prevent IDOR — only the notification owner or an admin can delete it
    const isOwner = notif.userId !== null && String(notif.userId) === String(req.user.id);
    if (req.user.role !== 'admin' && !isOwner) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You cannot delete this notification.',
        data: null,
      });
    }

    await notif.destroy();
    return res.status(200).json({
      success: true,
      message: 'Notification deleted',
      data: null,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getNotifications,
  sendNotification,
  markAsRead,
  markAllAsRead,
  deleteNotification,
};
