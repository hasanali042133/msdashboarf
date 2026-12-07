// Analytics 365 (TollRing Voice AI) API connector.
import { toIana, parseLocal } from './tz.js';
import { isZip, unzip } from './zip.js';

const BASE = (process.env.ANALYTICS365_BASE_URL || '').trim().replace(/\/+$/, '');
const KEY = (process.env.ANALYTICS365_API_KEY || '').trim().replace(/^Bearer\s+/i, '');

export const isConfigured = Boolean(BASE && KEY);

function tokenClaims() {
  try {
    return JSON.parse(Buffer.from(KEY.split('.')[1], 'base64url').toString());
  } catch {
    return {};
  }
}

/** Analytics 365 returns and expects times in the account's time zone (from the token, or ANALYTICS365_TIMEZONE). */
export const timeZone = toIana(process.env.ANALYTICS365_TIMEZONE) || toIana(tokenClaims().TimeZoneIdentifier) || 'America/New_York';

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function api(path, init = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(BASE + path, { ...init, headers: { Authorization: `Bearer ${KEY}`, Accept: 'application/json', ...init.headers } });
    if ((res.status === 429 || res.status >= 502) && attempt < 3) {
      await new Promise((r) => setTimeout(r, (Number(res.headers.get('retry-after')) || 2 ** attempt) * 1000));
      continue;
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const msg = body.error || body.Error || res.statusText;
      if (res.status === 401) throw new ApiError(401, `Analytics 365 rejected the API key (${msg}). Check ANALYTICS365_API_KEY in .env.`);
      throw new ApiError(res.status, `Analytics 365: ${msg}`);
    }
    return res;
  }
}

// ---------- mapping ----------
const isPhone = (p) => p && !String(p.phoneNo || p.email || '').includes('@');

function party(p) {
  if (!p) return { name: 'Unknown', detail: '', kind: 'unknown' };
  const name = `${p.firstName || ''} ${p.lastName || ''}`.trim();
  const phone = isPhone(p);
  const contact = phone ? p.phoneNo : p.email || p.phoneNo;
  return {
    id: `a365:${p.id}`,
    name: name || contact || 'Unknown',
    detail: name ? contact || '' : phone ? 'Phone number' : '',
    kind: phone ? 'phone' : 'user',
  };
}

function safeName(s) {
  return String(s).replace(/[^\p{L}\p{N} +._-]/gu, '').trim().slice(0, 60);
}

function mapCall(c) {
  const first = party(c.firstParty);
  const others = (c.secondParties || []).map(party);
  const inbound = /receiv|incoming|inbound/i.test(c.callDirection || '');
  const from = inbound ? others[0] || { name: 'Unknown', detail: '', kind: 'unknown' } : first;
  const to = inbound ? [first, ...others.slice(1)] : others.length ? others : [{ name: 'Unknown', detail: '', kind: 'unknown' }];
  const start = parseLocal(c.callTime, timeZone);
  const dur = Number(c.callDuration) || 0;
  const mode = c.callMode || '';
  const type = /pstn/i.test(mode) ? 'pstn' : /meeting/i.test(mode) || others.length > 1 ? 'groupCall' : 'peerToPeer';

  const stamp = (c.callTime || '').slice(0, 16).replace(/[: ]/g, (ch) => (ch === ' ' ? '_' : ''));
  const recordings = (c.recordings || []).map((r, i) => {
    const name = `${stamp} ${safeName(from.name)} to ${safeName(to[0]?.name)}${c.recordings.length > 1 ? ` (${i + 1})` : ''}.wav`;
    return {
      id: String(r.id),
      name,
      size: r.recordingSizeInBytes || 0,
      durationMs: (r.recordingDurationInSeconds || 0) * 1000,
      mimeType: 'audio/wav',
      transcribed: Boolean(r.isTranscribed),
    };
  });

  return {
    id: String(c.platformCallDetailId || c.id),
    source: 'analytics365',
    type,
    direction: inbound ? 'inbound' : /dial|outgoing|outbound/i.test(c.callDirection || '') ? 'outbound' : null,
    scope: (c.callType || '').toLowerCase() || null, // internal / external
    start: start.toISOString(),
    end: new Date(start.getTime() + dur * 1000).toISOString(),
    durationSec: dur,
    modalities: c.isVideoAvailable ? ['audio', 'video'] : ['audio'],
    from,
    to,
    info: [
      ['Call mode', mode.replace(/([a-z])([A-Z])/g, '$1 $2')],
      ['Internal / external', c.callType],
      ['Status', c.status],
      ['Call queue', c.callQueue?.name || c.callQueue],
      ['Licence', c.baseLicense?.name],
      ['Kept for', c.storageDuration ? `${c.storageDuration.duration} ${c.storageDuration.durationType}s` : null],
    ].filter(([, v]) => v && typeof v !== 'object'),
    recordings,
  };
}

