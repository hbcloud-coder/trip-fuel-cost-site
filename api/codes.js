// Admin API for QR codes. Every request needs
//   Authorization: Bearer <QR_ADMIN_TOKEN>
//
// GET    /api/codes              list codes with scan totals
// GET    /api/codes?slug=abc     one code with daily counts and recent scans
// POST   /api/codes              create/update { slug?, url, label? }
// DELETE /api/codes?slug=abc     delete a code and its stats

const crypto = require('crypto');
const { configured, command, pipeline, toObject, keys, SLUG_RE, isAuthorized } = require('./_lib/store');

function randomSlug() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(7);
  let s = '';
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return s;
}

function validUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  return {};
}

async function listCodes() {
  const slugs = (await command('SMEMBERS', keys.codes)) || [];
  if (!slugs.length) return [];
  const results = await pipeline(slugs.flatMap((s) => [['HGETALL', keys.code(s)], ['PFCOUNT', keys.uniques(s)]]));
  const codes = slugs.map((slug, i) => {
    const h = toObject(results[i * 2]);
    return {
      slug,
      url: h.url,
      label: h.label || '',
      created: h.created,
      scans: Number(h.scans || 0),
      uniques: Number(results[i * 2 + 1] || 0),
      lastScan: h.lastScan || null,
    };
  });
  return codes.filter((c) => c.url).sort((a, b) => (b.created || '').localeCompare(a.created || ''));
}

async function getCode(slug) {
  const [hash, uniques, daily, scans] = await pipeline([
    ['HGETALL', keys.code(slug)],
    ['PFCOUNT', keys.uniques(slug)],
    ['HGETALL', keys.daily(slug)],
    ['LRANGE', keys.scans(slug), 0, 199],
  ]);
  const h = toObject(hash);
  if (!h.url) return null;
  return {
    slug,
    url: h.url,
    label: h.label || '',
    created: h.created,
    scans: Number(h.scans || 0),
    uniques: Number(uniques || 0),
    lastScan: h.lastScan || null,
    daily: Object.fromEntries(Object.entries(toObject(daily)).map(([d, n]) => [d, Number(n)])),
    recent: (scans || []).map((s) => { try { return JSON.parse(s); } catch { return null; } }).filter(Boolean),
  };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  if (!process.env.QR_ADMIN_TOKEN) {
    res.status(500).json({ error: 'QR_ADMIN_TOKEN is not set on the server' });
    return;
  }
  if (!isAuthorized(req)) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  if (!configured()) {
    res.status(500).json({ error: 'Redis is not configured (set KV_REST_API_URL and KV_REST_API_TOKEN)' });
    return;
  }

  try {
    const slugParam = req.query.slug ? String(req.query.slug) : '';

    if (req.method === 'GET') {
      if (slugParam) {
        const code = await getCode(slugParam);
        if (!code) return res.status(404).json({ error: 'Not found' });
        return res.status(200).json(code);
      }
      return res.status(200).json({ codes: await listCodes() });
    }

    if (req.method === 'POST') {
      const body = await readBody(req);
      const url = String(body.url || '').trim();
      const label = String(body.label || '').trim().slice(0, 120);
      const slug = String(body.slug || '').trim() || randomSlug();
      if (!validUrl(url)) return res.status(400).json({ error: 'Destination must be an http(s) URL' });
      if (!SLUG_RE.test(slug)) return res.status(400).json({ error: 'Short code may only use letters, numbers, - and _' });

      const existing = await command('HGET', keys.code(slug), 'created');
      if (existing && !body.update) {
        return res.status(409).json({ error: `Short code "${slug}" is already in use` });
      }
      await pipeline([
        ['HSET', keys.code(slug), 'url', url, 'label', label, 'created', existing || new Date().toISOString()],
        ['SADD', keys.codes, slug],
      ]);
      return res.status(existing ? 200 : 201).json(await getCode(slug));
    }

    if (req.method === 'DELETE') {
      if (!SLUG_RE.test(slugParam)) return res.status(400).json({ error: 'Missing slug' });
      await pipeline([
        ['SREM', keys.codes, slugParam],
        ['DEL', keys.code(slugParam), keys.daily(slugParam), keys.uniques(slugParam), keys.scans(slugParam)],
      ]);
      return res.status(204).end();
    }

    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
};
