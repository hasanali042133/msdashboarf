import express from 'express';
import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { demoCalls, demoDetail, demoAudio } from './lib/demo.js';
import * as a365 from './lib/analytics365.js';
import { parseLocal } from './lib/tz.js';

const LIVE = a365.isConfigured;
const TZ = a365.timeZone;
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
app.disable('x-powered-by');

// ---------- optional basic-auth protection ----------
const { DASHBOARD_USER = 'admin', DASHBOARD_PASSWORD } = process.env;
const safeEqual = (a, b) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
if (DASHBOARD_PASSWORD) {
  app.use((req, res, next) => {
    const [scheme, encoded] = (req.headers.authorization || '').split(' ');
    if (scheme === 'Basic' && encoded) {
      const [user, ...rest] = Buffer.from(encoded, 'base64').toString().split(':');
      if (safeEqual(user, DASHBOARD_USER) && safeEqual(rest.join(':'), DASHBOARD_PASSWORD)) return next();
    }
    res.set('WWW-Authenticate', 'Basic realm="Call Recordings Dashboard"').status(401).send('Authentication required');
  });
}

app.use(express.static(path.join(__dirname, 'public')));

// ---------- API ----------
const DAY = /^\d{4}-\d{2}-\d{2}$/;
function parseRange(q) {
  const { from, to } = q;
  if (!DAY.test(from || '') || !DAY.test(to || '') || from > to) {
    throw Object.assign(new Error('Invalid date range (expected from/to as YYYY-MM-DD).'), { status: 400 });
  }
  if ((new Date(to) - new Date(from)) / 86400_000 > 92) {
    throw Object.assign(new Error('Date range cannot be longer than 3 months.'), { status: 400 });
  }
  return { from, to };
}

app.get('/api/status', (req, res) => {
  res.json({ mode: LIVE ? 'live' : 'demo', timeZone: TZ });
});

const cache = new Map();
app.get('/api/calls', async (req, res, next) => {
  try {
    const { from, to } = parseRange(req.query);
    if (!LIVE) {
      return res.json(demoCalls(parseLocal(`${from} 00:00:00`, TZ).toISOString(), parseLocal(`${to} 23:59:59`, TZ).toISOString()));
    }
    const key = `${from}|${to}`;
    const hit = cache.get(key);
    if (hit && !req.query.refresh && Date.now() - hit.at < 2 * 60_000) return res.json(hit.data);
    const data = await a365.loadCalls(from, to);
    cache.set(key, { at: Date.now(), data });
    if (cache.size > 20) cache.delete(cache.keys().next().value);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

app.get('/api/calls/:id/detail', (req, res) => {
  res.json(LIVE ? { sessions: [] } : demoDetail(req.params.id));
});

function sendBufferWithRange(req, res, buf, type) {
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'private, max-age=600');
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (!m || (!m[1] && !m[2])) return res.setHeader('Content-Length', buf.length), res.end(buf);
  const start = m[1] ? Number(m[1]) : Math.max(0, buf.length - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
  if (start >= buf.length || start > end) return res.status(416).setHeader('Content-Range', `bytes */${buf.length}`), res.end();
  res.status(206).setHeader('Content-Range', `bytes ${start}-${end}/${buf.length}`);
  res.setHeader('Content-Length', end - start + 1);
  res.end(buf.subarray(start, end + 1));
}

app.get('/api/recordings/:id/stream', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!LIVE) {
      if (req.query.download) res.setHeader('Content-Disposition', `attachment; filename="demo-${id.replace(/[^\w-]/g, '_')}.wav"`);
      return sendBufferWithRange(req, res, demoAudio(), 'audio/wav');
    }
    // Only serve recordings that appeared in a call list this server returned.
    const meta = a365.knownRecordings.get(id);
    if (!/^\d+$/.test(id) || !meta) return res.status(404).json({ error: 'Recording not found. Refresh the call list and try again.' });
    const buf = await a365.getRecordingAudio(id);
    if (req.query.download) res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(meta.name)}`);
    sendBufferWithRange(req, res, buf, 'audio/wav');
  } catch (err) {
    next(err);
  }
});

app.use((err, req, res, _next) => {
  const status = err.status && err.status < 600 ? err.status : 500;
  if (status >= 500) console.error(err);
  if (!res.headersSent) res.status(status).json({ error: err.message || 'Server error' });
});

app.listen(PORT, HOST, () => {
  console.log(`\n  Call Recordings Dashboard  →  http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`  Mode: ${LIVE ? 'LIVE (Analytics 365)' : 'DEMO (sample data — set ANALYTICS365_BASE_URL and ANALYTICS365_API_KEY in .env)'}`);
  console.log(`  Time zone: ${TZ}`);
  if (!DASHBOARD_PASSWORD && HOST !== '127.0.0.1' && HOST !== 'localhost') {
    console.warn('  WARNING: dashboard is reachable from the network without a password. Set DASHBOARD_PASSWORD in .env.');
  }
  console.log('');
});
