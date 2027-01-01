const { admin, firebaseInitialized } = require('../config/firebase');
const { pool } = require('../config/db');
const env = require('../config/env');
const { fail } = require('../utils/response');
const { isLocalSessionToken, verifyAuthToken } = require('../utils/token');

const USER_SELECT_COLUMNS = `
  id, firebase_uid, name, email, avatar_url, total_points, daily_streak,
  token_version, created_at, (password_hash IS NOT NULL AND password_hash <> '') AS has_password
`;

function toSafeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    firebase_uid: row.firebase_uid,
    name: row.name,
    email: row.email,
    avatar_url: row.avatar_url || null,
    has_password: Boolean(row.has_password),
    total_points: row.total_points ?? 0,
    daily_streak: row.daily_streak ?? 0,
    created_at: row.created_at,
  };
}

function createAuthError(message, status = 401, code = undefined) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

function mapFirebaseVerifyError(err) {
  const code = err?.code || '';
  if (code === 'auth/id-token-expired') {
    return createAuthError(
      'Token login Google telah kedaluwarsa. Silakan coba masuk kembali.',
      401,
      code
    );
  }
  if (code === 'auth/id-token-revoked') {
    return createAuthError(
      'Sesi Google telah dicabut. Silakan masuk kembali dengan Google.',
      401,
      code
    );
  }
  if (code === 'auth/argument-error' || code === 'auth/invalid-id-token') {
    return createAuthError(
      'Token Google tidak valid atau berbeda project Firebase.',
      401,
      code
    );
  }
  return createAuthError(
    'Verifikasi token Google gagal. Pastikan project Firebase frontend dan backend sama.',
    401,
    code || 'FIREBASE_VERIFY_FAILED'
  );
}

async function resolveAuth(req) {
  const header = req.headers.authorization || '';
  const hasBearer = header.startsWith('Bearer ');

  if (hasBearer) {
    const token = header.slice(7).trim();
    if (!token) {
      throw createAuthError('Token autentikasi kosong.', 401, 'EMPTY_TOKEN');
    }

    if (isLocalSessionToken(token)) {
      const payload = verifyAuthToken(token);
      if (!payload) {
        throw createAuthError(
          'Sesi tidak valid atau kedaluwarsa. Silakan masuk kembali.',
          401,
          'INVALID_SESSION'
        );
      }

      const [rows] = await pool.query(
        `SELECT ${USER_SELECT_COLUMNS} FROM users WHERE id = ? LIMIT 1`,
        [payload.sub]
      );
      if (rows.length === 0) {
        throw createAuthError(
          'Akun tidak ditemukan. Silakan masuk kembali.',
          401,
          'USER_NOT_FOUND'
        );
      }

      if (Number(rows[0].token_version ?? 0) !== Number(payload.tv)) {
        throw createAuthError(
          'Sesi telah berakhir. Silakan masuk kembali.',
          401,
          'SESSION_REVOKED'
        );
      }

      return {
        firebaseUid: rows[0].firebase_uid,
        email: (rows[0].email || '').trim().toLowerCase(),
        emailVerified: true,
        name: rows[0].name,
        picture: rows[0].avatar_url || null,
        user: toSafeUser(rows[0]),
        tokenVersion: Number(rows[0].token_version ?? 0),
        authType: 'local_token',
      };
    }

    if (!firebaseInitialized) {
      throw createAuthError(
        'Firebase Admin SDK belum aktif di server. Pastikan FIREBASE_SERVICE_ACCOUNT_PATH di backend/.env mengarah ke file service account JSON yang valid, lalu restart server.',
        500,
        'FIREBASE_NOT_INITIALIZED'
      );
    }

    let decoded;
    try {
      decoded = await admin.auth().verifyIdToken(token);
    } catch (verifyErr) {
      throw mapFirebaseVerifyError(verifyErr);
    }

    const [rows] = await pool.query(
      `SELECT ${USER_SELECT_COLUMNS} FROM users WHERE firebase_uid = ? LIMIT 1`,
      [decoded.uid]
    );

    return {
      firebaseUid: decoded.uid,
      email: (decoded.email || '').trim().toLowerCase(),
      emailVerified: Boolean(decoded.email_verified),
      name:
        decoded.name ||
        (decoded.email ? decoded.email.split('@')[0] : 'Peserta'),
      picture: decoded.picture || null,
      user: toSafeUser(rows[0] || null),
      tokenVersion: rows[0] ? Number(rows[0].token_version ?? 0) : 0,
      authType: 'firebase',
    };
  }

  if (env.allowDevAuth && req.headers['x-dev-uid']) {
    const devUid = String(req.headers['x-dev-uid']).trim();
    const devEmail = String(req.headers['x-dev-email'] || '').trim().toLowerCase();
    const devName = String(req.headers['x-dev-name'] || 'Raka').trim();
    const [rows] = await pool.query(
      `SELECT ${USER_SELECT_COLUMNS} FROM users WHERE firebase_uid = ? LIMIT 1`,
      [devUid]
    );
    return {
      firebaseUid: devUid,
      email: devEmail || (rows[0] ? rows[0].email : `${devUid}@local.test`),
      emailVerified: false,
      name: devName,
      picture: null,
      user: toSafeUser(rows[0] || null),
      tokenVersion: rows[0] ? Number(rows[0].token_version ?? 0) : 0,
      authType: 'dev',
    };
  }

  return null;
}

async function requireAuth(req, res, next) {
  try {
    const authData = await resolveAuth(req);
    if (!authData) {
      return fail(res, 'Silakan login terlebih dahulu.', 401);
    }
    req.auth = authData;
    next();
  } catch (err) {
    console.warn('[Auth] Verify failed:', err?.code || err?.message);
    if (err?.status === 500) {
      return fail(res, err.message, 500);
    }
    if (err?.status === 401) {
      return fail(
        res,
        err.message || 'Token autentikasi tidak valid atau kedaluwarsa.',
        401
      );
    }
    next(err);
  }
}

async function optionalAuth(req, res, next) {
  try {
    req.auth = await resolveAuth(req);
  } catch {
    req.auth = null;
  }
  next();
}

module.exports = { requireAuth, optionalAuth, toSafeUser, USER_SELECT_COLUMNS };
