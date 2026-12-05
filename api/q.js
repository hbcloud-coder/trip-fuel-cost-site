// Scan endpoint: GET /q/<slug>  ->  records the scan, then redirects.
// QR codes point here, so every scan is counted before the visitor
// lands on the real destination.

const crypto = require('crypto');
const { command, pipeline, keys, SLUG_RE } = require('./_lib/store');

const MAX_RECENT_SCANS = 1000;

function deviceType(ua) {
  if (/iPad|Tablet/i.test(ua)) return 'tablet';
  if (/iPhone|Android.*Mobile|Mobile/i.test(ua)) return 'mobile';
  if (/bot|crawl|spider|preview/i.test(ua)) return 'bot';
  return 'desktop';
}

function osName(ua) {
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Android/i.test(ua)) return 'Android';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Mac OS X/i.test(ua)) return 'macOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Other';
}

function header(req, name) {
  const v = req.headers[name];
  if (!v) return '';
  try { return decodeURIComponent(Array.isArray(v) ? v[0] : v); } catch { return String(v); }
}

module.exports = async (req, res) => {
  const slug = String(req.query.code || '');
  if (!SLUG_RE.test(slug)) {
    res.status(404).send('QR code not found');
    return;
  }

  let url;
  try {
    url = await command('HGET', keys.code(slug), 'url');
  } catch (err) {
    console.error(err);
    res.status(500).send('Temporarily unavailable');
    return;
  }
  if (!url) {
    res.status(404).send('QR code not found');
    return;
  }

  const ua = header(req, 'user-agent');
  const ip = (header(req, 'x-forwarded-for').split(',')[0] || '').trim();
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  // Unique visitors are counted with a one-way hash; raw IPs are never stored.
  const visitor = crypto.createHash('sha256').update(`${slug}|${ip}|${ua}`).digest('hex').slice(0, 16);

  const scan = {
    t: now.toISOString(),
    country: header(req, 'x-vercel-ip-country'),
    region: header(req, 'x-vercel-ip-country-region'),
    city: header(req, 'x-vercel-ip-city'),
    device: deviceType(ua),
    os: osName(ua),
    ref: header(req, 'referer').slice(0, 200),
  };

  try {
    await pipeline([
      ['HINCRBY', keys.code(slug), 'scans', 1],
      ['HSET', keys.code(slug), 'lastScan', scan.t],
      ['HINCRBY', keys.daily(slug), day, 1],
      ['PFADD', keys.uniques(slug), visitor],
      ['LPUSH', keys.scans(slug), JSON.stringify(scan)],
      ['LTRIM', keys.scans(slug), 0, MAX_RECENT_SCANS - 1],
    ]);
  } catch (err) {
    // Never block the visitor because tracking failed.
    console.error('scan tracking failed', err);
  }

  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.redirect(302, url);
};
