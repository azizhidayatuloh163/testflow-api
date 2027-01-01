const crypto = require('node:crypto');
const { pool } = require('../config/db');
const { ok, fail } = require('../utils/response');
const { signAuthToken } = require('../utils/token');
const { getServerTodayKey } = require('../utils/date');
const { fetchStreakSnapshot } = require('./streak.controller');
const { toSafeUser, USER_SELECT_COLUMNS } = require('../middlewares/auth.middleware');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_AVATAR_BYTES = 550 * 1024;
const ALLOWED_AVATAR_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function matchesImageMagicBytes(mime, buf) {
  if (buf.length < 12) return false;
  if (mime === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    );
  }
  if (mime === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function validateAvatarDataUri(raw) {
  if (typeof raw !== 'string') {
    return { valid: false, message: 'Format foto profil tidak valid.' };
  }
  const value = raw.trim();
  const prefix = 'data:';
  const marker = ';base64,';
  if (!value.startsWith(prefix)) {
    return { valid: false, message: 'Format foto profil harus berupa data URI gambar.' };
  }
  const markerIndex = value.indexOf(marker);
  if (markerIndex === -1) {
    return { valid: false, message: 'Encoding foto profil tidak valid.' };
  }
  let mime = value.slice(prefix.length, markerIndex).toLowerCase();
  if (mime === 'image/jpg') mime = 'image/jpeg';
  if (!ALLOWED_AVATAR_MIMES.has(mime)) {
    return { valid: false, message: 'Foto profil hanya mendukung JPG, PNG, atau WebP.' };
  }
  const base64Payload = value.slice(markerIndex + marker.length);
  if (!base64Payload) {
    return { valid: false, message: 'Data foto profil kosong.' };
  }
  const buffer = Buffer.from(base64Payload, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_AVATAR_BYTES) {
    return { valid: false, message: 'Ukuran foto profil maksimal 550 KB.' };
  }
  if (!matchesImageMagicBytes(mime, buffer)) {
    return { valid: false, message: 'Isi file bukan gambar yang valid.' };
  }
  return { valid: true, value: `data:${mime};base64,${buffer.toString('base64')}` };
}

async function attachMonthlyStreak(safeUser) {
  if (!safeUser || !safeUser.id) return safeUser;
  try {
    const snap = await fetchStreakSnapshot(safeUser.id, getServerTodayKey());
    return {
      ...safeUser,
      daily_streak: snap.daily_streak,
      streak_month: snap.month_key,
      days_in_month: snap.days_in_month,
      last_study_date: snap.last_study_date,
    };
  } catch (err) {
    if (
      err &&
      (err.code === 'ER_SP_DOES_NOT_EXIST' ||
        err.code === 'ER_NO_SUCH_TABLE' ||
        err.code === 'ER_BAD_FIELD_ERROR')
    ) {
      return safeUser;
    }
    throw err;
  }
}

async function buildSyncResponse(res, userRow, message, statusCode = 200) {
  const token = signAuthToken({
    userId: userRow.id,
    firebaseUid: userRow.firebase_uid,
    tokenVersion: Number(userRow.token_version ?? 0),
  });
  const safeUser = await attachMonthlyStreak(toSafeUser(userRow));
  return res.status(statusCode).json({
    success: true,
    message,
    data: safeUser,
    token,
  });
}

async function registerUser(req, res, next) {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email =
      typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (name.length < 2) {
      return fail(res, 'Nama lengkap minimal 2 karakter.', 400);
    }
    if (name.length > 100) {
      return fail(res, 'Nama lengkap maksimal 100 karakter.', 400);
    }
    if (!EMAIL_REGEX.test(email)) {
      return fail(res, 'Format email tidak valid.', 400);
    }
    if (password.length < 8) {
      return fail(res, 'Kata sandi minimal 8 karakter.', 400);
    }

    const [existing] = await pool.query(
      'SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1',
      [email]
    );
    if (existing.length > 0) {
      return res.status(409).json({
        success: false,
        code: 'EMAIL_EXISTS',
        message: 'Email ini sudah terdaftar. Silakan gunakan email lain.',
      });
    }

    const firebaseUid = `local_${crypto.randomUUID()}`;
    const passwordHash = hashPassword(password);

    const [result] = await pool.query(
      `INSERT INTO users (firebase_uid, name, email, password_hash, total_points, daily_streak, token_version)
       VALUES (?, ?, ?, ?, 0, 0, 0)`,
      [firebaseUid, name, email, passwordHash]
    );

    const [created] = await pool.query(
      `SELECT ${USER_SELECT_COLUMNS} FROM users WHERE id = ? LIMIT 1`,
      [result.insertId]
    );

    const safeUser = await attachMonthlyStreak(toSafeUser(created[0]));
    return ok(
      res,
      safeUser,
      'Akun berhasil dibuat! Selamat datang di TestFlow.',
      201
    );
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        success: false,
        code: 'EMAIL_EXISTS',
        message: 'Email ini sudah terdaftar. Silakan gunakan email lain.',
      });
    }
    next(err);
  }
}

