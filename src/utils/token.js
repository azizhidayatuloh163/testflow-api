const crypto = require('node:crypto');
const os = require('node:os');
const env = require('../config/env');

const TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
let warnedMissingSecret = false;

function getTokenSecret() {
  const configured = process.env.AUTH_TOKEN_SECRET;
  if (configured && configured.trim().length >= 16) {
    return configured.trim();
  }

  if (env.nodeEnv === 'production') {
    throw new Error('AUTH SECRET REQUIRED!');
  }

  if (!warnedMissingSecret) {
    warnedMissingSecret = true;
    console.warn(
      'Error'
    );
  }
  return crypto
    .createHash('sha256')
    .update(`testflow-dev:${os.hostname()}:${process.cwd()}`)
    .digest('hex');
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

function base64UrlDecode(input) {
  const normalized = input.replaceAll('-', '+').replaceAll('_', '/');
  const padding = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padding), 'base64');
}

function signAuthToken({ userId, firebaseUid, tokenVersion = 0 }) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: Number(userId),
      uid: firebaseUid,
      tv: Number(tokenVersion),
      iat: now,
      exp: now + TOKEN_TTL_SECONDS,
    })
  );
  const signingInput = `${header}.${payload}`;
  const signature = crypto
    .createHmac('sha256', getTokenSecret())
    .update(signingInput)
    .digest();

  return `${signingInput}.${base64UrlEncode(signature)}`;
}

function isLocalSessionToken(token) {
  if (typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8'));
    return header?.alg === 'HS256' && header?.typ === 'JWT';
  } catch {
    return false;
  }
}

function verifyAuthToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  let header;
  try {
    header = JSON.parse(base64UrlDecode(headerB64).toString('utf8'));
  } catch {
    return null;
  }
  if (header?.alg !== 'HS256' || header?.typ !== 'JWT') return null;

  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = crypto
    .createHmac('sha256', getTokenSecret())
    .update(signingInput)
    .digest();
  const actualSig = base64UrlDecode(sigB64);

  if (expectedSig.length !== actualSig.length) return null;
  if (!crypto.timingSafeEqual(expectedSig, actualSig)) return null;

  let payload;
  try {
    payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));
  } catch {
    return null;
  }

  const now = Math.floor(Date.now() / 1000);
  if (
    !Number.isInteger(payload?.sub) ||
    payload.sub <= 0 ||
    !Number.isInteger(payload?.tv) ||
    typeof payload?.exp !== 'number' ||
    payload.exp <= now
  ) {
    return null;
  }

  return payload;
}

module.exports = { signAuthToken, verifyAuthToken, isLocalSessionToken };
