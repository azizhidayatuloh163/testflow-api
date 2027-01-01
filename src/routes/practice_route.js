const express = require('express');
const router = express.Router();
const db = require('../config/db');
const pool = db.pool ?? db;
const { requireAuth } = require('../middlewares/auth.middleware');

const UI_TO_DB_DIFFICULTY = {
  mudah: 'Dasar',
  dasar: 'Dasar',
  menengah: 'Menengah',
  sulit: 'Sulit',
};

const DB_TO_UI_DIFFICULTY = {
  Dasar: 'Mudah',
  Menengah: 'Menengah',
  Sulit: 'Sulit',
};

async function resolveUserId(req) {
  const candidateObj =
    (req.user && typeof req.user === 'object' ? req.user : null) ??
    (req.auth && typeof req.auth === 'object' ? req.auth : null) ??
    (req.currentUser && typeof req.currentUser === 'object'
      ? req.currentUser
      : null);

  const rawCandidates = [
    candidateObj?.id,
    candidateObj?.userId,
    candidateObj?.user_id,
    candidateObj?.dbId,
    candidateObj?.db_id,
    req.userId,
    typeof req.user === 'number' || typeof req.user === 'string'
      ? req.user
      : null,
    candidateObj?.sub,
  ];

  for (const val of rawCandidates) {
    if (val === null || val === undefined || val === '') continue;
    const num = Number(val);
    if (Number.isInteger(num) && num > 0) return num;
  }

  const rawUid =
    candidateObj?.firebase_uid ??
    candidateObj?.firebaseUid ??
    candidateObj?.uid ??
    req.firebaseUid ??
    req.uid ??
    (typeof candidateObj?.sub === 'string' ? candidateObj.sub : '');
  const firebaseUid = String(rawUid || '').trim();

  if (firebaseUid) {
    const [rows] = await pool.query(
      'SELECT id FROM users WHERE firebase_uid = ? LIMIT 1',
      [firebaseUid]
    );
    if (rows.length > 0) return Number(rows[0].id);
  }

  const email = String(candidateObj?.email ?? '').trim().toLowerCase();
  if (email) {
    const [rows] = await pool.query(
      'SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1',
      [email]
    );
    if (rows.length > 0) return Number(rows[0].id);
  }

  console.warn('[Practice] resolveUserId gagal:', {
    hasUser: Boolean(req.user),
    hasAuth: Boolean(req.auth),
    hasCurrentUser: Boolean(req.currentUser),
    userKeys:
      req.user && typeof req.user === 'object' ? Object.keys(req.user) : [],
    authKeys:
      req.auth && typeof req.auth === 'object' ? Object.keys(req.auth) : [],
    hasReqUserId: req.userId !== undefined,
    hasAuthHeader: Boolean(req.headers?.authorization),
  });

  return null;
}

function normalizeDifficulty(raw) {
  const key = String(raw || '').trim().toLowerCase();
  const dbDifficulty = UI_TO_DB_DIFFICULTY[key];
  if (!dbDifficulty) return null;
  return {
    dbDifficulty,
    uiDifficulty: DB_TO_UI_DIFFICULTY[dbDifficulty],
  };
}

function isToeflTrack(track) {
  return String(track || '').trim().toLowerCase().includes('toefl');
}

