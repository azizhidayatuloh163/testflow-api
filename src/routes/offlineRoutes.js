const express = require('express');
const router = express.Router();

const { pool } = require('../config/db');
const { requireAuth } = require('../middlewares/auth.middleware');

const MAX_SYNC_BATCH = 50;
const MAX_ANSWERS_PER_SESSION = 200;
const MAX_CLIENT_SESSION_ID_LENGTH = 100;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

const ALLOWED_OPTIONS = new Set(['A', 'B', 'C', 'D']);
const ALLOWED_DIFFICULTIES = new Set(['Dasar', 'Mudah', 'Menengah', 'Sulit']);

function resolveTrack(categoryName) {
  return String(categoryName || '').toLowerCase().includes('toefl')
    ? 'TOEFL'
    : 'Psikotes Kerja';
}

function parsePositiveInt(raw) {
  if (raw === undefined || raw === null) return null;
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) return null;
  const num = Number(text);
  if (!Number.isSafeInteger(num) || num <= 0) return null;
  return num;
}

function normalizeSelectedOption(raw) {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toUpperCase();
  return ALLOWED_OPTIONS.has(normalized) ? normalized : null;
}

function normalizeCompletedAt(raw) {
  const nowMs = Date.now();
  if (!raw) return new Date(nowMs);
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime()) || parsed.getTime() > nowMs + MAX_FUTURE_SKEW_MS) {
    return new Date(nowMs);
  }
  return parsed;
}

function logOfflineDownloadAttempt(req, res, next) {
  const hasAuthHeader = Boolean(req.headers.authorization);
  res.on('finish', () => {
    if (res.statusCode >= 400) {
      console.warn(
        `[offlineRoutes] ${req.method} ${req.originalUrl} -> HTTP ${res.statusCode} (hasAuthHeader=${hasAuthHeader}, topicId=${req.params.topicId})`
      );
    }
  });
  next();
}

router.get('/catalog', async (req, res) => {
  try {
    const [categoriesRaw] = await pool.query(
      'SELECT id, name, description, icon_name FROM exam_categories ORDER BY id ASC'
    );
    const [topicsRaw] = await pool.query(`
      SELECT
        t.id,
        t.category_id,
        t.title,
        t.difficulty,
        t.duration_minutes,
        t.total_questions,
        t.score_per_question,
        ec.name AS category_name,
        ec.icon_name AS icon_name,
        COUNT(q.id) AS remote_question_count
      FROM topics t
      INNER JOIN exam_categories ec ON ec.id = t.category_id
      LEFT JOIN questions q ON q.topic_id = t.id
      GROUP BY
        t.id, t.category_id, t.title, t.difficulty, t.duration_minutes,
        t.total_questions, t.score_per_question, ec.name, ec.icon_name
      ORDER BY t.id ASC
    `);

    const categories = categoriesRaw.map((c) => ({
      id: Number(c.id),
      name: c.name,
      track: resolveTrack(c.name),
      description: c.description ?? '',
      icon_name: c.icon_name ?? '',
    }));

    const topics = topicsRaw.map((t) => ({
      id: Number(t.id),
      category_id: Number(t.category_id),
      title: t.title,
      track: resolveTrack(t.category_name),
      difficulty: t.difficulty || 'Menengah',
      duration_minutes: Number(t.duration_minutes) || 0,
      total_questions: Number(t.total_questions) || 0,
      score_per_question: Number(t.score_per_question) || 0,
      category_name: t.category_name,
      icon_name: t.icon_name ?? '',
      remote_question_count: Number(t.remote_question_count) || 0,
    }));

    res.json({ categories, topics });
  } catch (err) {
    console.error('GET /offline/catalog error:', err);
    res.status(500).json({ message: 'Gagal memuat katalog.' });
  }
});

