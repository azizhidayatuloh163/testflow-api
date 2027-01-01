require('dotenv').config();

module.exports = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 3000,
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'testflow_db',
  },
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean),
  firebaseKeyPath: process.env.FIREBASE_SERVICE_ACCOUNT_PATH || '',
  allowDevAuth:
    process.env.NODE_ENV !== 'production' &&
    process.env.ALLOW_DEV_AUTH === 'true',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
};