function matchTopicsForCategory(topics, categoryInput) {
  const q = String(categoryInput || '').trim().toLowerCase();
  if (!q) return [];

  const exactTopic = topics.filter((t) => t.topic_title.toLowerCase() === q);
  if (exactTopic.length > 0) return exactTopic;

  const aliasRules = [
    {
      match: (s) =>
        s.includes('structure') ||
        s.includes('grammar') ||
        s.includes('written'),
      filter: (t) =>
        t.topic_title.toLowerCase().includes('structure') ||
        t.topic_title.toLowerCase().includes('grammar'),
    },
    {
      match: (s) => s.includes('reading'),
      filter: (t) => t.topic_title.toLowerCase().includes('reading'),
    },
    {
      match: (s) => s.includes('deret'),
      filter: (t) => t.topic_title.toLowerCase().includes('deret'),
    },
    {
      match: (s) => s.includes('aritmetika') || s.includes('numerik'),
      filter: (t) =>
        t.topic_title.toLowerCase().includes('aritmetika') ||
        t.topic_title.toLowerCase().includes('deret'),
    },
    {
      match: (s) => s.includes('silogisme') || s.includes('logika'),
      filter: (t) =>
        t.topic_title.toLowerCase().includes('silogisme') ||
        t.topic_title.toLowerCase().includes('logika'),
    },
    {
      match: (s) => s.includes('verbal') || s.includes('analogi'),
      filter: (t) =>
        t.topic_title.toLowerCase().includes('verbal') ||
        t.topic_title.toLowerCase().includes('analogi') ||
        t.category_name.toLowerCase().includes('verbal'),
    },
  ];

  for (const rule of aliasRules) {
    if (rule.match(q)) {
      const matched = topics.filter(rule.filter);
      if (matched.length > 0) return matched;
    }
  }

  const partialTopic = topics.filter(
    (t) =>
      t.topic_title.toLowerCase().includes(q) ||
      q.includes(t.topic_title.toLowerCase())
  );
  if (partialTopic.length > 0) return partialTopic;

  return topics.filter(
    (t) =>
      t.category_name.toLowerCase() === q ||
      t.category_name.toLowerCase().includes(q)
  );
}

router.get('/questions', requireAuth, async (req, res) => {
  try {
    const track = String(req.query.track || 'TOEFL').trim();
    const category = String(req.query.category || '').trim();
    const difficulty = normalizeDifficulty(req.query.difficulty);
    const limitRaw = Number(req.query.limit || 20);
    const limit = Number.isFinite(limitRaw)
      ? Math.min(50, Math.max(1, Math.floor(limitRaw)))
      : 20;

    if (!category) {
      return res.status(400).json({ error: 'Parameter category wajib diisi.' });
    }
    if (!difficulty) {
      return res.status(400).json({
        error: 'Parameter difficulty tidak valid. Gunakan Mudah, Menengah, atau Sulit.',
      });
    }

    const toefl = isToeflTrack(track);
    const trackFilter = toefl
      ? "LOWER(ec.name) LIKE '%toefl%'"
      : "LOWER(ec.name) NOT LIKE '%toefl%'";

    const [trackTopics] = await pool.query(
      `SELECT t.id AS topic_id, t.title AS topic_title, ec.name AS category_name
       FROM topics t
       INNER JOIN exam_categories ec ON ec.id = t.category_id
       WHERE ${trackFilter}
       ORDER BY t.id ASC`
    );

    const matchedTopics = matchTopicsForCategory(trackTopics, category);
    if (matchedTopics.length === 0) {
      return res.json({
        track,
        category,
        topic_id: null,
        topic_title: category,
        difficulty_ui: difficulty.uiDifficulty,
        difficulty_db: difficulty.dbDifficulty,
        total: 0,
        questions: [],
      });
    }

    const topicIds = matchedTopics.map((t) => t.topic_id);
    const placeholders = topicIds.map(() => '?').join(', ');

    const [rows] = await pool.query(
      `SELECT
         q.id,
         q.topic_id,
         t.title AS section,
         q.difficulty,
         q.question_text,
         q.option_a,
         q.option_b,
         q.option_c,
         q.option_d,
         q.correct_answer,
         q.base_explanation
       FROM questions q
       INNER JOIN topics t ON t.id = q.topic_id
       WHERE q.topic_id IN (${placeholders})
         AND q.difficulty = ?
       ORDER BY q.id ASC
       LIMIT ?`,
      [...topicIds, difficulty.dbDifficulty, limit]
    );

    const questions = rows.map((row) => ({
      id: row.id,
      topic_id: row.topic_id,
      section: row.section,
      difficulty_db: row.difficulty,
      difficulty_ui: DB_TO_UI_DIFFICULTY[row.difficulty] || difficulty.uiDifficulty,
      question_text: row.question_text,
      options: {
        A: row.option_a,
        B: row.option_b,
        C: row.option_c,
        D: row.option_d,
      },
      correct_answer: row.correct_answer,
      base_explanation: row.base_explanation || '',
    }));

    return res.json({
      track,
      category,
      topic_id: matchedTopics[0].topic_id,
      topic_title: matchedTopics[0].topic_title,
      difficulty_ui: difficulty.uiDifficulty,
      difficulty_db: difficulty.dbDifficulty,
      total: questions.length,
      questions,
    });
  } catch (err) {
    console.error('[Practice] GET /questions error:', err);
    return res.status(500).json({ error: 'Gagal memuat soal latihan dari server.' });
  }
});

