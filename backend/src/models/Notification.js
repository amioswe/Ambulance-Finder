const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

const Notification = sequelize.define(
  'Notification',
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    userId: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    bookingId: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    channel: {
      type: DataTypes.ENUM('sms', 'push', 'both'),
      defaultValue: 'both',
      allowNull: false,
    },
    type: {
      type: DataTypes.ENUM(
        'sos',
        'accepted',
        'enroute',
        'arrived',
        'hospital',
        'completed',
        'cancelled',
        'system'
      ),
      defaultValue: 'system',
      allowNull: false,
    },
    title: {
      type: DataTypes.STRING(200),
      allowNull: false,
    },
    message: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    recipientPhone: {
      type: DataTypes.STRING(40),
      allowNull: true,
    },
    status: {
      type: DataTypes.ENUM('sent', 'delivered', 'failed'),
      defaultValue: 'delivered',
      allowNull: false,
    },
    provider: {
      type: DataTypes.STRING(60),
      defaultValue: 'AmbulanceFinder Gateway',
      allowNull: false,
    },
    isRead: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
      allowNull: false,
    },
    link: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    meta: {
      type: DataTypes.JSON,
      allowNull: true,
    },
  },
  {
    tableName: 'notifications',
    timestamps: true,
  }
);

module.exports = Notification;
