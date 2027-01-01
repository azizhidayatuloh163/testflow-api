const os = require('node:os');
const dns = require('node:dns').promises;
const { BlockList, isIP } = require('node:net');
const env = require('./env');

const NETWORK_CACHE_TTL_MS = 30_000;
const NETWORK_REFRESH_COOLDOWN_MS = 5_000;
const DNS_CACHE_TTL_MS = 60_000;
const DNS_LOOKUP_TIMEOUT_MS = 1_500;
const MAX_DNS_CACHE_SIZE = 100;

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

let networkState = {
  blockList: null,
  builtAt: 0,
};

const dnsCache = new Map();

function normalizeOrigin(rawOrigin) {
  if (typeof rawOrigin !== 'string' || !rawOrigin.trim()) return null;
  try {
    const parsed = new URL(rawOrigin.trim());
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) return null;
    if (parsed.username || parsed.password) return null;

    const hostname =
      parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']')
        ? parsed.hostname.slice(1, -1)
        : parsed.hostname;

    return { origin: parsed.origin, hostname };
  } catch {
    return null;
  }
}

const allowedOriginSet = new Set(
  env.allowedOrigins
    .map((entry) => normalizeOrigin(entry)?.origin)
    .filter(Boolean)
);

function buildActiveNetworkBlockList() {
  const blockList = new BlockList();
  const interfaces = os.networkInterfaces();

  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;

    for (const entry of entries) {
      if (!entry.cidr) continue;

      const family =
        entry.family === 'IPv4' || entry.family === 4
          ? 'ipv4'
          : entry.family === 'IPv6' || entry.family === 6
            ? 'ipv6'
            : null;
      if (!family) continue;

      const slashIndex = entry.cidr.lastIndexOf('/');
      if (slashIndex === -1) continue;

      const network = entry.cidr.slice(0, slashIndex);
      const prefix = Number(entry.cidr.slice(slashIndex + 1));
      const maxPrefix = family === 'ipv4' ? 32 : 128;
      const minNonInternalPrefix = family === 'ipv4' ? 8 : 48;

      if (!Number.isInteger(prefix) || prefix <= 0 || prefix > maxPrefix) continue;
      if (!entry.internal && prefix < minNonInternalPrefix) continue;

      try {
        blockList.addSubnet(network, prefix, family);
      } catch {
      }
    }
  }

  networkState = { blockList, builtAt: Date.now() };
  return blockList;
}

function getNetworkBlockList({ forceRefresh = false } = {}) {
  const now = Date.now();
  const isExpired = now - networkState.builtAt > NETWORK_CACHE_TTL_MS;

  if (!networkState.blockList || forceRefresh || isExpired) {
    return buildActiveNetworkBlockList();
  }
  return networkState.blockList;
}

function lookupWithTimeout(hostname, timeoutMs) {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('DNS lookup timeout')), timeoutMs);
    timer.unref?.();
  });

  return Promise.race([
    dns.lookup(hostname, { all: true, verbatim: true }),
    timeoutPromise,
  ]).finally(() => clearTimeout(timer));
}

async function resolveAddresses(hostname) {
  const ipVersion = isIP(hostname);
  if (ipVersion === 4 || ipVersion === 6) {
    return [{ address: hostname, family: ipVersion }];
  }

  const now = Date.now();
  const cached = dnsCache.get(hostname);
  if (cached && now < cached.expiresAt) {
    return cached.records;
  }

  let records = [];
  try {
    records = await lookupWithTimeout(hostname, DNS_LOOKUP_TIMEOUT_MS);
  } catch {
    records = [];
  }

  if (dnsCache.size >= MAX_DNS_CACHE_SIZE) {
    const oldestKey = dnsCache.keys().next().value;
    if (oldestKey !== undefined) dnsCache.delete(oldestKey);
  }
  dnsCache.set(hostname, { records, expiresAt: now + DNS_CACHE_TTL_MS });

  return records;
}

function allAddressesInBlockList(records, blockList) {
  if (!Array.isArray(records) || records.length === 0) return false;

  return records.every(({ address, family }) => {
    const type = family === 4 ? 'ipv4' : family === 6 ? 'ipv6' : null;
    if (!type) return false;
    try {
      return blockList.check(address, type);
    } catch {
      return false;
    }
  });
}

async function isSameHostNetwork(hostname) {
  const records = await resolveAddresses(hostname);
  if (records.length === 0) return false;

  const blockList = getNetworkBlockList();
  if (allAddressesInBlockList(records, blockList)) return true;

  if (Date.now() - networkState.builtAt > NETWORK_REFRESH_COOLDOWN_MS) {
    const refreshed = getNetworkBlockList({ forceRefresh: true });
    return allAddressesInBlockList(records, refreshed);
  }

  return false;
}

async function isOriginAllowed(rawOrigin) {
  if (!rawOrigin) return true;

  const parsed = normalizeOrigin(rawOrigin);
  if (!parsed) return false;

  if (allowedOriginSet.has(parsed.origin)) return true;

  if (env.nodeEnv === 'production') return false;

  return isSameHostNetwork(parsed.hostname);
}

const corsOptions = {
  origin(origin, callback) {
    isOriginAllowed(origin)
      .then((allowed) => {
        if (allowed) return callback(null, true);
        const err = new Error(`Origin is not allowed by CORS: ${origin}`);
        err.status = 403;
        return callback(err);
      })
      .catch(callback);
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  optionsSuccessStatus: 204,
  maxAge: 600,
};

module.exports = { corsOptions, isOriginAllowed };