router.post('/submit', requireAuth, async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    if (!userId) {
      return res.status(401).json({ error: 'Sesi pengguna tidak valid.' });
    }

    const {
      topic_id: rawTopicId,
      correct_count: rawCorrect = 0,
      wrong_count: rawWrong = 0,
      total_questions: rawTotal = 0,
      duration_seconds: rawDuration = 0,
      is_remedial_ai: rawRemedial = false,
      answers = [],
    } = req.body || {};

    const topicId = Number(rawTopicId);
    if (!Number.isInteger(topicId) || topicId <= 0) {
      return res.status(400).json({ error: 'topic_id wajib valid.' });
    }

    const [topicRows] = await pool.query(
      'SELECT id FROM topics WHERE id = ? LIMIT 1',
      [topicId]
    );
    if (topicRows.length === 0) {
      return res.status(404).json({ error: 'Topik tidak ditemukan.' });
    }

    const correctCount = Math.max(0, Math.floor(Number(rawCorrect) || 0));
    const wrongCount = Math.max(0, Math.floor(Number(rawWrong) || 0));
    const totalQuestions = Math.max(
      correctCount + wrongCount,
      Math.floor(Number(rawTotal) || 0)
    );
    const durationSeconds = Math.max(1, Math.floor(Number(rawDuration) || 1));
    const score =
      totalQuestions > 0
        ? Number(((correctCount / totalQuestions) * 100).toFixed(1))
        : 0;
    const isRemedialAi = rawRemedial ? 1 : 0;

    const [sessionInsert] = await pool.query(
      `INSERT INTO tryout_sessions
         (user_id, topic_id, score, correct_count, wrong_count, duration_seconds, is_remedial_ai)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [userId, topicId, score, correctCount, wrongCount, durationSeconds, isRemedialAi]
    );

    const sessionId = sessionInsert.insertId;

    if (Array.isArray(answers) && answers.length > 0) {
      const candidateIds = [
        ...new Set(
          answers
            .map((a) => Number(a?.question_id))
            .filter((id) => Number.isInteger(id) && id > 0)
        ),
      ];

      if (candidateIds.length > 0) {
        const placeholders = candidateIds.map(() => '?').join(', ');
        const [existingQuestions] = await pool.query(
          `SELECT id FROM questions WHERE id IN (${placeholders})`,
          candidateIds
        );
        const validSet = new Set(existingQuestions.map((r) => r.id));

        const rowsToInsert = [];
        for (const ans of answers) {
          const qId = Number(ans?.question_id);
          if (!validSet.has(qId)) continue;
          const opt = ans?.selected_option ? String(ans.selected_option).toUpperCase() : null;
          const safeOpt = ['A', 'B', 'C', 'D'].includes(opt) ? opt : null;
          const isCorrect = ans?.is_correct ? 1 : 0;
          rowsToInsert.push([sessionId, qId, safeOpt, isCorrect]);
        }

        if (rowsToInsert.length > 0) {
          await pool.query(
            `INSERT INTO user_answers (session_id, question_id, selected_option, is_correct)
             VALUES ?`,
            [rowsToInsert]
          );
        }
      }
    }

    return res.status(201).json({
      session_id: sessionId,
      score,
      correct_count: correctCount,
      wrong_count: wrongCount,
      is_remedial_ai: Boolean(isRemedialAi),
    });
  } catch (err) {
    console.error('[Practice] POST /submit error:', err);
    return res.status(500).json({ error: 'Gagal menyimpan hasil latihan.' });
  }
});

module.exports = router;