const { Sequelize } = require('sequelize');
const mysql = require('mysql2/promise');

const DB_NAME = process.env.DB_NAME || 'ambulance_finder';
if (!/^[a-zA-Z0-9_]+$/.test(DB_NAME)) {
  throw new Error('Invalid DB_NAME environment variable: only alphanumeric characters and underscores are allowed.');
}
const DB_USER = process.env.DB_USER || 'root';
const DB_PASSWORD = process.env.DB_PASSWORD || '';
const DB_HOST = process.env.DB_HOST || 'localhost';
const DB_PORT = Number(process.env.DB_PORT || 3306);
const DB_SSL =
  process.env.DB_SSL === 'true' ||
  (process.env.NODE_ENV === 'production' &&
    DB_HOST !== 'localhost' &&
    DB_HOST !== '127.0.0.1' &&
    DB_HOST !== 'mysql' &&
    process.env.DB_SSL !== 'false');

const sslConfig = DB_SSL ? { minVersion: 'TLSv1.2', rejectUnauthorized: false } : undefined;

const sequelize = new Sequelize(DB_NAME, DB_USER, DB_PASSWORD, {
  host: DB_HOST,
  port: DB_PORT,
  dialect: 'mysql',
  logging: false,
  ...(sslConfig ? { dialectOptions: { ssl: sslConfig } } : {}),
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
      // Automatically create database locally (skipped gracefully on managed cloud DBs like Aiven/TiDB)
      if (process.env.DB_SKIP_CREATE !== 'true') {
        try {
          const connection = await mysql.createConnection({
            host: DB_HOST,
            port: DB_PORT,
            user: DB_USER,
            password: DB_PASSWORD,
            ...(sslConfig ? { ssl: sslConfig } : {}),
          });
          await connection.query(`CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\`;`);
          await connection.end();
        } catch (createErr) {
          console.warn(`CREATE DATABASE skipped (${createErr.code || createErr.message}); connecting directly to ${DB_NAME}...`);
        }
      }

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
