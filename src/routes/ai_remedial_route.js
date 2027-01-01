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

  console.warn('[AI Remedial] resolveUserId gagal:', {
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
  const key = String(raw || 'Menengah').trim().toLowerCase();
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

async function detectWeakestTopic(userId, track) {
  const toefl = isToeflTrack(track);
  const trackFilter = toefl
    ? "LOWER(ec.name) LIKE '%toefl%'"
    : "LOWER(ec.name) NOT LIKE '%toefl%'";

  const [rows] = await pool.query(
    `SELECT
       t.id AS topic_id,
       t.title AS topic_title,
       ec.name AS category_name,
       COUNT(ts.id) AS attempt_count,
       COALESCE(SUM(ts.correct_count), 0) AS total_correct,
       COALESCE(SUM(ts.wrong_count), 0) AS total_wrong,
       AVG(ts.score) AS avg_score,
       MAX(ts.completed_at) AS last_completed_at
     FROM topics t
     INNER JOIN exam_categories ec ON ec.id = t.category_id
     LEFT JOIN tryout_sessions ts
       ON ts.topic_id = t.id AND ts.user_id = ?
     WHERE ${trackFilter}
     GROUP BY t.id, t.title, ec.name
     ORDER BY t.id ASC`,
    [userId]
  );

  if (rows.length === 0) {
    return null;
  }

  const withHistory = rows
    .filter((r) => Number(r.attempt_count) > 0)
    .map((r) => {
      const correct = Number(r.total_correct) || 0;
      const wrong = Number(r.total_wrong) || 0;
      const total = correct + wrong;
      const accuracy =
        total > 0
          ? Number(((correct / total) * 100).toFixed(1))
          : Number(Number(r.avg_score || 0).toFixed(1));
      return {
        topic_id: r.topic_id,
        topic_title: r.topic_title,
        category_name: r.category_name,
        attempt_count: Number(r.attempt_count),
        accuracy_percent: accuracy,
        last_completed_at: r.last_completed_at,
        has_history: true,
      };
    })
    .sort((a, b) => {
      if (a.accuracy_percent !== b.accuracy_percent) {
        return a.accuracy_percent - b.accuracy_percent;
      }
      if (b.attempt_count !== a.attempt_count) {
        return b.attempt_count - a.attempt_count;
      }
      return new Date(b.last_completed_at || 0) - new Date(a.last_completed_at || 0);
    });

  if (withHistory.length > 0) {
    const weakest = withHistory[0];
    return {
      ...weakest,
      reason: `Topik dengan akurasi terendah pada riwayat belajarmu (${weakest.accuracy_percent}% dari ${weakest.attempt_count} sesi).`,
    };
  }

  const fallback = rows[0];
  return {
    topic_id: fallback.topic_id,
    topic_title: fallback.topic_title,
    category_name: fallback.category_name,
    attempt_count: 0,
    accuracy_percent: null,
    last_completed_at: null,
    has_history: false,
    reason: `Belum ada riwayat latihan pada jalur ${toefl ? 'TOEFL' : 'Psikotes Kerja'}. Dimulai dari topik diagnostik ${fallback.topic_title}.`,
  };
}

function parseGeminiJson(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;

  try {
    return JSON.parse(trimmed);
  } catch {
  }

  const cleaned = trimmed
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
  }

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    } catch {
      return null;
    }
  }

  const firstBracket = cleaned.indexOf('[');
  const lastBracket = cleaned.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    try {
      return JSON.parse(cleaned.slice(firstBracket, lastBracket + 1));
    } catch {
      return null;
    }
  }

  return null;
}

