SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE DATABASE IF NOT EXISTS testflow_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE testflow_db;

SET FOREIGN_KEY_CHECKS = 0;
DROP EVENT IF EXISTS evt_daily_monthly_streak_rollover;
DROP PROCEDURE IF EXISTS sp_get_ai_coach_recent_sessions;
DROP PROCEDURE IF EXISTS sp_get_ai_study_coach;
DROP PROCEDURE IF EXISTS sp_get_monthly_streak;
DROP PROCEDURE IF EXISTS sp_record_study_day;
DROP PROCEDURE IF EXISTS sp_rollover_monthly_streaks;
DROP TABLE IF EXISTS offline_sync_answers;
DROP TABLE IF EXISTS offline_sync_sessions;
DROP TABLE IF EXISTS ai_coach_recommendations;
DROP TABLE IF EXISTS user_monthly_study_days;
DROP TABLE IF EXISTS competition_sessions;
DROP TABLE IF EXISTS bookmarks;
DROP TABLE IF EXISTS user_answers;
DROP TABLE IF EXISTS tryout_sessions;
DROP TABLE IF EXISTS questions;
DROP TABLE IF EXISTS topics;
DROP TABLE IF EXISTS exam_categories;
DROP TABLE IF EXISTS users;
SET FOREIGN_KEY_CHECKS = 1;