// ---------- public ----------
const PAGE = 500;
const MAX_CALLS = 50_000;

/** fromDate / toDate are "YYYY-MM-DD" in the account time zone. */
export async function loadCalls(fromDate, toDate) {
  const qs = (skip) =>
    `/v1/CallDetail?startdate=${encodeURIComponent(`${fromDate} 00:00:00`)}&enddate=${encodeURIComponent(`${toDate} 23:59:59`)}` +
    `&skip=${skip}&take=${PAGE}&sortField=DateTime&sortDirection=desc`;

  const first = await (await api(qs(0))).json();
  const total = Math.min(first.page?.totalRecords ?? first.data?.length ?? 0, MAX_CALLS);
  const rows = [...(first.data || [])];
  const skips = [];
  for (let s = PAGE; s < total; s += PAGE) skips.push(s);
  for (let i = 0; i < skips.length; i += 4) {
    const pages = await Promise.all(skips.slice(i, i + 4).map(async (s) => (await (await api(qs(s))).json()).data || []));
    for (const p of pages) rows.push(...p);
  }

  const warnings = [];
  if ((first.page?.totalRecords || 0) > MAX_CALLS) warnings.push(`Only the newest ${MAX_CALLS.toLocaleString()} calls are shown. Pick a shorter date range.`);
  return { calls: rows.map(mapCall), warnings };
}

// Recording audio: Analytics 365 sends the whole WAV (no byte ranges), so keep a small
// in-memory cache and serve ranges ourselves so the browser player can seek.
const audioCache = new Map(); // id -> Promise<Buffer>
const CACHE_LIMIT = 200 * 1024 * 1024;
let cacheBytes = 0;

export function getRecordingAudio(id) {
  if (audioCache.has(id)) {
    const p = audioCache.get(id);
    audioCache.delete(id);
    audioCache.set(id, p); // LRU bump
    return p;
  }
  const p = (async () => {
    const res = await api(`/v1/Recording/${encodeURIComponent(id)}/download`, { headers: { Accept: '*/*' } });
    let buf = Buffer.from(await res.arrayBuffer());
    // Downloads usually arrive as a ZIP holding the .wav plus a small .txt; pull out the audio.
    if (isZip(buf)) {
      const files = unzip(buf);
      const audio = files.find((f) => /\.(wav|mp3|m4a|ogg)$/i.test(f.name)) || files.find((f) => f.data.subarray(0, 4).toString() === 'RIFF');
      if (!audio) throw Object.assign(new Error('Analytics 365 returned a ZIP without an audio file.'), { status: 502 });
      buf = audio.data;
    }
    cacheBytes += buf.length;
    for (const [k, v] of audioCache) {
      if (cacheBytes <= CACHE_LIMIT || k === id) break;
      audioCache.delete(k);
      cacheBytes -= (await v.catch(() => Buffer.alloc(0))).length;
    }
    return buf;
  })();
  p.catch(() => audioCache.delete(id));
  audioCache.set(id, p);
  return p;
}