async function loginUser(req, res, next) {
  try {
    const email =
      typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      return fail(res, 'Email dan kata sandi wajib diisi.', 400);
    }

    const [rows] = await pool.query(
      `SELECT ${USER_SELECT_COLUMNS}, password_hash
       FROM users WHERE LOWER(email) = ? LIMIT 1`,
      [email]
    );

    if (rows.length === 0) {
      return res.status(401).json({
        success: false,
        code: 'INVALID_CREDENTIALS',
        message: 'Email tidak ditemukan atau kata sandi salah.',
      });
    }

    const userRow = rows[0];
    if (!userRow.password_hash) {
      return res.status(401).json({
        success: false,
        code: 'NO_PASSWORD',
        message:
          'Akun ini belum memiliki kata sandi. Gunakan Google atau daftar dengan email baru.',
      });
    }

    if (!verifyPassword(password, userRow.password_hash)) {
      return res.status(401).json({
        success: false,
        code: 'INVALID_CREDENTIALS',
        message: 'Email tidak ditemukan atau kata sandi salah.',
      });
    }

    const safeUser = await attachMonthlyStreak(toSafeUser(userRow));
    const token = signAuthToken({
      userId: userRow.id,
      firebaseUid: userRow.firebase_uid,
      tokenVersion: Number(userRow.token_version ?? 0),
    });

    return res.status(200).json({
      success: true,
      message: 'Berhasil masuk.',
      data: safeUser,
      token,
    });
  } catch (err) {
    next(err);
  }
}

