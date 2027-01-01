const { pool } = require('../config/db');
const { ok, fail } = require('../utils/response');

async function getSummary(req, res, next) {
  try {
    const user = req.auth.user;
    if (!user) return fail(res, 'Akun belum disinkronkan.', 404);

    const [sessions] = await pool.query(
      `SELECT ts.id, ts.topic_id, t.title AS topic_title, ts.score,
              ts.correct_count, ts.wrong_count, ts.duration_seconds,
              ts.is_remedial_ai, ts.completed_at
       FROM tryout_sessions ts
       JOIN topics t ON t.id = ts.topic_id
       WHERE ts.user_id = ?
       ORDER BY ts.completed_at DESC
       LIMIT 30`,
      [user.id]
    );

    return ok(
      res,
      {
        user: {
          id: user.id,
          name: user.name,
          total_points: user.total_points,
          daily_streak: user.daily_streak,
        },
        total_sessions: sessions.length,
        history: sessions,
      },
      'Ringkasan progres pengguna.'
    );
  } catch (err) {
    next(err);
  }
}

async function syncOfflineSessions(req, res, next) {
  const user = req.auth.user;
  if (!user) return fail(res, 'Akun belum disinkronkan.', 404);

  const items = Array.isArray(req.body?.sessions) ? req.body.sessions : [];
  if (items.length === 0) {
    return ok(res, { synced_count: 0 }, 'Tidak ada antrean untuk disinkronkan.');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    let syncedCount = 0;

    for (const item of items) {
      const topicId = Number(item.topic_id);
      if (!Number.isInteger(topicId) || topicId <= 0) continue;
      const correct = Math.max(0, Number(item.correct_count) || 0);
      const wrong = Math.max(0, Number(item.wrong_count) || 0);
      const total = correct + wrong;
      const score = total > 0 ? Number(((correct / total) * 100).toFixed(2)) : 0;
      const durationSec = Math.max(0, Number(item.duration_seconds) || 0);

      await conn.query(
        `INSERT INTO tryout_sessions
         (user_id, topic_id, score, correct_count, wrong_count, duration_seconds, is_remedial_ai)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [user.id, topicId, score, correct, wrong, durationSec, item.is_remedial_ai ? 1 : 0]
      );
      syncedCount++;
    }

    await conn.commit();
    return ok(res, { synced_count: syncedCount }, 'Sinkronisasi offline berhasil.');
  } catch (err) {
    await conn.rollback();
    next(err);
  } finally {
    conn.release();
  }
}

module.exports = { getSummary, syncOfflineSessions };