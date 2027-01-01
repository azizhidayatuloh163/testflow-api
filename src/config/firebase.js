
const fs = require('fs');
const path = require('path');
const admin = require('firebase-admin');
const env = require('./env');

const backendRoot = path.resolve(__dirname, '../..');
let firebaseInitialized = false;

function resolveKeyPath(rawPath) {
  const cleaned = String(rawPath || '').trim().replace(/^["']|["']$/g, '');
  if (!cleaned) return '';
  return path.isAbsolute(cleaned)
    ? cleaned
    : path.resolve(backendRoot, cleaned);
}

const rawKeyPath = env.firebaseKeyPath || process.env.FIREBASE_SERVICE_ACCOUNT_PATH;

if (admin.apps.length > 0) {
  firebaseInitialized = true;
} else if (rawKeyPath) {
  const resolved = resolveKeyPath(rawKeyPath);
  if (fs.existsSync(resolved)) {
    try {
      const serviceAccount = JSON.parse(fs.readFileSync(resolved, 'utf8'));
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
      });
      firebaseInitialized = true;
      console.log(
        `Admin SDK initialized (project: ${serviceAccount.project_id || 'unknown'}).`
      );
    } catch (err) {
      console.error(
        `Gagal memuat service account di ${resolved}:`,
        err.message
      );
    }
  } else {
    console.warn(`Key file tidak ditemukan di: ${resolved}`);
  }
} else {
  console.warn(
    'FIREBASE_SERVICE_ACCOUNT_PATH kosong. Dev Auth aktif:',
    env.allowDevAuth
  );
}

module.exports = { admin, firebaseInitialized };