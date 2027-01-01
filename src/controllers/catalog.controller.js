const { pool } = require('../config/db');
const { ok, fail } = require('../utils/response');

function resolveTrack(categoryName) {
  return String(categoryName || '').toLowerCase().includes('toefl')
    ? 'TOEFL'
    : 'Psikotes Kerja';
}

function normalizeTrackFilter(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return null;
  }
  const lower = String(raw).trim().toLowerCase();
  if (lower === 'toefl') return 'TOEFL';
  if (lower === 'psikotes' || lower === 'psikotes kerja') {
    return 'Psikotes Kerja';
  }
  return 'INVALID';
}

function normalizeDifficultyFilter(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return null;
  }
  const lower = String(raw).trim().toLowerCase();
  if (lower === 'mudah' || lower === 'dasar') {
    return { db: 'Dasar', ui: 'Mudah' };
  }
  if (lower === 'menengah') {
    return { db: 'Menengah', ui: 'Menengah' };
  }
  if (lower === 'sulit') {
    return { db: 'Sulit', ui: 'Sulit' };
  }
  return 'INVALID';
}

function parsePositiveInt(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return null;
  }
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) return NaN;
  const num = Number(text);
  if (!Number.isSafeInteger(num) || num <= 0) return NaN;
  return num;
}

function mapIconType(iconName, categoryName) {
  const icon = String(iconName || '').trim().toLowerCase();
  if (icon === 'doc' || icon === 'file_text' || icon === 'description') {
    return 'doc';
  }
  if (icon === 'brain' || icon === 'hash' || icon === 'calculator' || icon === 'logic') {
    return 'brain';
  }
  if (icon === 'book' || icon === 'book_open' || icon === 'verbal') {
    return 'book';
  }

  const name = String(categoryName || '').trim().toLowerCase();
  if (name.includes('toefl') || name.includes('grammar') || name.includes('reading') || name.includes('structure')) {
    return 'doc';
  }
  if (name.includes('silogisme') || name.includes('deret') || name.includes('aritmetika') || name.includes('logika')) {
    return 'brain';
  }
  return 'book';
}

function formatCategoryRow(row) {
  const topicCount = Number(row.topic_count || 0);
  const questionCount = Number(row.question_count || 0);
  const track = row.track || resolveTrack(row.name);

  return {
    id: Number(row.id),
    name: row.name,
    description: row.description,
    icon_name: row.icon_name,
    icon_type: mapIconType(row.icon_name, row.name),
    track,
    topic_count: topicCount,
    question_count: questionCount,
    subtitle: `${topicCount} topik · ${questionCount} soal`,
  };
}

function formatTopicRow(row, difficultyFilter) {
  const actualCount = Number(row.actual_question_count || 0);
  const configuredCount = Number(row.configured_total_questions || 0);
  const totalQuestions = actualCount > 0 ? actualCount : configuredCount;
  const easyCount = Number(row.easy_count || 0);
  const mediumCount = Number(row.medium_count || 0);
  const hardCount = Number(row.hard_count || 0);
  const durationMinutes = Number(row.duration_minutes || 0);
  const track = row.track || resolveTrack(row.category_name);
  const difficultyUi = row.difficulty === 'Dasar' ? 'Mudah' : row.difficulty;

  let availableForDifficulty = totalQuestions;
  if (difficultyFilter) {
    if (difficultyFilter.db === 'Dasar') availableForDifficulty = easyCount;
    else if (difficultyFilter.db === 'Menengah') availableForDifficulty = mediumCount;
    else if (difficultyFilter.db === 'Sulit') availableForDifficulty = hardCount;
  }

  const subtitle = difficultyFilter
    ? `${availableForDifficulty} soal level ${difficultyFilter.ui} · ${durationMinutes} menit`
    : `${row.category_name} · ${totalQuestions} soal · ${durationMinutes} menit`;

  return {
    id: Number(row.id),
    category_id: Number(row.category_id),
    category_name: row.category_name,
    category_description: row.category_description,
    icon_name: row.icon_name,
    icon_type: mapIconType(row.icon_name, row.title || row.category_name),
    track,
    title: row.title,
    difficulty: row.difficulty,
    difficulty_ui: difficultyUi,
    duration_minutes: durationMinutes,
    score_per_question: Number(row.score_per_question || 2),
    total_questions: totalQuestions,
    actual_question_count: actualCount,
    configured_total_questions: configuredCount,
    easy_count: easyCount,
    medium_count: mediumCount,
    hard_count: hardCount,
    available_for_difficulty: availableForDifficulty,
    subtitle,
  };
}

