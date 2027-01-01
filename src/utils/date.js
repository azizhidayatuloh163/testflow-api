const APP_TIMEZONE = process.env.APP_TIMEZONE || 'Asia/Jakarta';
const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const NAIVE_DATETIME_REGEX = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?$/;

function getTimeZoneParts(date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  const parts = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }
  if (parts.hour === '24') parts.hour = '00';
  return parts;
}

function formatDateKey(date = new Date()) {
  const p = getTimeZoneParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

function formatMySqlDateTime(date = new Date()) {
  const p = getTimeZoneParts(date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

function getServerTodayKey() {
  return formatDateKey(new Date());
}

function getServerNowDateTime() {
  return formatMySqlDateTime(new Date());
}

function isValidDateKey(value) {
  if (typeof value !== 'string' || !DATE_KEY_REGEX.test(value.trim())) {
    return false;
  }
  const [year, month, day] = value.trim().split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

function toMySqlDateTime(raw) {
  const nowStr = getServerNowDateTime();
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return nowStr;
  }

  const value = String(raw).trim();
  const naiveMatch = NAIVE_DATETIME_REGEX.exec(value);
  if (naiveMatch) {
    const [, datePart, hmPart, secPart] = naiveMatch;
    if (!isValidDateKey(datePart)) return nowStr;
    const [hh, mm] = hmPart.split(':').map(Number);
    const ss = Number(secPart ?? '00');
    if (hh > 23 || mm > 59 || ss > 59) return nowStr;
    const candidate = `${datePart} ${hmPart}:${String(ss).padStart(2, '0')}`;
    return candidate > nowStr ? nowStr : candidate;
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return nowStr;
  }
  const clamped = new Date(Math.min(parsed.getTime(), Date.now()));
  return formatMySqlDateTime(clamped);
}

module.exports = {
  APP_TIMEZONE,
  getServerTodayKey,
  getServerNowDateTime,
  isValidDateKey,
  toMySqlDateTime,
};
