const { GoogleGenerativeAI } = require('@google/generative-ai');
const { pool } = require('../config/db');
const env = require('../config/env');
const { ok, fail } = require('../utils/response');

async function explainQuestion(req, res, next) {
  try {
    const questionId = Number(req.body?.question_id);
    if (!Number.isInteger(questionId) || questionId <= 0) {
      return fail(res, 'question_id tidak valid.', 400);
    }

    const [rows] = await pool.query(
      `SELECT id, question_text, option_a, option_b, option_c, option_d,
              correct_answer, base_explanation, ai_cached_explanation
       FROM questions WHERE id = ? LIMIT 1`,
      [questionId]
    );
    if (rows.length === 0) return fail(res, 'Soal tidak ditemukan.', 404);

    const q = rows[0];
    if (q.ai_cached_explanation) {
      return ok(res, { explanation: q.ai_cached_explanation, source: 'cache' });
    }

    if (!env.geminiApiKey) {
      return ok(res, { explanation: q.base_explanation, source: 'base_offline' });
    }

    const genAI = new GoogleGenerativeAI(env.geminiApiKey);
    const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
    const prompt = `Jelaskan secara singkat dalam bahasa Indonesia mengapa jawaban benar soal berikut adalah ${q.correct_answer}:\n"${q.question_text}"\nA. ${q.option_a}\nB. ${q.option_b}\nC. ${q.option_c}\nD. ${q.option_d}`;
    const result = await model.generateContent(prompt);
    const text = result.response.text().trim();

    await pool.query(
      'UPDATE questions SET ai_cached_explanation = ? WHERE id = ?',
      [text, questionId]
    );

    return ok(res, { explanation: text, source: 'gemini' });
  } catch (err) {
    next(err);
  }
}

module.exports = { explainQuestion };