CREATE TABLE users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  firebase_uid VARCHAR(128) NOT NULL,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL,
  password_hash VARCHAR(255) NULL,
  total_points INT NOT NULL DEFAULT 0,
  daily_streak INT NOT NULL DEFAULT 0,
  streak_month CHAR(7) NULL COMMENT 'Format YYYY-MM, misal 2026-12',
  last_study_date DATE NULL COMMENT 'Tanggal belajar terakhir pada bulan aktif',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  avatar_url MEDIUMTEXT NULL,
  token_version INT NOT NULL DEFAULT 0,
  UNIQUE KEY uq_users_firebase_uid (firebase_uid),
  UNIQUE KEY uq_users_email (email),
  INDEX idx_users_points (total_points DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE exam_categories (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description TEXT NULL,
  icon_name VARCHAR(60) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE topics (
  id INT AUTO_INCREMENT PRIMARY KEY,
  category_id INT NOT NULL,
  title VARCHAR(120) NOT NULL,
  difficulty ENUM('Dasar', 'Menengah', 'Sulit') NOT NULL DEFAULT 'Menengah',
  duration_minutes INT NOT NULL DEFAULT 15,
  total_questions INT NOT NULL DEFAULT 15,
  score_per_question INT NOT NULL DEFAULT 2,
  CONSTRAINT fk_topics_category
    FOREIGN KEY (category_id) REFERENCES exam_categories(id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE questions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  topic_id INT NOT NULL,
  difficulty ENUM('Dasar', 'Menengah', 'Sulit') NOT NULL DEFAULT 'Menengah',
  question_text TEXT NOT NULL,
  option_a VARCHAR(255) NOT NULL,
  option_b VARCHAR(255) NOT NULL,
  option_c VARCHAR(255) NOT NULL,
  option_d VARCHAR(255) NOT NULL,
  correct_answer CHAR(1) NOT NULL,
  base_explanation TEXT NOT NULL,
  ai_cached_explanation TEXT NULL,
  INDEX idx_questions_topic_difficulty (topic_id, difficulty),
  CONSTRAINT fk_questions_topic
    FOREIGN KEY (topic_id) REFERENCES topics(id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT chk_questions_correct_answer
    CHECK (correct_answer IN ('A', 'B', 'C', 'D'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE tryout_sessions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  topic_id INT NOT NULL,
  score FLOAT NOT NULL DEFAULT 0,
  correct_count INT NOT NULL DEFAULT 0,
  wrong_count INT NOT NULL DEFAULT 0,
  duration_seconds INT NOT NULL DEFAULT 0,
  is_remedial_ai TINYINT(1) NOT NULL DEFAULT 0,
  completed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sessions_user_date (user_id, completed_at DESC),
  CONSTRAINT fk_sessions_user
    FOREIGN KEY (user_id) REFERENCES users(id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_sessions_topic
    FOREIGN KEY (topic_id) REFERENCES topics(id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE user_answers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  session_id INT NOT NULL,
  question_id INT NOT NULL,
  selected_option CHAR(1) NULL,
  is_correct TINYINT(1) NOT NULL DEFAULT 0,
  CONSTRAINT fk_answers_session
    FOREIGN KEY (session_id) REFERENCES tryout_sessions(id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_answers_question
    FOREIGN KEY (question_id) REFERENCES questions(id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT chk_answers_selected_option
    CHECK (selected_option IS NULL OR selected_option IN ('A', 'B', 'C', 'D'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE bookmarks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  question_id INT NOT NULL,
  personal_note VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_bookmarks_user_question (user_id, question_id),
  CONSTRAINT fk_bookmarks_user
    FOREIGN KEY (user_id) REFERENCES users(id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_bookmarks_question
    FOREIGN KEY (question_id) REFERENCES questions(id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE competition_sessions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  client_session_id VARCHAR(100) NOT NULL,
  package_title VARCHAR(120) NOT NULL,
  simulation_label VARCHAR(80) NOT NULL DEFAULT 'Simulasi 01',
  correct_count INT NOT NULL DEFAULT 0,
  total_questions INT NOT NULL DEFAULT 0,
  accuracy_percent INT NOT NULL DEFAULT 0,
  score_awarded INT NOT NULL DEFAULT 0,
  max_score INT NOT NULL DEFAULT 0,
  section_breakdown_json TEXT NULL,
  completed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_comp_sessions_user_client (user_id, client_session_id),
  INDEX idx_comp_sessions_user_date (user_id, completed_at DESC),
  CONSTRAINT fk_comp_sessions_user
    FOREIGN KEY (user_id) REFERENCES users(id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE user_monthly_study_days (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  month_key CHAR(7) NOT NULL COMMENT 'Format YYYY-MM, misal 2026-12',
  study_date DATE NOT NULL COMMENT '1 baris per tanggal belajar unik per user',
  session_count INT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_user_study_date (user_id, study_date),
  INDEX idx_study_days_month (month_key),
  INDEX idx_study_days_user_month (user_id, month_key),
  CONSTRAINT fk_study_days_user
    FOREIGN KEY (user_id) REFERENCES users(id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE ai_coach_recommendations (
  user_id INT PRIMARY KEY,
  priority_topic_id INT NOT NULL,
  priority_topic_title VARCHAR(120) NOT NULL,
  priority_track VARCHAR(60) NOT NULL,
  priority_difficulty VARCHAR(20) NOT NULL,
  sessions_analyzed INT NOT NULL DEFAULT 0,
  avg_score DECIMAL(5,1) NOT NULL DEFAULT 0,
  overall_avg_score DECIMAL(5,1) NOT NULL DEFAULT 0,
  total_correct INT NOT NULL DEFAULT 0,
  total_wrong INT NOT NULL DEFAULT 0,
  reason_text VARCHAR(500) NOT NULL,
  action_text VARCHAR(255) NOT NULL,
  generated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ai_coach_user
    FOREIGN KEY (user_id) REFERENCES users(id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_ai_coach_topic
    FOREIGN KEY (priority_topic_id) REFERENCES topics(id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE offline_sync_sessions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  client_session_id VARCHAR(120) NOT NULL,
  user_id INT NULL,
  topic_id INT NOT NULL,
  topic_title VARCHAR(150) NOT NULL,
  track VARCHAR(50) NOT NULL,
  difficulty VARCHAR(40) NOT NULL,
  score DOUBLE NOT NULL DEFAULT 0,
  correct_count INT NOT NULL DEFAULT 0,
  wrong_count INT NOT NULL DEFAULT 0,
  total_questions INT NOT NULL DEFAULT 0,
  is_untimed TINYINT(1) NOT NULL DEFAULT 1,
  completed_at DATETIME NOT NULL,
  synced_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_offline_sync_client_session (client_session_id),
  INDEX idx_offline_sync_sessions_user (user_id, completed_at DESC),
  CONSTRAINT fk_offline_sync_sessions_topic
    FOREIGN KEY (topic_id) REFERENCES topics(id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE offline_sync_answers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  session_id INT NOT NULL,
  question_id INT NOT NULL,
  selected_option CHAR(1) NULL,
  is_correct TINYINT(1) NOT NULL DEFAULT 0,
  CONSTRAINT fk_offline_sync_answers_session
    FOREIGN KEY (session_id) REFERENCES offline_sync_sessions(id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_offline_sync_answers_question
    FOREIGN KEY (question_id) REFERENCES questions(id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO exam_categories (name, description, icon_name) VALUES
('Silogisme', 'Penalaran logis dan penarikan kesimpulan premis.', 'brain'),
('Deret Angka', 'Pola aritmetika, geometri, dan angka bertingkat.', 'hash'),
('Verbal', 'Sinonim, antonim, analogi, dan pemahaman bacaan.', 'book_open'),
('TOEFL Grammar', 'Structure, written expression, dan academic reading.', 'file_text');

INSERT INTO topics (category_id, title, difficulty, duration_minutes, total_questions, score_per_question) VALUES
(4, 'Structure',           'Menengah', 18, 15, 2),
(4, 'Reading',             'Menengah', 17, 15, 2),
(2, 'Deret Angka',         'Menengah', 13, 15, 2),
(1, 'Aritmetika & Logika', 'Menengah', 12, 15, 2),
(1, 'Silogisme Dasar',     'Dasar',    10, 15, 2),
(3, 'Analogi & Verbal',    'Dasar',    10, 15, 2);

INSERT INTO questions (topic_id, difficulty, question_text, option_a, option_b, option_c, option_d, correct_answer, base_explanation, ai_cached_explanation) VALUES

(1, 'Dasar',    'Each of the participants ___ required to submit an ID card before the exam.', 'is', 'are', 'were', 'have been', 'A', 'Subjek "Each" selalu bersifat tunggal sehingga membutuhkan verb "is".', NULL),
(1, 'Menengah', 'Neither the supervisor nor the technicians ___ aware of the outage.', 'is', 'was', 'were', 'has been', 'C', 'Pada pola "neither...nor", kata kerja mengikuti subjek terdekat ("technicians" jamak).', NULL),
(1, 'Menengah', 'The results of the study ___ published last month.', 'was', 'were', 'is', 'has been', 'B', 'Subjek utama "The results" (jamak) diikuti penanda lampau "last month" sehingga memakai "were".', 'Fokus pada noun utama sebelum "of": "results" jamak. Jangan terkecoh oleh "study" tunggal. Karena lampau ("last month"), gunakan bentuk plural past "were".'),
(1, 'Sulit',    'Not only ___ the manuscript well written, but it also provides fresh data.', 'is', 'it is', 'are', 'they are', 'A', '"Not only" di awal kalimat memicu inversi verb + subject ("is the manuscript").', NULL),
(1, 'Dasar',    'Dr. Hendra ___ at this university since 2018.', 'teaches', 'has taught', 'taught', 'is teaching', 'B', 'Penanda waktu "since 2018" menunjukkan aktivitas dimulai di masa lalu dan masih berlanjut, sehingga memakai present perfect "has taught".', NULL),
(1, 'Dasar',    'She enjoys ___ technical documentation in her free time.', 'read', 'to read', 'reading', 'reads', 'C', 'Kata kerja "enjoy" selalu diikuti bentuk gerund (verb-ing), yaitu "reading".', NULL),
(1, 'Dasar',    'The report must be submitted ___ Friday afternoon.', 'in', 'on', 'at', 'to', 'B', 'Nama hari ("Friday") menggunakan preposisi "on".', NULL),
(1, 'Dasar',    'There ___ several laptops missing from the laboratory yesterday.', 'is', 'was', 'are', 'were', 'D', 'Subjek "several laptops" jamak dan penanda waktunya lampau ("yesterday"), sehingga memakai "were".', NULL),
(1, 'Menengah', 'If the committee ___ the budget earlier, the project would have started in June.', 'approved', 'had approved', 'has approved', 'approves', 'B', 'Conditional type 3 ("would have started") membutuhkan past perfect ("had approved") pada klausa if.', NULL),
(1, 'Menengah', 'The conference, along with three workshops, ___ rescheduled to next week.', 'have been', 'are', 'has been', 'were', 'C', 'Subjek utama "The conference" tunggal; frasa sisipan "along with three workshops" tidak mengubah kesesuaian subjek-kata kerja.', NULL),
(1, 'Menengah', 'No sooner had the server restarted ___ the alert notifications resumed.', 'when', 'than', 'then', 'that', 'B', 'Pasangan korelatif baku untuk "no sooner" adalah "than".', NULL),
(1, 'Sulit',    'Had the researchers ___ the anomaly sooner, the dataset would be much cleaner now.', 'notice', 'noticed', 'noticing', 'to notice', 'B', 'Inversi mixed conditional ("Had + subject + V3") membutuhkan bentuk past participle "noticed".', NULL),
(1, 'Sulit',    'It is essential that every applicant ___ the verification form before noon.', 'signs', 'signed', 'sign', 'will sign', 'C', 'Setelah ekspresi subjunctive "It is essential that", kata kerja memakai bare infinitive ("sign").', NULL),
(1, 'Sulit',    'Seldom ___ such dramatic improvements in energy efficiency within a single quarter.', 'engineers observe', 'do engineers observe', 'engineers observed', 'are engineers observed', 'B', 'Adverb negatif "Seldom" di awal kalimat memicu inversi auxiliary + subject + verb ("do engineers observe").', NULL),
(1, 'Sulit',    'Scarcely ___ the keynote lecture begun when the auditorium lights flickered.', 'have', 'has', 'had', 'did', 'C', 'Pola "Scarcely had + subject + V3 when + past simple" memerlukan auxiliary lampau "had".', NULL),

(2, 'Menengah', 'Urban green roofs cool buildings mainly by increasing ___.', 'traffic density', 'evapotranspiration', 'asphalt thickness', 'glass reflection', 'B', 'Vegetasi di atap hijau menurunkan suhu lewat penguapan dan transpirasi (evapotranspiration).', NULL),
(2, 'Dasar',    'In academic passages, the word "mitigate" is closest in meaning to ___.', 'intensify', 'reduce', 'ignore', 'measure', 'B', '"Mitigate" berarti mengurangi atau meredam dampak negatif.', NULL),
(2, 'Dasar',    'In scientific texts, the word "scarce" is closest in meaning to ___.', 'rare', 'abundant', 'cheap', 'heavy', 'A', '"Scarce" berarti langka atau terbatas jumlahnya (rare).', NULL),
(2, 'Dasar',    'Passage: "Solar panels convert sunlight directly into electricity without burning fossil fuels." What is the main advantage mentioned?', 'They work only at night', 'They require coal to start', 'They generate power without fossil fuels', 'They eliminate battery costs', 'C', 'Teks secara eksplisit menyebut panel surya menghasilkan listrik tanpa membakar bahan bakar fosil.', NULL),
(2, 'Dasar',    'In academic reading, the phrase "as a result" primarily signals ___.', 'a contrast', 'a personal opinion', 'a time sequence before the event', 'a cause-and-effect outcome', 'D', 'Frasa transisi "as a result" menandai akibat dari pernyataan sebelumnya (cause-and-effect).', NULL),
(2, 'Dasar',    'In formal passages, the word "implement" most nearly means ___.', 'cancel', 'put into action', 'postpone', 'question', 'B', '"Implement" berarti menerapkan atau menjalankan rencana/kebijakan ("put into action").', NULL),
(2, 'Menengah', 'Passage: "Although wetlands occupy only a small fraction of land area, they filter pollutants and buffer coastal storms." What can be inferred about wetlands?', 'Their benefits exceed their small size', 'They have little ecological value', 'They exist only in dry regions', 'They increase storm damage', 'A', 'Walaupun luasnya kecil, lahan basah menyaring polutan dan meredam badai, sehingga manfaatnya melampaui ukurannya.', NULL),
(2, 'Menengah', 'In academic passages, the word "ubiquitous" is closest in meaning to ___.', 'hidden', 'outdated', 'everywhere', 'dangerous', 'C', '"Ubiquitous" berarti ditemukan di mana-mana (everywhere).', NULL),
(2, 'Menengah', 'Passage: "Coral reefs lose their vibrant colors when rising ocean temperatures force them to expel symbiotic algae." What directly triggers coral bleaching here?', 'Excessive algae growth', 'Deep-sea fishing nets', 'Falling salt levels', 'Rising ocean temperatures', 'D', 'Teks menyatakan kenaikan suhu laut memaksa karang melepaskan alga simbiotik sehingga kehilangan warna.', NULL),
(2, 'Menengah', 'If an author uses words such as "however" and "nevertheless," the author is most likely ___.', 'giving a synonym', 'introducing a contrasting idea', 'concluding the essay', 'listing identical examples', 'B', '"However" dan "nevertheless" adalah penanda pertentangan (contrast).', NULL),
(2, 'Sulit',    'Passage: "While automated tools accelerate data screening, human judgment remains indispensable for interpreting ambiguous context." Which statement best reflects the author''s stance?', 'Automation should replace analysts entirely', 'Data screening cannot be automated', 'Human analysis is still necessary alongside automation', 'Ambiguous context rarely appears in real data', 'C', 'Penulis menilai alat otomatis mempercepat penyaringan, tetapi penilaian manusia tetap wajib untuk konteks ambigu.', NULL),
(2, 'Sulit',    'In research articles, the word "ameliorate" is closest in meaning to ___.', 'improve', 'worsen', 'conceal', 'duplicate', 'A', '"Ameliorate" berarti memperbaiki atau meringankan kondisi buruk ("improve").', NULL),
(2, 'Sulit',    'In technical literature, the word "anomaly" refers to ___.', 'a standard baseline', 'a routine schedule', 'a predictable average', 'an unusual deviation', 'D', '"Anomaly" berarti penyimpangan atau hal tidak biasa dari pola normal.', NULL),
(2, 'Sulit',    'Passage: "The study observed a strong correlation between sleep duration and recall accuracy, yet stopped short of proving causation." Why is the author cautious?', 'Correlation alone does not establish cause and effect', 'Participants forgot to record their sleep', 'Recall accuracy decreased during the test', 'No correlation was actually found', 'A', 'Korelasi yang kuat belum membuktikan hubungan sebab-akibat (causation).', NULL),
(2, 'Sulit',    'Passage: "By storing excess daytime energy in lithium-ion arrays, microgrids stabilize evening demand." The word "arrays" in this sentence is closest in meaning to ___.', 'taxes', 'ordered groups', 'interruptions', 'measurements', 'B', 'Dalam konteks baterai lithium-ion, "arrays" merujuk pada susunan atau kelompok unit yang teratur.', NULL),

(3, 'Dasar',    'Lanjutkan deret: 4, 8, 16, 32, ___', '48', '64', '56', '72', 'B', 'Rasio ×2 setiap suku: 32 × 2 = 64.', NULL),
(3, 'Menengah', 'Lanjutkan deret: 2, 5, 10, 17, 26, ___', '35', '36', '37', '38', 'C', 'Pola n² + 1 → 6² + 1 = 37 (atau selisih ganjil +3, +5, +7, +9, +11).', NULL),
(3, 'Dasar',    'Lanjutkan deret: 5, 9, 13, 17, 21, ___', '23', '24', '25', '26', 'C', 'Deret aritmetika bertambah tetap +4: 21 + 4 = 25.', NULL),
(3, 'Dasar',    'Lanjutkan deret: 81, 75, 69, 63, ___', '57', '58', '59', '56', 'A', 'Deret aritmetika berkurang tetap −6: 63 − 6 = 57.', NULL),
(3, 'Dasar',    'Lanjutkan deret: 3, 9, 27, 81, ___', '162', '216', '234', '243', 'D', 'Rasio geometri ×3 setiap suku: 81 × 3 = 243.', NULL),
(3, 'Dasar',    'Lanjutkan deret: 100, 50, 25, 12.5, ___', '6.5', '6.25', '5.25', '7.5', 'B', 'Setiap suku dibagi 2: 12,5 ÷ 2 = 6,25.', NULL),
(3, 'Menengah', 'Lanjutkan deret: 1, 1, 2, 3, 5, 8, 13, ___', '18', '20', '21', '24', 'C', 'Deret Fibonacci (jumlah dua suku sebelumnya): 8 + 13 = 21.', NULL),
(3, 'Menengah', 'Lanjutkan deret: 3, 6, 9, 18, 21, 42, ___', '45', '84', '48', '44', 'A', 'Pola operasi bergantian ×2 lalu +3: 42 + 3 = 45.', NULL),
(3, 'Menengah', 'Lanjutkan deret: 1, 4, 9, 16, 25, 36, ___', '42', '45', '48', '49', 'D', 'Pola bilangan kuadrat (n²): 7² = 49.', NULL),
(3, 'Menengah', 'Lanjutkan deret: 5, 7, 11, 17, 25, ___', '33', '35', '37', '39', 'B', 'Selisih bertambah +2 setiap langkah (+2, +4, +6, +8, +10): 25 + 10 = 35.', NULL),
(3, 'Sulit',    'Lanjutkan deret: 2, 6, 12, 20, 30, 42, ___', '52', '54', '56', '58', 'C', 'Pola n(n+1): 7 × 8 = 56 (atau selisih +4, +6, +8, +10, +12, +14).', NULL),
(3, 'Sulit',    'Lanjutkan deret: 10, 20, 15, 30, 25, 50, ___', '45', '100', '40', '55', 'A', 'Pola bergantian ×2 lalu −5: 50 − 5 = 45.', NULL),
(3, 'Sulit',    'Lanjutkan deret: 1, 2, 6, 24, 120, ___', '240', '480', '600', '720', 'D', 'Pola faktorial (n!): 6! = 120 × 6 = 720.', NULL),
(3, 'Sulit',    'Lanjutkan deret: 2, 5, 11, 23, 47, ___', '94', '95', '93', '96', 'B', 'Pola (2 × suku sebelumnya) + 1: (2 × 47) + 1 = 95.', NULL),
(3, 'Sulit',    'Lanjutkan deret: 3, 4, 7, 16, 43, ___', '114', '120', '124', '129', 'C', 'Selisih berupa pangkat 3 (+1, +3, +9, +27, +81): 43 + 81 = 124.', NULL),

(4, 'Dasar',    'Berapa 25% dari 240?', '48', '60', '64', '72', 'B', '25% sama dengan 1/4, sehingga 240 ÷ 4 = 60.', NULL),
(4, 'Dasar',    'Sebuah buku seharga Rp80.000 mendapat diskon 15%. Berapa harga yang harus dibayar?', 'Rp68.000', 'Rp65.000', 'Rp70.000', 'Rp72.000', 'A', 'Diskon = 15% × 80.000 = Rp12.000. Harga akhir = 80.000 − 12.000 = Rp68.000.', NULL),
(4, 'Dasar',    'Hasil dari 18 + 24 ÷ 6 × 2 adalah ...', '14', '20', '26', '30', 'C', 'Kerjakan pembagian dan perkalian dari kiri: 24 ÷ 6 = 4, lalu 4 × 2 = 8, kemudian 18 + 8 = 26.', NULL),
(4, 'Dasar',    'Sebuah kereta melaju dengan kecepatan tetap 60 km/jam selama 2,5 jam. Berapa jarak yang ditempuh?', '120 km', '140 km', '145 km', '150 km', 'D', 'Jarak = kecepatan × waktu = 60 × 2,5 = 150 km.', NULL),
(4, 'Dasar',    'Rata-rata dari bilangan 12, 16, 20, dan 24 adalah ...', '17', '18', '19', '20', 'B', 'Jumlah = 12 + 16 + 20 + 24 = 72. Rata-rata = 72 ÷ 4 = 18.', NULL),
(4, 'Menengah', 'Jika 3x + 7 = 28, maka nilai dari 2x − 5 adalah ...', '9', '11', '14', '7', 'A', '3x = 21 → x = 7. Substitusi: 2(7) − 5 = 14 − 5 = 9.', NULL),
(4, 'Menengah', 'Perbandingan kelereng Andi dan Budi adalah 3 : 5. Jika jumlah kelereng mereka 64, berapa selisih kelereng mereka?', '12', '14', '16', '24', 'C', 'Total rasio = 3 + 5 = 8 (1 bagian = 8). Selisih rasio = 5 − 3 = 2 bagian = 16 kelereng.', NULL),
(4, 'Menengah', 'Suatu pekerjaan selesai dalam 12 hari oleh 6 pekerja. Jika dikerjakan oleh 9 pekerja dengan kecepatan sama, selesai dalam berapa hari?', '6 hari', '8 hari', '9 hari', '10 hari', 'B', 'Perbandingan berbalik nilai: (12 × 6) ÷ 9 = 72 ÷ 9 = 8 hari.', NULL),
(4, 'Menengah', 'Usia Rina sekarang 2 kali usia adiknya. Enam tahun lalu, usia Rina 3 kali usia adiknya. Berapa usia Rina sekarang?', '18 tahun', '20 tahun', '22 tahun', '24 tahun', 'D', 'Misal usia adik a, Rina 2a. Maka 2a − 6 = 3(a − 6) → a = 12. Usia Rina = 2 × 12 = 24 tahun.', NULL),
(4, 'Menengah', 'Sebuah barang dijual seharga Rp138.000 dengan keuntungan 15%. Berapa harga beli barang tersebut?', 'Rp120.000', 'Rp115.000', 'Rp117.300', 'Rp125.000', 'A', 'Harga beli = 138.000 ÷ 1,15 = Rp120.000.', NULL),
(4, 'Sulit',    'Keran A mengisi bak penuh dalam 6 jam, sedangkan keran B dalam 4 jam. Jika dibuka bersama dari kosong, berapa lama bak terisi penuh?', '2 jam', '2 jam 24 menit', '2 jam 30 menit', '5 jam', 'B', 'Laju gabungan = 1/6 + 1/4 = 5/12 bak/jam. Waktu = 12/5 = 2,4 jam = 2 jam 24 menit.', NULL),
(4, 'Sulit',    'Dalam kotak ada 4 bola merah dan 6 bola biru. Jika diambil 1 bola secara acak lalu dikembalikan, peluang terambil bola merah dua kali berturut-turut adalah ...', '2/15', '1/5', '4/25', '8/25', 'C', 'Karena dengan pengembalian: (4/10) × (4/10) = 16/100 = 4/25.', NULL),
(4, 'Sulit',    'Lima orang (A, B, C, D, E) duduk sejajar. B tepat di sebelah kanan A, C tepat di antara B dan D, serta E di ujung paling kiri. Siapa yang duduk tepat di tengah?', 'A', 'C', 'D', 'B', 'D', 'Satu-satunya urutan yang memenuhi syarat adalah E – A – B – C – D, sehingga posisi tengah ditempati B.', NULL),
(4, 'Sulit',    'Harga saham naik 20% pada hari Senin, lalu turun 20% pada hari Selasa. Dibandingkan harga awal, harga akhir saham tersebut adalah ...', 'turun 4%', 'tetap sama', 'turun 2%', 'naik 4%', 'A', 'Misal awal 100 → Senin 120 → Selasa 120 × 0,80 = 96. Jadi turun 4%.', NULL),
(4, 'Sulit',    'Berapa banyak bilangan bulat dari 1 sampai 100 (inklusif) yang habis dibagi 3 atau 5?', '45', '46', '47', '53', 'C', 'Kelipatan 3 = 33, kelipatan 5 = 20, kelipatan 15 = 6. Maka 33 + 20 − 6 = 47.', NULL),

(5, 'Dasar',    'Semua mahasiswa informatika mempelajari algoritma. Raka adalah mahasiswa informatika. Kesimpulan yang sah adalah ...', 'Raka mempelajari algoritma', 'Semua yang mempelajari algoritma adalah Raka', 'Sebagian mahasiswa informatika tidak mempelajari algoritma', 'Raka pasti menyukai matematika', 'A', 'Karena Raka anggota himpunan mahasiswa informatika, maka Raka pasti mempelajari algoritma.', NULL),
(5, 'Dasar',    'Semua ikan bernapas dengan insang. Paus tidak bernapas dengan insang. Kesimpulan yang sah adalah ...', 'Paus hidup di darat', 'Paus adalah ikan besar', 'Paus bukan ikan', 'Tidak dapat disimpulkan', 'C', 'Dengan modus tollens, karena paus tidak memiliki ciri wajib ikan, maka paus bukan ikan.', NULL),
(5, 'Dasar',    'Jika hujan turun, jalanan basah. Saat ini hujan turun. Kesimpulan yang sah adalah ...', 'Jalanan kering', 'Jalanan basah', 'Besok akan hujan', 'Hujan berhenti', 'B', 'Dengan modus ponens (P → Q, dan P benar), maka Q (jalanan basah) pasti benar.', NULL),
(5, 'Dasar',    'Semua dokter adalah tenaga kesehatan. Semua tenaga kesehatan mengikuti kode etik. Kesimpulan yang sah adalah ...', 'Sebagian dokter tidak mengikuti kode etik', 'Semua yang mengikuti kode etik adalah dokter', 'Hanya dokter yang mengikuti kode etik', 'Semua dokter mengikuti kode etik', 'D', 'Silogisme kategoris transitif: himpunan dokter ⊂ tenaga kesehatan ⊂ pengikut kode etik.', NULL),
(5, 'Dasar',    'Tidak ada reptil yang memiliki rambut. Komodo adalah reptil. Kesimpulan yang sah adalah ...', 'Komodo memiliki rambut', 'Komodo bukan reptil', 'Komodo tidak memiliki rambut', 'Semua hewan tanpa rambut adalah komodo', 'C', 'Seluruh anggota reptil terpisah dari himpunan berambut, sehingga komodo tidak memiliki rambut.', NULL),
(5, 'Menengah', 'Semua peserta seminar mendapat sertifikat. Sebagian peserta seminar adalah dosen. Kesimpulan yang sah adalah ...', 'Semua dosen mendapat sertifikat', 'Sebagian dosen mendapat sertifikat', 'Tidak ada dosen yang mendapat sertifikat', 'Semua penerima sertifikat adalah dosen', 'B', 'Hanya sebagian dosen yang ikut seminar (bukan seluruh dosen), sehingga sebagian dosen mendapat sertifikat.', NULL),
(5, 'Menengah', 'Jika server mengalami gangguan, layanan tidak dapat diakses. Hari ini layanan dapat diakses. Kesimpulan yang sah adalah ...', 'Server tidak mengalami gangguan', 'Server sedang diperbaiki', 'Layanan akan mati besok', 'Pengguna tidak mengakses layanan', 'A', 'Modus tollens: jika akibatnya tidak terjadi (layanan bisa diakses), maka sebabnya tidak terjadi.', NULL),
(5, 'Menengah', 'Sebagian karyawan membawa laptop. Semua yang membawa laptop bekerja di lantai 3. Kesimpulan yang sah adalah ...', 'Semua karyawan bekerja di lantai 3', 'Semua penghuni lantai 3 adalah karyawan', 'Tidak ada karyawan di lantai 3', 'Sebagian karyawan bekerja di lantai 3', 'D', 'Karyawan yang membawa laptop (sebagian) pasti termasuk kelompok lantai 3.', NULL),
(5, 'Menengah', 'Jika nilai ujian di atas 80, peserta lulus tahap pertama. Jika lulus tahap pertama, peserta ikut wawancara. Dini tidak ikut wawancara. Kesimpulan yang sah adalah ...', 'Nilai Dini di atas 80', 'Dini lulus tahap pertama', 'Nilai ujian Dini tidak di atas 80', 'Dini mengundurkan diri', 'C', 'Rantai kontraposisi: tidak ikut wawancara → tidak lulus tahap pertama → nilai tidak di atas 80.', NULL),
(5, 'Menengah', 'Semua buah yang matang terasa manis. Sebagian apel tidak terasa manis. Kesimpulan yang sah adalah ...', 'Semua apel belum matang', 'Sebagian apel belum matang', 'Semua buah manis adalah apel', 'Apel bukan termasuk buah', 'B', 'Apel yang tidak terasa manis pasti tidak memenuhi syarat "matang", jadi sebagian apel belum matang.', NULL),
(5, 'Sulit',    'Pernyataan: "Semua peserta lulus atau hadir di kelas remedial." Negasi (ingkaran) yang logis dari pernyataan tersebut adalah ...', 'Ada peserta yang tidak lulus dan tidak hadir di kelas remedial', 'Semua peserta tidak lulus dan tidak hadir remedial', 'Sebagian peserta lulus atau tidak hadir remedial', 'Tidak ada peserta yang lulus', 'A', 'Ingkaran ∀x (P ∨ Q) menurut hukum De Morgan adalah ∃x (¬P ∧ ¬Q).', NULL),
(5, 'Sulit',    'Jika harga bahan bakar naik, biaya logistik naik. Jika biaya logistik naik, harga barang naik. Tidak benar bahwa harga barang naik atau permintaan meningkat. Kesimpulan yang sah adalah ...', 'Harga bahan bakar naik', 'Biaya logistik naik', 'Harga bahan bakar tidak naik', 'Permintaan meningkat', 'C', 'Dari ¬(harga barang naik ∨ permintaan meningkat) didapat harga barang tidak naik, lalu mundur dengan modus tollens: harga bahan bakar tidak naik.', NULL),
(5, 'Sulit',    'Tidak semua peneliti menyukai kerja lapangan. Semua ahli geologi menyukai kerja lapangan. Kesimpulan yang sah adalah ...', 'Semua ahli geologi adalah peneliti', 'Tidak ada peneliti yang menjadi ahli geologi', 'Semua peneliti bukan ahli geologi', 'Sebagian peneliti bukan ahli geologi', 'D', 'Peneliti yang tidak menyukai kerja lapangan tidak mungkin termasuk ahli geologi, sehingga sebagian peneliti bukan ahli geologi.', NULL),
(5, 'Sulit',    'Setiap hari Senin atau Rabu, Budi pergi ke perpustakaan. Jika pergi ke perpustakaan, Budi meminjam buku. Hari ini Budi tidak meminjam buku. Kesimpulan yang sah adalah ...', 'Hari ini hari Senin', 'Hari ini bukan Senin dan bukan Rabu', 'Hari ini hari Rabu', 'Budi hanya ke perpustakaan hari Jumat', 'B', 'Tidak meminjam buku → tidak ke perpustakaan → hari ini bukan Senin dan bukan Rabu.', NULL),
(5, 'Sulit',    'Jika sistem diaudit, kerentanan terdeteksi. Jika sistem diperbarui, risiko menurun. Sistem diaudit tetapi risiko tidak menurun. Kesimpulan yang sah adalah ...', 'Kerentanan terdeteksi dan sistem tidak diperbarui', 'Kerentanan tidak terdeteksi', 'Sistem diperbarui', 'Sistem tidak diaudit', 'A', 'Dari "diaudit" diperoleh kerentanan terdeteksi; dari "risiko tidak menurun" diperoleh sistem tidak diperbarui.', NULL),

(6, 'Dasar',    'Sinonim kata "EFEKTIF" adalah ...', 'boros', 'tepat guna', 'lambat', 'rumit', 'B', '"Efektif" bermakna tepat guna atau berhasil mencapai sasaran.', NULL),
(6, 'Dasar',    'Antonim kata "OPTIMIS" adalah ...', 'pesimis', 'realistis', 'yakin', 'berani', 'A', 'Lawan kata "optimis" (berpengharapan baik) adalah "pesimis" (berpandangan negatif).', NULL),
(6, 'Dasar',    'DOKTER : RUMAH SAKIT = GURU : ___', 'buku', 'murid', 'sekolah', 'kapur', 'C', 'Hubungan profesi dan tempat kerja utamanya: guru bekerja di sekolah.', NULL),
(6, 'Dasar',    'PANAS : API = DINGIN : ___', 'air', 'uap', 'matahari', 'es', 'D', 'Hubungan sifat dan sumbernya: api menghasilkan panas, es menghasilkan dingin.', NULL),
(6, 'Dasar',    'Sinonim kata "AKURAT" adalah ...', 'samar', 'tepat', 'acak', 'lama', 'B', '"Akurat" berarti teliti, saksama, atau tepat.', NULL),
(6, 'Menengah', 'Antonim kata "STABIL" adalah ...', 'tetap', 'kokoh', 'labil', 'tenang', 'C', 'Lawan kata "stabil" (mantap/tetap) adalah "labil" (mudah berubah/goyah).', NULL),
(6, 'Menengah', 'KOMPAS : ARAH = TERMOMETER : ___', 'suhu', 'cuaca', 'air raksa', 'panas', 'A', 'Hubungan alat ukur dan besaran yang diukur: termometer mengukur suhu.', NULL),
(6, 'Menengah', 'Sinonim kata "KONSISTEN" adalah ...', 'berubah-ubah', 'terpisah', 'spontan', 'ajek', 'D', 'Dalam KBBI, "ajek" bermakna tetap, teratur, dan tidak berubah-ubah (konsisten).', NULL),
(6, 'Menengah', 'ARSITEK : DENAH = KOMPONIS : ___', 'panggung', 'partitur', 'orkestra', 'mikrofon', 'B', 'Arsitek membuat rancangan tertulis berupa denah; komponis membuat rancangan tertulis lagu berupa partitur.', NULL),
(6, 'Menengah', 'Antonim kata "EPILOG" adalah ...', 'dialog', 'monolog', 'prolog', 'katalog', 'C', '"Epilog" (bagian penutup) berlawanan dengan "prolog" (bagian pembuka).', NULL),
(6, 'Sulit',    'Sinonim kata "ANOMALI" adalah ...', 'penyimpangan', 'keseragaman', 'keseimbangan', 'keteraturan', 'A', '"Anomali" berarti ketidaknormalan atau penyimpangan dari kaidah umum.', NULL),
(6, 'Sulit',    'Antonim kata "SPORADIS" adalah ...', 'jarang', 'acak', 'terpisah', 'rutin', 'D', '"Sporadis" berarti terjadi kadang-kadang/tidak tentu, berlawanan dengan "rutin".', NULL),
(6, 'Sulit',    'KERTAS : POHON = BENANG : ___', 'jarum', 'kapas', 'mesin jahit', 'baju', 'B', 'Hubungan hasil olahan dan bahan baku asal: kertas dari pohon, benang dari kapas.', NULL),
(6, 'Sulit',    'Sinonim kata "RESIDU" adalah ...', 'intisari', 'tambahan', 'sisa', 'pelarut', 'C', '"Residu" bermakna ampas, endapan, atau sisa.', NULL),
(6, 'Sulit',    'HUKUM : HAKIM = PERTANDINGAN : ___', 'wasit', 'penonton', 'stadion', 'piala', 'A', 'Hakim memimpin dan menegakkan aturan hukum; wasit memimpin dan menegakkan aturan pertandingan.', NULL);

UPDATE topics t
SET t.total_questions = (
  SELECT COUNT(*) FROM questions q WHERE q.topic_id = t.id
)
WHERE t.id > 0;

DELIMITER $$

CREATE PROCEDURE sp_rollover_monthly_streaks(IN p_ref_date DATE)
BEGIN
  DECLARE v_date DATE;
  DECLARE v_current_month CHAR(7) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

  SET v_date = COALESCE(p_ref_date, CURDATE());
  SET v_current_month = DATE_FORMAT(v_date, '%Y-%m');

  DELETE FROM user_monthly_study_days
  WHERE id > 0 AND month_key < v_current_month;

  UPDATE users
  SET
    daily_streak = 0,
    streak_month = v_current_month,
    last_study_date = NULL
  WHERE id > 0 AND (streak_month IS NULL OR streak_month < v_current_month);
END $$

CREATE PROCEDURE sp_record_study_day(
  IN p_user_id INT,
  IN p_study_date DATE
)
BEGIN
  DECLARE v_date DATE;
  DECLARE v_month_key CHAR(7) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  DECLARE v_days_in_month INT;
  DECLARE v_day_count INT DEFAULT 0;
  DECLARE v_last_date DATE;
  DECLARE v_user_exists INT DEFAULT 0;
  DECLARE v_user_month CHAR(7) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

  SET v_date = COALESCE(p_study_date, CURDATE());
  SET v_month_key = DATE_FORMAT(v_date, '%Y-%m');
  SET v_days_in_month = DAY(LAST_DAY(v_date));

  CALL sp_rollover_monthly_streaks(v_date);

  SELECT COUNT(*), MAX(streak_month)
  INTO v_user_exists, v_user_month
  FROM users
  WHERE id = p_user_id;

  IF v_user_exists > 0 AND (v_user_month IS NULL OR v_month_key >= v_user_month) THEN
    INSERT INTO user_monthly_study_days (user_id, month_key, study_date, session_count)
    VALUES (p_user_id, v_month_key, v_date, 1)
    ON DUPLICATE KEY UPDATE
      session_count = session_count + 1,
      updated_at = CURRENT_TIMESTAMP;

    SELECT COUNT(*), MAX(study_date)
    INTO v_day_count, v_last_date
    FROM user_monthly_study_days
    WHERE user_id = p_user_id AND month_key = v_month_key;

    UPDATE users
    SET
      daily_streak = LEAST(COALESCE(v_day_count, 0), v_days_in_month),
      streak_month = v_month_key,
      last_study_date = v_last_date
    WHERE id = p_user_id;
  END IF;

  SELECT
    u.id AS user_id,
    COALESCE(u.streak_month, v_month_key) AS month_key,
    LEAST(COALESCE(u.daily_streak, 0), v_days_in_month) AS daily_streak,
    v_days_in_month AS days_in_month,
    DATE_FORMAT(u.last_study_date, '%Y-%m-%d') AS last_study_date
  FROM users u
  WHERE u.id = p_user_id;
END $$

CREATE PROCEDURE sp_get_monthly_streak(
  IN p_user_id INT,
  IN p_ref_date DATE
)
BEGIN
  DECLARE v_date DATE;
  DECLARE v_month_key CHAR(7) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  DECLARE v_days_in_month INT;
  DECLARE v_day_count INT DEFAULT 0;
  DECLARE v_last_date DATE;

  SET v_date = COALESCE(p_ref_date, CURDATE());
  SET v_month_key = DATE_FORMAT(v_date, '%Y-%m');
  SET v_days_in_month = DAY(LAST_DAY(v_date));

  CALL sp_rollover_monthly_streaks(v_date);

  SELECT COUNT(*), MAX(study_date)
  INTO v_day_count, v_last_date
  FROM user_monthly_study_days
  WHERE user_id = p_user_id AND month_key = v_month_key;

  IF v_day_count > 0 THEN
    UPDATE users
    SET
      daily_streak = LEAST(v_day_count, v_days_in_month),
      streak_month = v_month_key,
      last_study_date = v_last_date
    WHERE id = p_user_id;
  END IF;

  SELECT
    u.id AS user_id,
    COALESCE(u.streak_month, v_month_key) AS month_key,
    LEAST(COALESCE(u.daily_streak, 0), v_days_in_month) AS daily_streak,
    v_days_in_month AS days_in_month,
    DATE_FORMAT(u.last_study_date, '%Y-%m-%d') AS last_study_date
  FROM users u
  WHERE u.id = p_user_id;
END $$

CREATE PROCEDURE sp_get_ai_study_coach(
  IN p_user_id INT,
  IN p_session_limit INT
)
BEGIN
  DECLARE v_limit INT DEFAULT 5;
  DECLARE v_sessions_analyzed INT DEFAULT 0;
  DECLARE v_topic_id INT DEFAULT NULL;
  DECLARE v_topic_title VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL;
  DECLARE v_category_name VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL;
  DECLARE v_db_difficulty VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT 'Menengah';
  DECLARE v_ui_difficulty VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT 'Menengah';
  DECLARE v_track VARCHAR(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT 'TOEFL';
  DECLARE v_avg_score DECIMAL(5,1) DEFAULT 0.0;
  DECLARE v_overall_avg DECIMAL(5,1) DEFAULT 0.0;
  DECLARE v_score_label VARCHAR(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT '0';
  DECLARE v_topic_attempts INT DEFAULT 0;
  DECLARE v_total_correct INT DEFAULT 0;
  DECLARE v_total_wrong INT DEFAULT 0;
  DECLARE v_reason VARCHAR(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT '';
  DECLARE v_action_text VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT '';

  SET v_limit = GREATEST(3, LEAST(COALESCE(p_session_limit, 5), 5));

  SELECT
    COUNT(*),
    COALESCE(ROUND(AVG(r.score), 1), 0.0)
  INTO
    v_sessions_analyzed,
    v_overall_avg
  FROM (
    SELECT ts.score
    FROM tryout_sessions ts
    WHERE ts.user_id = p_user_id
    ORDER BY ts.completed_at DESC, ts.id DESC
    LIMIT v_limit
  ) AS r;

  IF v_sessions_analyzed > 0 THEN
    SELECT
      r.topic_id,
      t.title,
      ec.name,
      t.difficulty,
      ROUND(AVG(r.score), 1),
      COUNT(*),
      COALESCE(SUM(r.correct_count), 0),
      COALESCE(SUM(r.wrong_count), 0)
    INTO
      v_topic_id,
      v_topic_title,
      v_category_name,
      v_db_difficulty,
      v_avg_score,
      v_topic_attempts,
      v_total_correct,
      v_total_wrong
    FROM (
      SELECT ts.id, ts.topic_id, ts.score, ts.correct_count, ts.wrong_count, ts.completed_at
      FROM tryout_sessions ts
      WHERE ts.user_id = p_user_id
      ORDER BY ts.completed_at DESC, ts.id DESC
      LIMIT v_limit
    ) AS r
    INNER JOIN topics t ON t.id = r.topic_id
    INNER JOIN exam_categories ec ON ec.id = t.category_id
    GROUP BY r.topic_id, t.title, ec.name, t.difficulty
    ORDER BY AVG(r.score) ASC, COALESCE(SUM(r.wrong_count), 0) DESC, MAX(r.completed_at) DESC
    LIMIT 1;

    SET v_track = IF(LOWER(COALESCE(v_category_name, '')) LIKE '%toefl%', 'TOEFL', 'Psikotes Kerja');
    SET v_score_label = IF(
      v_avg_score = FLOOR(v_avg_score),
      CAST(FLOOR(v_avg_score) AS CHAR),
      CAST(v_avg_score AS CHAR)
    );

    IF v_avg_score < 60 THEN
      SET v_ui_difficulty = 'Mudah';
      SET v_action_text = CONCAT('Ulangi fondasi ', v_topic_title, ' di level Mudah (10 soal adaptif).');
    ELSEIF v_avg_score < 82 THEN
      SET v_ui_difficulty = 'Menengah';
      SET v_action_text = CONCAT('Latih ', v_topic_title, ' level Menengah untuk menutup ', v_total_wrong, ' kesalahan terakhir.');
    ELSE
      SET v_ui_difficulty = 'Sulit';
      SET v_action_text = CONCAT('Skor ', v_topic_title, ' sudah kuat! Lanjut ke tantangan level Sulit.');
    END IF;

    SET v_reason = CONCAT(
      'Dari ', v_sessions_analyzed,
      ' sesi terakhir, topik ', v_topic_title,
      ' memiliki rata-rata terendah ', v_score_label,
      '% (', v_total_correct, ' benar, ', v_total_wrong, ' salah).'
    );
  ELSE
    SELECT
      t.id,
      t.title,
      ec.name,
      t.difficulty
    INTO
      v_topic_id,
      v_topic_title,
      v_category_name,
      v_db_difficulty
    FROM topics t
    INNER JOIN exam_categories ec ON ec.id = t.category_id
    ORDER BY t.id ASC
    LIMIT 1;

    SET v_topic_title = COALESCE(v_topic_title, 'Structure');
    SET v_track = IF(LOWER(COALESCE(v_category_name, '')) LIKE '%toefl%', 'TOEFL', 'Psikotes Kerja');
    SET v_ui_difficulty = IF(v_db_difficulty = 'Dasar', 'Mudah', COALESCE(v_db_difficulty, 'Menengah'));
    SET v_avg_score = 0.0;
    SET v_overall_avg = 0.0;
    SET v_reason = 'Belum ada histori tryout tersimpan. Mulai sesi diagnostik pertama untuk memetakan topik prioritasmu.';
    SET v_action_text = CONCAT('Mulai 10 soal ', v_topic_title, ' level ', v_ui_difficulty, ' agar AI dapat menyesuaikan fokus belajar.');
  END IF;

  IF v_topic_id IS NOT NULL AND EXISTS (SELECT 1 FROM users WHERE id = p_user_id) THEN
    INSERT INTO ai_coach_recommendations (
      user_id,
      priority_topic_id,
      priority_topic_title,
      priority_track,
      priority_difficulty,
      sessions_analyzed,
      avg_score,
      overall_avg_score,
      total_correct,
      total_wrong,
      reason_text,
      action_text,
      generated_at
    )
    VALUES (
      p_user_id,
      v_topic_id,
      v_topic_title,
      v_track,
      v_ui_difficulty,
      v_sessions_analyzed,
      v_avg_score,
      v_overall_avg,
      v_total_correct,
      v_total_wrong,
      v_reason,
      v_action_text,
      CURRENT_TIMESTAMP
    )
    ON DUPLICATE KEY UPDATE
      priority_topic_id = VALUES(priority_topic_id),
      priority_topic_title = VALUES(priority_topic_title),
      priority_track = VALUES(priority_track),
      priority_difficulty = VALUES(priority_difficulty),
      sessions_analyzed = VALUES(sessions_analyzed),
      avg_score = VALUES(avg_score),
      overall_avg_score = VALUES(overall_avg_score),
      total_correct = VALUES(total_correct),
      total_wrong = VALUES(total_wrong),
      reason_text = VALUES(reason_text),
      action_text = VALUES(action_text),
      generated_at = CURRENT_TIMESTAMP;
  END IF;

  SELECT
    p_user_id AS user_id,
    v_sessions_analyzed AS sessions_analyzed,
    v_overall_avg AS overall_avg_score,
    v_topic_id AS priority_topic_id,
    v_topic_title AS priority_topic_title,
    v_track AS priority_track,
    v_ui_difficulty AS priority_difficulty,
    v_avg_score AS priority_avg_score,
    v_topic_attempts AS topic_attempts,
    v_total_correct AS total_correct,
    v_total_wrong AS total_wrong,
    v_reason AS reason_text,
    v_action_text AS action_text;
END $$

CREATE PROCEDURE sp_get_ai_coach_recent_sessions(
  IN p_user_id INT,
  IN p_session_limit INT
)
BEGIN
  DECLARE v_limit INT DEFAULT 5;
  SET v_limit = GREATEST(3, LEAST(COALESCE(p_session_limit, 5), 5));

  SELECT
    ts.id AS session_id,
    ts.topic_id,
    t.title AS topic_title,
    IF(LOWER(ec.name) LIKE '%toefl%', 'TOEFL', 'Psikotes Kerja') AS track,
    IF(t.difficulty = 'Dasar', 'Mudah', t.difficulty) AS difficulty,
    ROUND(ts.score, 1) AS score,
    ts.correct_count,
    ts.wrong_count,
    ts.duration_seconds,
    ts.is_remedial_ai,
    DATE_FORMAT(ts.completed_at, '%Y-%m-%d %H:%i:%s') AS completed_at
  FROM tryout_sessions ts
  INNER JOIN topics t ON t.id = ts.topic_id
  INNER JOIN exam_categories ec ON ec.id = t.category_id
  WHERE ts.user_id = p_user_id
  ORDER BY ts.completed_at DESC, ts.id DESC
  LIMIT v_limit;
END $$

CREATE EVENT evt_daily_monthly_streak_rollover
ON SCHEDULE EVERY 1 DAY
  STARTS (TIMESTAMP(CURRENT_DATE, '00:00:05') + INTERVAL 1 DAY)
DO
BEGIN
  CALL sp_rollover_monthly_streaks(CURDATE());
END $$

DELIMITER ;