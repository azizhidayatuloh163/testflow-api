const { pool } = require('../config/db');
const { ok, fail } = require('../utils/response');
const { getServerTodayKey, toMySqlDateTime } = require('../utils/date');
const {
  fetchStreakSnapshot,
  recordStudyDaySnapshot,
} = require('./streak.controller');

function extractRows(resultSets) {
  if (!Array.isArray(resultSets) || resultSets.length === 0) return [];
  if (Array.isArray(resultSets[0])) return resultSets[0];
  return resultSets;
}

function normalizeCoachRow(row, fallbackUserId) {
  return {
    user_id: Number(row?.user_id ?? fallbackUserId),
    sessions_analyzed: Number(row?.sessions_analyzed ?? 0),
    overall_avg_score: Number(row?.overall_avg_score ?? 0),
    priority_topic_id:
      row?.priority_topic_id !== null && row?.priority_topic_id !== undefined
        ? Number(row.priority_topic_id)
        : null,
    priority_topic_title: String(row?.priority_topic_title ?? 'Structure'),
    priority_track: String(row?.priority_track ?? 'TOEFL'),
    priority_difficulty: String(row?.priority_difficulty ?? 'Menengah'),
    priority_avg_score: Number(row?.priority_avg_score ?? 0),
    topic_attempts: Number(row?.topic_attempts ?? 0),
    total_correct: Number(row?.total_correct ?? 0),
    total_wrong: Number(row?.total_wrong ?? 0),
    reason_text: String(row?.reason_text ?? ''),
    action_text: String(row?.action_text ?? ''),
  };
}

function normalizeSessionRow(row) {
  return {
    session_id: Number(row.session_id),
    topic_id: Number(row.topic_id),
    topic_title: String(row.topic_title ?? ''),
    track: String(row.track ?? 'TOEFL'),
    difficulty: String(row.difficulty ?? 'Menengah'),
    score: Number(row.score ?? 0),
    correct_count: Number(row.correct_count ?? 0),
    wrong_count: Number(row.wrong_count ?? 0),
    duration_seconds: Number(row.duration_seconds ?? 0),
    is_remedial_ai: Number(row.is_remedial_ai ?? 0) === 1,
    completed_at: String(row.completed_at ?? ''),
  };
}

async function buildCoachPayload(userId, rawLimit = 5) {
  const parsed = Number(rawLimit);
  const limit = Number.isFinite(parsed)
    ? Math.max(3, Math.min(Math.trunc(parsed), 5))
    : 5;

  const [coachSets] = await pool.query('CALL sp_get_ai_study_coach(?, ?)', [
    userId,
    limit,
  ]);
  const [sessionSets] = await pool.query(
    'CALL sp_get_ai_coach_recent_sessions(?, ?)',
    [userId, limit]
  );

  const coachRows = extractRows(coachSets);
  const sessionRows = extractRows(sessionSets);

  const recommendation = normalizeCoachRow(coachRows[0] || {}, userId);
  const recentSessions = sessionRows.map(normalizeSessionRow);

  return {
    ...recommendation,
    recent_sessions: recentSessions,
  };
}

function handleCoachDbError(err, res, next) {
  if (
    err &&
    (err.code === 'ER_SP_DOES_NOT_EXIST' ||
      err.code === 'ER_NO_SUCH_TABLE' ||
      err.code === 'ER_BAD_FIELD_ERROR')
  ) {
    return fail(
      res,
      'Skema/stored procedure AI Study Coach belum terpasang. Jalankan migrasi testflow_db.sql terlebih dahulu.',
      500
    );
  }
  return next(err);
}

async function resolveTopicId(body) {
  const rawTopicId = body?.topic_id ?? body?.topicId;
  if (rawTopicId !== undefined && rawTopicId !== null && rawTopicId !== '') {
    const parsedId = Number(rawTopicId);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      return { error: 'topic_id harus berupa bilangan bulat positif.', status: 400 };
    }
    const [rows] = await pool.query(
      'SELECT id FROM topics WHERE id = ? LIMIT 1',
      [parsedId]
    );
    if (rows.length === 0) {
      return { error: 'Topik tidak ditemukan.', status: 404 };
    }
    return { topicId: rows[0].id };
  }

  const rawTitle = String(body?.topic_title ?? body?.topicTitle ?? '').trim();
  if (!rawTitle) {
    return { error: 'topic_id atau topic_title wajib diisi.', status: 400 };
  }

  const [exact] = await pool.query(
    'SELECT id FROM topics WHERE LOWER(TRIM(title)) = LOWER(TRIM(?)) LIMIT 1',
    [rawTitle]
  );
  if (exact.length > 0) {
    return { topicId: exact[0].id };
  }

  const [partial] = await pool.query(
    `SELECT id FROM topics
     WHERE LOWER(TRIM(?)) LIKE CONCAT('%', LOWER(TRIM(title)), '%')
        OR LOWER(TRIM(title)) LIKE CONCAT('%', LOWER(TRIM(?)), '%')
     ORDER BY LENGTH(title) DESC
     LIMIT 1`,
    [rawTitle, rawTitle]
  );
  if (partial.length > 0) {
    return { topicId: partial[0].id };
  }

  return { error: `Topik "${rawTitle}" tidak ditemukan di database.`, status: 404 };
}

