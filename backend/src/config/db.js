const { Sequelize } = require('sequelize');
const mysql = require('mysql2/promise');

const DB_NAME = process.env.DB_NAME || 'ambulance_finder';
if (!/^[a-zA-Z0-9_]+$/.test(DB_NAME)) {
  throw new Error('Invalid DB_NAME environment variable: only alphanumeric characters and underscores are allowed.');
}
const DB_USER = process.env.DB_USER || 'root';
const DB_PASSWORD = process.env.DB_PASSWORD || '';
const DB_HOST = process.env.DB_HOST || 'localhost';
const DB_PORT = process.env.DB_PORT || 3306;

const sequelize = new Sequelize(DB_NAME, DB_USER, DB_PASSWORD, {
  host: DB_HOST,
  port: DB_PORT,
  dialect: 'mysql',
  logging: false,
  pool: {
    max: 10,
    min: 0,
    acquire: 30000,
    idle: 10000,
  },
});

const connectDB = async (retryDelayMs = 3000) => {
  while (true) {
    try {
      // Automatically create database if it doesn't already exist
      const connection = await mysql.createConnection({
        host: DB_HOST,
        port: DB_PORT,
        user: DB_USER,
        password: DB_PASSWORD,
      });

      await connection.query(`CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\`;`);
      await connection.end();

      // Authenticate and sync with Sequelize
      await sequelize.authenticate();
      console.log(`MySQL Connected successfully to: ${DB_NAME} on ${DB_HOST}:${DB_PORT}`);

      // Load models & associations
      require('../models');

      // Sync all tables safely without creating redundant indexes
      await sequelize.sync();
      console.log('MySQL Database tables synchronized successfully.');

      // Auto-seed default accounts (Admin, User, Driver) if database is newly initialized
      const { User } = require('../models');
      const userCount = await User.count();
      if (userCount === 0) {
        console.log('No existing users found in database. Auto-seeding default demo accounts (Admin, User, Driver)...');
        const seedData = require('../seed');
        await seedData(false);
      }
      return;
    } catch (error) {
      console.error(
        `MySQL not ready on ${DB_HOST}:${DB_PORT} (${error.code || error.message}). Retrying in ${retryDelayMs / 1000}s...`
      );
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }
};

connectDB.connectDB = connectDB;
connectDB.sequelize = sequelize;

module.exports = connectDB;