function normalizeGeneratedQuestions(
  parsed,
  { topicId, topicTitle, difficultyUi, difficultyDb, maxCount }
) {
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.questions)
      ? parsed.questions
      : [];

  const normalized = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const questionText = String(item.question_text ?? item.questionText ?? '').trim();
    const optA = String(item.option_a ?? item.options?.A ?? '').trim();
    const optB = String(item.option_b ?? item.options?.B ?? '').trim();
    const optC = String(item.option_c ?? item.options?.C ?? '').trim();
    const optD = String(item.option_d ?? item.options?.D ?? '').trim();
    const correctAnswer = String(item.correct_answer ?? item.correctAnswer ?? '')
      .trim()
      .toUpperCase();
    const baseExplanation = String(
      item.base_explanation ?? item.explanation ?? ''
    ).trim();

    if (
      !questionText ||
      !optA ||
      !optB ||
      !optC ||
      !optD ||
      !['A', 'B', 'C', 'D'].includes(correctAnswer)
    ) {
      continue;
    }

    normalized.push({
      id: -(normalized.length + 1),
      topic_id: topicId,
      section: topicTitle,
      difficulty_db: difficultyDb,
      difficulty_ui: difficultyUi,
      question_text: questionText,
      options: {
        A: optA,
        B: optB,
        C: optC,
        D: optD,
      },
      correct_answer: correctAnswer,
      base_explanation:
        baseExplanation || 'Pembahasan ringkas belum tersedia untuk soal ini.',
    });

    if (normalized.length >= maxCount) break;
  }

  return normalized;
}

router.get('/remedial/weakest', requireAuth, async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    if (!userId) {
      return res.status(401).json({ error: 'Sesi pengguna tidak valid.' });
    }

    const track = String(req.query.track || 'TOEFL').trim();
    const weakest = await detectWeakestTopic(userId, track);
    if (!weakest) {
      return res.status(404).json({ error: 'Topik untuk jalur ini belum tersedia.' });
    }

    return res.json({ track, ...weakest });
  } catch (err) {
    console.error('[AI Remedial] GET /remedial/weakest error:', err);
    return res.status(500).json({ error: 'Gagal mendeteksi topik terlemah.' });
  }
});