router.get(
  '/topics/:topicId/questions',
  logOfflineDownloadAttempt,
  requireAuth,
  async (req, res) => {
    if (!req.auth?.user) {
      console.warn(
        '[offlineRoutes] Download ditolak: req.auth.user kosong (akun belum disinkronkan).'
      );
      return res.status(404).json({ message: 'Akun belum disinkronkan.' });
    }

    const topicId = parsePositiveInt(req.params.topicId);
    if (!topicId) {
      console.warn(
        '[offlineRoutes] Download ditolak: topicId tidak valid:',
        req.params.topicId
      );
      return res.status(400).json({ message: 'topicId tidak valid.' });
    }

    try {
      const [topicRows] = await pool.query(
        `
        SELECT
          t.id,
          t.category_id,
          t.title,
          t.difficulty,
          t.duration_minutes,
          t.total_questions,
          t.score_per_question,
          ec.name AS category_name,
          ec.description AS category_description,
          ec.icon_name AS icon_name
        FROM topics t
        INNER JOIN exam_categories ec ON ec.id = t.category_id
        WHERE t.id = ?
        LIMIT 1
        `,
        [topicId]
      );

      if (topicRows.length === 0) {
        return res.status(404).json({ message: 'Topik tidak ditemukan.' });
      }

      const row = topicRows[0];
      const [questionRows] = await pool.query(
        `
        SELECT
          id,
          topic_id,
          difficulty,
          question_text,
          option_a,
          option_b,
          option_c,
          option_d,
          correct_answer,
          base_explanation,
          ai_cached_explanation
        FROM questions
        WHERE topic_id = ?
        ORDER BY id ASC
        `,
        [topicId]
      );

      if (questionRows.length === 0) {
        return res.status(404).json({
          message: `Belum ada soal untuk topik "${row.title}" di database.`,
        });
      }

      const track = resolveTrack(row.category_name);
      const normalizedQuestions = questionRows.map((q) => ({
        id: Number(q.id),
        topic_id: Number(q.topic_id),
        difficulty: q.difficulty || row.difficulty || 'Menengah',
        question_text: q.question_text ?? '',
        option_a: q.option_a ?? '',
        option_b: q.option_b ?? '',
        option_c: q.option_c ?? '',
        option_d: q.option_d ?? '',
        correct_answer: String(q.correct_answer ?? '').trim().toUpperCase(),
        base_explanation: q.base_explanation ?? '',
        ai_cached_explanation: q.ai_cached_explanation ?? null,
      }));

      const basePayload = {
        category: {
          id: Number(row.category_id),
          name: row.category_name,
          track,
          description: row.category_description ?? '',
          icon_name: row.icon_name ?? '',
        },
        topic: {
          id: Number(row.id),
          category_id: Number(row.category_id),
          title: row.title,
          track,
          difficulty: row.difficulty || 'Menengah',
          duration_minutes: Number(row.duration_minutes) || 0,
          total_questions: normalizedQuestions.length,
          remote_question_count: normalizedQuestions.length,
          score_per_question: Number(row.score_per_question) || 0,
          category_name: row.category_name,
          icon_name: row.icon_name ?? '',
        },
        questions: normalizedQuestions,
      };

      const sizeBytes = Buffer.byteLength(JSON.stringify(basePayload), 'utf8');
      console.log(
        `[offlineRoutes] Unduh OK: topicId=${topicId} ("${row.title}"), soal=${normalizedQuestions.length}, size=${sizeBytes}B, userId=${req.auth.user.id}`
      );

      res.json({ ...basePayload, size_bytes: sizeBytes });
    } catch (err) {
      console.error('GET /offline/topics/:topicId/questions error:', err);
      res.status(500).json({ message: 'Gagal mengambil soal dari database.' });
    }
  }
);