async function syncUser(req, res, next) {
  try {
    const { firebaseUid, email, emailVerified, authType } = req.auth;

    if (authType === 'local_token') {
      if (!req.auth.user) {
        return fail(res, 'Profil pengguna tidak ditemukan.', 404);
      }
      const [rows] = await pool.query(
        `SELECT ${USER_SELECT_COLUMNS} FROM users WHERE id = ? LIMIT 1`,
        [req.auth.user.id]
      );
      if (rows.length === 0) {
        return fail(res, 'Profil pengguna tidak ditemukan.', 404);
      }
      return await buildSyncResponse(res, rows[0], 'Akun tersinkronisasi.', 200);
    }

    const requestedName =
      typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const finalName = (requestedName || req.auth.name || 'Peserta').slice(0, 100);
    const bodyEmail =
      typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';

    const finalEmail = authType === 'dev' ? (bodyEmail || email) : email;

    if (!finalEmail || !EMAIL_REGEX.test(finalEmail)) {
      return fail(res, 'Email akun Google tidak tersedia atau tidak valid.', 400);
    }

    const [byUid] = await pool.query(
      `SELECT ${USER_SELECT_COLUMNS} FROM users WHERE firebase_uid = ? LIMIT 1`,
      [firebaseUid]
    );

    if (byUid.length > 0) {
      return await buildSyncResponse(res, byUid[0], 'Akun Google berhasil tersinkronisasi.', 200);
    }

    const [byEmail] = await pool.query(
      `SELECT ${USER_SELECT_COLUMNS} FROM users WHERE LOWER(email) = ? LIMIT 1`,
      [finalEmail]
    );

    if (byEmail.length > 0) {
      if (!emailVerified) {
        return fail(
          res,
          'Email ini sudah terdaftar. Masuk menggunakan kata sandi atau verifikasi email terlebih dahulu.',
          409
        );
      }

      await pool.query('UPDATE users SET firebase_uid = ? WHERE id = ?', [
        firebaseUid,
        byEmail[0].id,
      ]);
      const [linked] = await pool.query(
        `SELECT ${USER_SELECT_COLUMNS} FROM users WHERE id = ? LIMIT 1`,
        [byEmail[0].id]
      );
      return await buildSyncResponse(res, linked[0], 'Akun Google berhasil ditautkan.', 200);
    }

    const [result] = await pool.query(
      `INSERT INTO users (firebase_uid, name, email, total_points, daily_streak, token_version)
       VALUES (?, ?, ?, 0, 0, 0)`,
      [firebaseUid, finalName, finalEmail]
    );

    const [created] = await pool.query(
      `SELECT ${USER_SELECT_COLUMNS} FROM users WHERE id = ? LIMIT 1`,
      [result.insertId]
    );

    return await buildSyncResponse(res, created[0], 'Akun Google berhasil dibuat.', 201);
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      try {
        const [retryRows] = await pool.query(
          `SELECT ${USER_SELECT_COLUMNS} FROM users WHERE firebase_uid = ? LIMIT 1`,
          [req.auth?.firebaseUid]
        );
        if (retryRows.length > 0) {
          return await buildSyncResponse(
            res,
            retryRows[0],
            'Akun Google berhasil tersinkronisasi.',
            200
          );
        }
      } catch (retryErr) {
        return next(retryErr);
      }
      return fail(res, 'Email atau akun Google sudah terdaftar.', 409);
    }
    if (err && err.code === 'ER_BAD_FIELD_ERROR') {
      return fail(
        res,
        'Kolom database users belum lengkap (avatar_url / token_version). Jalankan migrasi ALTER TABLE terlebih dahulu.',
        500
      );
    }
    next(err);
  }
}

async function getMe(req, res, next) {
  try {
    if (!req.auth.user) {
      return fail(res, 'Profil belum tersinkron.', 404);
    }
    const safeUser = await attachMonthlyStreak(req.auth.user);
    return ok(res, safeUser, 'Profil pengguna.');
  } catch (err) {
    next(err);
  }
}

async function updateProfile(req, res, next) {
  try {
    const currentUser = req.auth.user;
    if (!currentUser) {
      return fail(res, 'Profil pengguna tidak ditemukan.', 404);
    }

    const updates = [];
    const params = [];

    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'name')) {
      const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
      if (name.length < 2) {
        return fail(res, 'Nama lengkap minimal 2 karakter.', 400);
      }
      if (name.length > 100) {
        return fail(res, 'Nama lengkap maksimal 100 karakter.', 400);
      }
      updates.push('name = ?');
      params.push(name);
    }

    if (req.body?.removeAvatar === true) {
      updates.push('avatar_url = NULL');
    } else if (
      Object.prototype.hasOwnProperty.call(req.body || {}, 'avatar_url') &&
      req.body.avatar_url !== null &&
      req.body.avatar_url !== undefined
    ) {
      const check = validateAvatarDataUri(req.body.avatar_url);
      if (!check.valid) {
        return fail(res, check.message, 400);
      }
      updates.push('avatar_url = ?');
      params.push(check.value);
    }

    if (updates.length === 0) {
      return fail(res, 'Tidak ada perubahan yang dikirim.', 400);
    }

    params.push(currentUser.id);
    await pool.query(
      `UPDATE users SET ${updates.join(', ')} WHERE id = ?`,
      params
    );

    const [updated] = await pool.query(
      `SELECT ${USER_SELECT_COLUMNS} FROM users WHERE id = ? LIMIT 1`,
      [currentUser.id]
    );

    const safeUser = await attachMonthlyStreak(toSafeUser(updated[0]));
    return ok(res, safeUser, 'Profil berhasil diperbarui.');
  } catch (err) {
    if (err && err.code === 'ER_BAD_FIELD_ERROR') {
      return fail(
        res,
        'Kolom database users belum lengkap (avatar_url / token_version). Jalankan migrasi ALTER TABLE terlebih dahulu.',
        500
      );
    }
    next(err);
  }
}