router.post('/remedial/generate', requireAuth, async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    if (!userId) {
      return res.status(401).json({ error: 'Sesi pengguna tidak valid.' });
    }

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    const model = (process.env.GEMINI_MODEL || '').trim();
    if (!apiKey || !model) {
      return res.status(500).json({
        error: 'GEMINI_API_KEY atau GEMINI_MODEL belum diatur di backend/.env.',
      });
    }

    const track = String(req.body?.track || 'TOEFL').trim();
    const difficulty = normalizeDifficulty(req.body?.difficulty || 'Menengah');
    if (!difficulty) {
      return res.status(400).json({
        error: 'Tingkat kesulitan harus Mudah, Menengah, atau Sulit.',
      });
    }

    const rawCount = Number(req.body?.question_count ?? 8);
    const questionCount = Number.isFinite(rawCount)
      ? Math.min(10, Math.max(5, Math.floor(rawCount)))
      : 8;

    const weakest = await detectWeakestTopic(userId, track);
    if (!weakest) {
      return res.status(404).json({ error: 'Topik untuk remedial tidak ditemukan.' });
    }

    const [mistakeRows] = await pool.query(
      `SELECT q.question_text, q.base_explanation
       FROM user_answers ua
       INNER JOIN tryout_sessions ts ON ts.id = ua.session_id
       INNER JOIN questions q ON q.id = ua.question_id
       WHERE ts.user_id = ?
         AND q.topic_id = ?
         AND ua.is_correct = 0
       ORDER BY ts.completed_at DESC, ua.id DESC
       LIMIT 5`,
      [userId, weakest.topic_id]
    );

    const mistakesContext =
      mistakeRows.length > 0
        ? mistakeRows
            .map(
              (m, i) =>
                `${i + 1}. "${m.question_text}" (Catatan konsep: ${m.base_explanation})`
            )
            .join('\n')
        : 'Belum ada contoh butir salah spesifik yang tersimpan.';

    const difficultyGuide =
      difficulty.dbDifficulty === 'Dasar'
        ? 'MUDAH / DASAR: gunakan kalimat sederhana/konsep fundamental, perhitungan 1 langkah atau pola jelas, dan pengecoh yang tidak menjebak secara berlebihan.'
        : difficulty.dbDifficulty === 'Sulit'
          ? 'SULIT: gunakan struktur kompleks (mis. inversi/klausa/inferensi mendalam atau pola bertingkat/multi-langkah) dan pengecoh yang sangat menantang.'
          : 'MENENGAH: gunakan tingkat kesulitan sedang standar ujian akademik/rekrutmen, 1–2 langkah penalaran, dan pengecoh moderat.';

    const languageGuide = isToeflTrack(track)
      ? 'Tulis pertanyaan dan pilihan jawaban dalam Bahasa Inggris akademik (gaya TOEFL), sedangkan base_explanation dalam Bahasa Indonesia yang jelas.'
      : 'Tulis pertanyaan, pilihan jawaban, dan base_explanation dalam Bahasa Indonesia yang jelas dan rapi.';

    const prompt = [
      `Buatkan TEPAT ${questionCount} soal pilihan ganda remedial BARU (tidak menyalin ulang contoh soal salah).`,
      `Jalur ujian: ${track}`,
      `Topik fokus (akurasi terendah): ${weakest.topic_title} (${weakest.category_name})`,
      `Tingkat kesulitan WAJIB untuk SEMUA soal: ${difficulty.uiDifficulty} (${difficulty.dbDifficulty})`,
      `Panduan kesulitan: ${difficultyGuide}`,
      `Aturan bahasa: ${languageGuide}`,
      '',
      'Referensi kesalahan sebelumnya pengguna (jangan disalin, gunakan sebagai fokus konsep):',
      mistakesContext,
      '',
      'FORMAT OUTPUT WAJIB JSON MURNI:',
      '{',
      '  "questions": [',
      '    {',
      '      "question_text": "...",',
      '      "option_a": "...",',
      '      "option_b": "...",',
      '      "option_c": "...",',
      '      "option_d": "...",',
      '      "correct_answer": "A",',
      '      "base_explanation": "..."',
      '    }',
      '  ]',
      '}',
      'Aturan ketat:',
      '- correct_answer HANYA boleh salah satu huruf kapital: "A", "B", "C", atau "D".',
      '- Keempat opsi harus unik, masuk akal, dan hanya 1 jawaban benar yang pasti.',
      '- Jangan sertakan teks tambahan di luar JSON.',
    ].join('\n');

    const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';

    const geminiRes = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.45,
          maxOutputTokens: 3200,
          responseMimeType: 'application/json',
        },
      }),
      signal: AbortSignal.timeout(45000),
    });

    const rawBody = await geminiRes.text();
    let apiData = {};
    try {
      apiData = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      apiData = {};
    }

    if (!geminiRes.ok) {
      console.error(
        '[AI Remedial] Gemini error:',
        geminiRes.status,
        apiData?.error?.message || rawBody
      );
      return res.status(geminiRes.status).json({
        error: apiData?.error?.message || 'Gagal meminta soal remedial dari Gemini.',
      });
    }

    const textOutput = (apiData?.candidates?.[0]?.content?.parts || [])
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('')
      .trim();

    const parsedJson = parseGeminiJson(textOutput);
    const questions = normalizeGeneratedQuestions(parsedJson, {
      topicId: weakest.topic_id,
      topicTitle: weakest.topic_title,
      difficultyUi: difficulty.uiDifficulty,
      difficultyDb: difficulty.dbDifficulty,
      maxCount: questionCount,
    });

    if (questions.length < 5) {
      console.error(
        '[AI Remedial] Parsed questions too few:',
        questions.length,
        textOutput.slice(0, 400)
      );
      return res.status(502).json({
        error: 'Soal remedial yang dihasilkan belum lengkap (kurang dari 5 soal valid). Coba buat ulang.',
      });
    }

    return res.json({
      track,
      ...weakest,
      difficulty_ui: difficulty.uiDifficulty,
      difficulty_db: difficulty.dbDifficulty,
      total: questions.length,
      questions,
    });
  } catch (err) {
    console.error('[AI Remedial] POST /remedial/generate error:', err);
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      return res.status(504).json({
        error: 'Pembuatan soal remedial melebihi batas waktu. Coba kurangi jumlah soal atau ulangi.',
      });
    }
    return res.status(500).json({ error: 'Terjadi kesalahan saat membuat soal remedial AI.' });
  }
});

module.exports = router;