async function getAiStudyCoach(req, res, next) {
  try {
    const userId = req.auth?.user?.id;
    if (!userId) {
      return fail(res, 'Profil pengguna tidak ditemukan.', 404);
    }

    if (req.query?.limit !== undefined && req.query.limit !== '') {
      const parsed = Number(req.query.limit);
      if (!Number.isInteger(parsed) || parsed < 1) {
        return fail(res, 'Parameter limit harus berupa angka bulat positif.', 400);
      }
    }

    const payload = await buildCoachPayload(userId, req.query?.limit ?? 5);
    return ok(res, payload, 'Rekomendasi AI Study Coach berhasil dimuat.');
  } catch (err) {
    return handleCoachDbError(err, res, next);
  }
}

async function recordTryoutSession(req, res, next) {
  try {
    const userId = req.auth?.user?.id;
    if (!userId) {
      return fail(res, 'Profil pengguna tidak ditemukan.', 404);
    }

    const topicCheck = await resolveTopicId(req.body || {});
    if (topicCheck.error) {
      return fail(res, topicCheck.error, topicCheck.status);
    }

    const rawCorrect = req.body?.correct_count ?? req.body?.correctCount ?? 0;
    const rawWrong = req.body?.wrong_count ?? req.body?.wrongCount ?? 0;
    const rawDuration =
      req.body?.duration_seconds ?? req.body?.durationSeconds ?? 0;

    const correctCount = Number(rawCorrect);
    const wrongCount = Number(rawWrong);
    const durationSeconds = Number(rawDuration);

    if (
      !Number.isInteger(correctCount) ||
      correctCount < 0 ||
      !Number.isInteger(wrongCount) ||
      wrongCount < 0
    ) {
      return fail(
        res,
        'correct_count dan wrong_count harus berupa bilangan bulat non-negatif.',
        400
      );
    }

    if (!Number.isInteger(durationSeconds) || durationSeconds < 0) {
      return fail(
        res,
        'duration_seconds harus berupa bilangan bulat non-negatif.',
        400
      );
    }

    const rawScore =
      req.body?.score ?? req.body?.score_percent ?? req.body?.scorePercent;
    let score;
    if (rawScore === undefined || rawScore === null || rawScore === '') {
      const total = correctCount + wrongCount;
      score = total > 0 ? Math.round((correctCount / total) * 1000) / 10 : 0;
    } else {
      const parsedScore = Number(rawScore);
      if (!Number.isFinite(parsedScore)) {
        return fail(res, 'Nilai score tidak valid.', 400);
      }
      score = Math.max(0, Math.min(100, Math.round(parsedScore * 10) / 10));
    }

    const rawRemedial = req.body?.is_remedial_ai ?? req.body?.isRemedialAi;
    const isRemedialAi =
      rawRemedial === true ||
      rawRemedial === 1 ||
      rawRemedial === '1' ||
      rawRemedial === 'true'
        ? 1
        : 0;

    const completedAt = toMySqlDateTime(
      req.body?.completed_at ?? req.body?.completedAt
    );

    const [insertResult] = await pool.query(
      `INSERT INTO tryout_sessions
         (user_id, topic_id, score, correct_count, wrong_count, duration_seconds, is_remedial_ai, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        topicCheck.topicId,
        score,
        correctCount,
        wrongCount,
        durationSeconds,
        isRemedialAi,
        completedAt,
      ]
    );

    const today = getServerTodayKey();
    const sessionDateKey = completedAt.slice(0, 10);
    const streak =
      sessionDateKey.slice(0, 7) === today.slice(0, 7) && sessionDateKey <= today
        ? await recordStudyDaySnapshot(userId, sessionDateKey)
        : await fetchStreakSnapshot(userId, today);

    const aiCoach = await buildCoachPayload(userId, 5);

    return ok(
      res,
      {
        session_id: Number(insertResult.insertId),
        topic_id: Number(topicCheck.topicId),
        streak,
        ai_coach: aiCoach,
      },
      'Sesi tryout berhasil disimpan dan dianalisis AI Study Coach.',
      201
    );
  } catch (err) {
    return handleCoachDbError(err, res, next);
  }
}

module.exports = {
  getAiStudyCoach,
  recordTryoutSession,
  buildCoachPayload,
};