async function changePassword(req, res, next) {
  try {
    const currentUser = req.auth.user;
    if (!currentUser) {
      return fail(res, 'Profil pengguna tidak ditemukan.', 404);
    }

    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword =
      typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!currentPassword || !newPassword) {
      return fail(res, 'Kata sandi saat ini dan kata sandi baru wajib diisi.', 400);
    }
    if (newPassword.length < 8) {
      return fail(res, 'Kata sandi baru minimal 8 karakter.', 400);
    }
    if (newPassword === currentPassword) {
      return fail(res, 'Kata sandi baru harus berbeda dari kata sandi saat ini.', 400);
    }

    const [rows] = await pool.query(
      'SELECT id, firebase_uid, password_hash FROM users WHERE id = ? LIMIT 1',
      [currentUser.id]
    );
    if (rows.length === 0) {
      return fail(res, 'Akun tidak ditemukan.', 404);
    }

    if (!rows[0].password_hash) {
      return res.status(400).json({
        success: false,
        code: 'NO_PASSWORD',
        message: 'Akun Google belum memiliki kata sandi lokal.',
      });
    }

    if (!verifyPassword(currentPassword, rows[0].password_hash)) {
      return res.status(401).json({
        success: false,
        code: 'WRONG_CURRENT_PASSWORD',
        message: 'Kata sandi saat ini tidak sesuai.',
      });
    }

    const newHash = hashPassword(newPassword);
    await pool.query(
      'UPDATE users SET password_hash = ?, token_version = COALESCE(token_version, 0) + 1 WHERE id = ?',
      [newHash, currentUser.id]
    );

    const [updated] = await pool.query(
      `SELECT ${USER_SELECT_COLUMNS} FROM users WHERE id = ? LIMIT 1`,
      [currentUser.id]
    );

    const safeUser = await attachMonthlyStreak(toSafeUser(updated[0]));
    const token = signAuthToken({
      userId: updated[0].id,
      firebaseUid: updated[0].firebase_uid,
      tokenVersion: Number(updated[0].token_version ?? 0),
    });

    return res.status(200).json({
      success: true,
      message: 'Kata sandi berhasil diperbarui.',
      data: safeUser,
      token,
    });
  } catch (err) {
    if (err && err.code === 'ER_BAD_FIELD_ERROR') {
      return fail(
        res,
        'Kolom database users belum lengkap (password_hash / token_version). Jalankan migrasi ALTER TABLE terlebih dahulu.',
        500
      );
    }
    next(err);
  }
}

async function logoutUser(req, res, next) {
  try {
    const currentUser = req.auth.user;
    if (currentUser) {
      await pool.query(
        'UPDATE users SET token_version = COALESCE(token_version, 0) + 1 WHERE id = ?',
        [currentUser.id]
      );
    }
    return ok(res, null, 'Berhasil keluar dari akun.');
  } catch (err) {
    next(err);
  }
}

module.exports = {
  registerUser,
  loginUser,
  syncUser,
  getMe,
  updateProfile,
  changePassword,
  logoutUser,
};