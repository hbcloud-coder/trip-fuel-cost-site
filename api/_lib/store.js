// Minimal Upstash Redis REST client (no npm dependencies).
// Works with either the Vercel "Upstash for Redis" marketplace integration
// (KV_REST_API_URL / KV_REST_API_TOKEN) or a direct Upstash database
// (UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN).

const crypto = require('crypto');

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

function configured() {
  return Boolean(REDIS_URL && REDIS_TOKEN);
}

async function pipeline(commands) {
  if (!configured()) throw new Error('Redis is not configured (set KV_REST_API_URL and KV_REST_API_TOKEN)');
  const res = await fetch(`${REDIS_URL.replace(/\/$/, '')}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  });
  if (!res.ok) throw new Error(`Redis error ${res.status}: ${await res.text()}`);
  const results = await res.json();
  return results.map((r) => {
    if (r.error) throw new Error(`Redis error: ${r.error}`);
    return r.result;
  });
}

async function command(...args) {
  const [result] = await pipeline([args]);
  return result;
}

// Upstash returns HGETALL as a flat [k1, v1, k2, v2, ...] array.
function toObject(flat) {
  const obj = {};
  if (!Array.isArray(flat)) return obj;
  for (let i = 0; i < flat.length; i += 2) obj[flat[i]] = flat[i + 1];
  return obj;
}

const keys = {
  codes: 'qr:codes',
  code: (slug) => `qr:code:${slug}`,
  daily: (slug) => `qr:daily:${slug}`,
  uniques: (slug) => `qr:uniq:${slug}`,
  scans: (slug) => `qr:scans:${slug}`,
};

const SLUG_RE = /^[A-Za-z0-9_-]{1,64}$/;

function isAuthorized(req) {
  const expected = process.env.QR_ADMIN_TOKEN;
  if (!expected) return false;
  const header = req.headers.authorization || '';
  const given = header.startsWith('Bearer ') ? header.slice(7) : '';
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

module.exports = { configured, pipeline, command, toObject, keys, SLUG_RE, isAuthorized };