async function queryCategories({ trackFilter = null } = {}) {
  const conditions = [];
  const params = [];

  if (trackFilter === 'TOEFL') {
    conditions.push("LOWER(c.name) LIKE '%toefl%'");
  } else if (trackFilter === 'Psikotes Kerja') {
    conditions.push("LOWER(c.name) NOT LIKE '%toefl%'");
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    SELECT
      c.id,
      c.name,
      c.description,
      c.icon_name,
      IF(LOWER(c.name) LIKE '%toefl%', 'TOEFL', 'Psikotes Kerja') AS track,
      COUNT(DISTINCT t.id) AS topic_count,
      COUNT(q.id) AS question_count
    FROM exam_categories c
    LEFT JOIN topics t ON t.category_id = c.id
    LEFT JOIN questions q ON q.topic_id = t.id
    ${whereClause}
    GROUP BY c.id, c.name, c.description, c.icon_name
    ORDER BY c.id ASC
  `;

  const [rows] = await pool.query(sql, params);
  return rows.map(formatCategoryRow);
}

async function queryTopics({ categoryId = null, trackFilter = null, difficultyFilter = null } = {}) {
  const conditions = [];
  const params = [];

  if (categoryId !== null) {
    conditions.push('t.category_id = ?');
    params.push(categoryId);
  }
  if (trackFilter === 'TOEFL') {
    conditions.push("LOWER(c.name) LIKE '%toefl%'");
  } else if (trackFilter === 'Psikotes Kerja') {
    conditions.push("LOWER(c.name) NOT LIKE '%toefl%'");
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    SELECT
      t.id,
      t.category_id,
      c.name AS category_name,
      c.description AS category_description,
      c.icon_name,
      IF(LOWER(c.name) LIKE '%toefl%', 'TOEFL', 'Psikotes Kerja') AS track,
      t.title,
      t.difficulty,
      t.duration_minutes,
      t.score_per_question,
      t.total_questions AS configured_total_questions,
      COUNT(q.id) AS actual_question_count,
      COALESCE(SUM(CASE WHEN q.difficulty = 'Dasar' THEN 1 ELSE 0 END), 0) AS easy_count,
      COALESCE(SUM(CASE WHEN q.difficulty = 'Menengah' THEN 1 ELSE 0 END), 0) AS medium_count,
      COALESCE(SUM(CASE WHEN q.difficulty = 'Sulit' THEN 1 ELSE 0 END), 0) AS hard_count
    FROM topics t
    INNER JOIN exam_categories c ON c.id = t.category_id
    LEFT JOIN questions q ON q.topic_id = t.id
    ${whereClause}
    GROUP BY
      t.id,
      t.category_id,
      c.name,
      c.description,
      c.icon_name,
      t.title,
      t.difficulty,
      t.duration_minutes,
      t.score_per_question,
      t.total_questions
    ORDER BY t.id ASC
  `;

  const [rows] = await pool.query(sql, params);
  return rows.map((row) => formatTopicRow(row, difficultyFilter));
}

async function getCategories(req, res, next) {
  try {
    const trackFilter = normalizeTrackFilter(req.query.track);
    if (trackFilter === 'INVALID') {
      return fail(res, 'Parameter track harus "TOEFL" atau "Psikotes Kerja".', 400);
    }

    const categories = await queryCategories({ trackFilter });
    return ok(res, categories, 'Daftar kategori ujian.');
  } catch (err) {
    next(err);
  }
}

async function getTopics(req, res, next) {
  try {
    const categoryId = parsePositiveInt(req.query.category_id);
    if (Number.isNaN(categoryId)) {
      return fail(res, 'Parameter category_id harus berupa bilangan bulat positif.', 400);
    }

    const trackFilter = normalizeTrackFilter(req.query.track);
    if (trackFilter === 'INVALID') {
      return fail(res, 'Parameter track harus "TOEFL" atau "Psikotes Kerja".', 400);
    }

    const difficultyFilter = normalizeDifficultyFilter(req.query.difficulty);
    if (difficultyFilter === 'INVALID') {
      return fail(res, 'Parameter difficulty harus "Mudah", "Dasar", "Menengah", atau "Sulit".', 400);
    }

    const topics = await queryTopics({ categoryId, trackFilter, difficultyFilter });
    return ok(res, topics, 'Daftar topik latihan.');
  } catch (err) {
    next(err);
  }
}

async function getCatalogOverview(req, res, next) {
  try {
    const trackFilter = normalizeTrackFilter(req.query.track);
    if (trackFilter === 'INVALID') {
      return fail(res, 'Parameter track harus "TOEFL" atau "Psikotes Kerja".', 400);
    }

    const difficultyFilter = normalizeDifficultyFilter(req.query.difficulty);
    if (difficultyFilter === 'INVALID') {
      return fail(res, 'Parameter difficulty harus "Mudah", "Dasar", "Menengah", atau "Sulit".', 400);
    }

    const [categories, topics] = await Promise.all([
      queryCategories({ trackFilter }),
      queryTopics({ trackFilter, difficultyFilter }),
    ]);

    return ok(res, { categories, topics }, 'Ringkasan katalog ujian dan topik latihan.');
  } catch (err) {
    next(err);
  }
}

module.exports = { getCategories, getTopics, getCatalogOverview };