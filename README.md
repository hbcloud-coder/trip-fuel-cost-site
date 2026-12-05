# trip-fuel-cost-site

Static site for the Trip Fuel Cost extension, plus a small QR code tracker.

## QR codes with scan tracking

- Dashboard: `/qr` lets you create codes, download them as PNG or SVG, and see the stats.
- Each QR code holds a short link, `/q/<code>`. A scan records the time, the country/region/city
  (from Vercel's IP geolocation headers), the device type and the OS, then redirects to the destination.
  Raw IP addresses are not stored. Unique devices are counted from a one-way hash.
- You can change a code's destination later without reprinting the QR code.

### One-time setup in Vercel

1. **Storage**: in the Vercel project, open *Storage*, then *Create Database*, then **Upstash for Redis**
   (the free tier is enough). Connect it to this project. This sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
   (`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` from a direct Upstash account also work.)
2. **Admin password**: under *Settings*, then *Environment Variables*, add `QR_ADMIN_TOKEN` with a long random value.
   You enter this value on the `/qr` page to sign in.
3. Redeploy.

### API

All requests need the header `Authorization: Bearer $QR_ADMIN_TOKEN`.

| Method | Path | |
|---|---|---|
| GET | `/api/codes` | list codes with totals |
| GET | `/api/codes?slug=abc` | one code with daily counts and the latest 200 scans |
| POST | `/api/codes` | `{ "url": "...", "label": "...", "slug": "optional" }`. Add `"update": true` to change an existing code |
| DELETE | `/api/codes?slug=abc` | delete a code and its history |