router.post('/sync', requireAuth, async (req, res) => {
  const user = req.auth?.user;
  if (!user) {
    return res.status(404).json({ message: 'Akun belum disinkronkan.' });
  }

  const sessions = Array.isArray(req.body?.sessions) ? req.body.sessions : [];
  if (sessions.length === 0) {
    return res.json({
      synced_client_session_ids: [],
      failed_client_session_ids: [],
    });
  }

  if (sessions.length > MAX_SYNC_BATCH) {
    return res.status(400).json({
      message: `Maksimal ${MAX_SYNC_BATCH} sesi per sinkronisasi.`,
    });
  }

  let conn;
  const syncedIds = [];
  const failedIds = [];

  try {
    conn = await pool.getConnection();

    for (const s of sessions) {
      if (!s || typeof s !== 'object') continue;

      const rawClientId =
        typeof s.client_session_id === 'string' ? s.client_session_id.trim() : '';
      if (!rawClientId) continue;

      if (rawClientId.length > MAX_CLIENT_SESSION_ID_LENGTH) {
        failedIds.push(rawClientId.slice(0, MAX_CLIENT_SESSION_ID_LENGTH));
        continue;
      }

      const topicId = parsePositiveInt(s.topic_id);
      if (!topicId) {
        failedIds.push(rawClientId);
        continue;
      }

      const rawAnswers = Array.isArray(s.answers) ? s.answers : [];
      if (rawAnswers.length > MAX_ANSWERS_PER_SESSION) {
        failedIds.push(rawClientId);
        continue;
      }

      let inTx = false;
      try {
        await conn.beginTransaction();
        inTx = true;

        const [existing] = await conn.query(
          'SELECT id, user_id FROM offline_sync_sessions WHERE client_session_id = ? LIMIT 1',
          [rawClientId]
        );

        if (existing.length > 0) {
          const ownerId = existing[0].user_id;
          if (ownerId !== null && Number(ownerId) === Number(user.id)) {
            await conn.commit();
            inTx = false;
            syncedIds.push(rawClientId);
          } else {
            await conn.rollback();
            inTx = false;
            console.warn(
              'Sync rejected due to client_session_id ownership mismatch:',
              rawClientId
            );
            failedIds.push(rawClientId);
          }
          continue;
        }

        const [topicRows] = await conn.query(
          `
          SELECT t.id, t.title, t.difficulty, ec.name AS category_name
          FROM topics t
          INNER JOIN exam_categories ec ON ec.id = t.category_id
          WHERE t.id = ?
          LIMIT 1
          `,
          [topicId]
        );

        if (topicRows.length === 0) {
          await conn.rollback();
          inTx = false;
          failedIds.push(rawClientId);
          continue;
        }

        const topicRow = topicRows[0];

        const dedupedAnswers = new Map();
        for (const ans of rawAnswers) {
          if (!ans || typeof ans !== 'object') continue;
          const qId = parsePositiveInt(ans.question_id);
          if (!qId) continue;
          dedupedAnswers.set(qId, normalizeSelectedOption(ans.selected_option));
        }

        const verifiedAnswers = [];
        let correctCount = 0;
        let wrongCount = 0;

        if (dedupedAnswers.size > 0) {
          const questionIds = Array.from(dedupedAnswers.keys());
          const placeholders = questionIds.map(() => '?').join(', ');
          const [questionRows] = await conn.query(
            `SELECT id, correct_answer FROM questions WHERE topic_id = ? AND id IN (${placeholders})`,
            [topicId, ...questionIds]
          );

          const answerKeyMap = new Map(
            questionRows.map((q) => [
              Number(q.id),
              String(q.correct_answer ?? '').trim().toUpperCase(),
            ])
          );

          for (const [qId, selectedOption] of dedupedAnswers.entries()) {
            if (!answerKeyMap.has(qId)) continue;
            const expected = answerKeyMap.get(qId);
            const isCorrect =
              selectedOption !== null && selectedOption === expected;

            if (selectedOption !== null) {
              if (isCorrect) correctCount++;
              else wrongCount++;
            }

            verifiedAnswers.push({
              question_id: qId,
              selected_option: selectedOption,
              is_correct: isCorrect ? 1 : 0,
            });
          }
        }

        const requestedTotal = parsePositiveInt(s.total_questions) ?? 0;
        let totalQuestions = verifiedAnswers.length;
        if (requestedTotal > verifiedAnswers.length) {
          const [[countRow]] = await conn.query(
            'SELECT COUNT(*) AS cnt FROM questions WHERE topic_id = ?',
            [topicId]
          );
          const actualTopicTotal = Number(countRow?.cnt || 0);
          totalQuestions = Math.max(
            verifiedAnswers.length,
            Math.min(requestedTotal, actualTopicTotal || MAX_ANSWERS_PER_SESSION)
          );
        }

        const score =
          totalQuestions > 0
            ? Number(((correctCount / totalQuestions) * 100).toFixed(2))
            : 0;

        const rawDifficulty =
          typeof s.difficulty === 'string' ? s.difficulty.trim() : '';
        const difficulty = ALLOWED_DIFFICULTIES.has(rawDifficulty)
          ? rawDifficulty
          : topicRow.difficulty || 'Menengah';

        const track = resolveTrack(topicRow.category_name);
        const topicTitle = String(topicRow.title || '').slice(0, 150);
        const completedAt = normalizeCompletedAt(s.completed_at);

        const [insertRes] = await conn.query(
          `
          INSERT INTO offline_sync_sessions
            (client_session_id, user_id, topic_id, topic_title, track, difficulty,
             score, correct_count, wrong_count, total_questions, is_untimed, completed_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            rawClientId,
            user.id,
            topicId,
            topicTitle,
            track,
            difficulty,
            score,
            correctCount,
            wrongCount,
            totalQuestions,
            s.is_untimed ? 1 : 0,
            completedAt,
          ]
        );

        for (const ans of verifiedAnswers) {
          await conn.query(
            `
            INSERT INTO offline_sync_answers
              (session_id, question_id, selected_option, is_correct)
            VALUES (?, ?, ?, ?)
            `,
            [insertRes.insertId, ans.question_id, ans.selected_option, ans.is_correct]
          );
        }

        await conn.commit();
        inTx = false;
        syncedIds.push(rawClientId);
      } catch (innerErr) {
        if (inTx) {
          try {
            await conn.rollback();
          } catch (rollbackErr) {
            console.error('Rollback failed:', rawClientId, rollbackErr);
          }
        }

        if (innerErr?.code === 'ER_DUP_ENTRY') {
          try {
            const [dupRows] = await conn.query(
              'SELECT user_id FROM offline_sync_sessions WHERE client_session_id = ? LIMIT 1',
              [rawClientId]
            );
            if (
              dupRows.length > 0 &&
              dupRows[0].user_id !== null &&
              Number(dupRows[0].user_id) === Number(user.id)
            ) {
              syncedIds.push(rawClientId);
              continue;
            }
          } catch (lookupErr) {
            console.error('Duplicate lookup failed:', rawClientId, lookupErr);
          }
        }

        failedIds.push(rawClientId);
        console.error('Sync single session failed:', rawClientId, innerErr);
      }
    }

    res.json({
      synced_client_session_ids: syncedIds,
      failed_client_session_ids: failedIds,
    });
  } catch (err) {
    console.error('POST /offline/sync error:', err);
    if (!res.headersSent) {
      res.status(500).json({ message: 'Gagal menyinkronkan sesi offline.' });
    }
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;