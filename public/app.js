const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const PAGE_SIZE = 50;
const state = { calls: [], filtered: [], sort: { key: 'start', dir: -1 }, page: 0, playingId: null };

// ---------- formatting ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pad = (n) => String(n).padStart(2, '0');
function fmtDur(sec) {
  sec = Math.round(sec || 0);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
function fmtLong(sec) {
  sec = Math.round(sec || 0);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m ${sec % 60}s`;
}
// All dates are shown in the call system's time zone (set from /api/status).
let TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const fmtDay = (iso) => new Date(iso).toLocaleDateString(undefined, { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString(undefined, { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const fmtFull = (iso) => new Date(iso).toLocaleString(undefined, { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' });
const fmtSize = (b) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round((b || 0) / 1e3)} KB`);
/** YYYY-MM-DD of an instant, in TZ */
const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
/** add n days to a YYYY-MM-DD string */
const addDays = (key, n) => {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const TYPE_LABEL = { peerToPeer: 'Teams 1:1', groupCall: 'Group / meeting', pstn: 'Phone' };
const PALETTE = ['#6c8cff', '#a77bf3', '#3fb97f', '#e3a23b', '#3cb7d6', '#ef5b8a', '#8fbf3f', '#f07f4f'];
function color(name) {
  let h = 0;
  for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}
function initials(name) {
  const parts = String(name || '?').replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/);
  return ((parts[0]?.[0] || '?') + (parts[1]?.[0] || '')).toUpperCase();
}
function partyHtml(p, extra = '') {
  const phone = p.kind === 'phone';
  const icon = phone
    ? '<svg viewBox="0 0 24 24" width="14" height="14"><path fill="currentColor" d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>'
    : esc(initials(p.name));
  return `<div class="party">
    <span class="avatar ${phone ? 'phone' : ''}" style="background:${color(p.name)}">${icon}</span>
    <div style="min-width:0"><div class="pname" title="${esc(p.name)}">${esc(p.name)}${extra}</div>
    ${p.detail ? `<div class="pdetail" title="${esc(p.detail)}">${esc(p.detail)}</div>` : ''}</div></div>`;
}
const DIR_ICON = {
  inbound: '<span class="dir inbound" title="Inbound">↙</span>',
  outbound: '<span class="dir outbound" title="Outbound">↗</span>',
};
const dirIcon = (d) => DIR_ICON[d] || '<span class="dir" title="Called">→</span>';
const PLAY_ICON = '<svg viewBox="0 0 24 24" width="14" height="14"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>';

// ---------- data ----------
async function api(url) {
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

function range() {
  return { from: $('#fromDate').value, to: $('#toDate').value };
}

async function load(refresh = false) {
  $('#loading').classList.remove('hidden');
  $('#refreshBtn').disabled = true;
  try {
    const { from, to } = range();
    const data = await api(`/api/calls?from=${from}&to=${to}${refresh ? '&refresh=1' : ''}`);
    state.calls = data.calls;
    const hm = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    for (const c of state.calls) {
      const [h, m] = hm.format(new Date(c.start)).split(':').map(Number);
      c.minuteOfDay = h * 60 + m; // call start time of day, in TZ
    }
    showWarnings(data.warnings || []);
  } catch (err) {
    state.calls = [];
    showWarnings([err.message], true);
  } finally {
    $('#loading').classList.add('hidden');
    $('#refreshBtn').disabled = false;
  }
  state.page = 0;
  render();
}

function showWarnings(list, isError = false) {
  $('#warnings').innerHTML = list.map((w) => `<div class="warn ${isError ? 'error' : ''}">⚠️ <span>${esc(w)}</span></div>`).join('');
}

// ---------- filtering / sorting ----------
const searchText = (c) => [c.from, ...c.to].flatMap((p) => [p.name, p.detail]).concat(c.title || '').join(' ').toLowerCase();

const toMinutes = (v) => (v ? Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5)) : null);

/** Time-of-day filter, applied to every day in the range. "17:00 → 09:00" wraps past midnight. */
function timeMatcher() {
  const a = toMinutes($('#fromTime').value);
  const b = toMinutes($('#toTime').value);
  if (a == null && b == null) return null;
  const from = a ?? 0;
  const to = b ?? 24 * 60 - 1;
  return from <= to ? (m) => m >= from && m <= to : (m) => m >= from || m <= to;
}

function fmtClock(v) {
  const [h, m] = v.split(':').map(Number);
  return new Date(Date.UTC(2000, 0, 1, h, m)).toLocaleTimeString(undefined, { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' });
}

function renderFilterSummary() {
  const { from, to } = range();
  const day = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  const ft = $('#fromTime').value, tt = $('#toTime').value;
  const time = ft || tt ? `, between ${ft ? fmtClock(ft) : '12:00 AM'} and ${tt ? fmtClock(tt) : '11:59 PM'}` : ', all day';
  $('#filterSummary').textContent = `Showing calls from ${day(from)}${from !== to ? ` to ${day(to)}` : ''}${time} (${TZ.replace(/_/g, ' ')} time).`;
}

function applyFilters() {
  const q = $('#search').value.trim().toLowerCase();
  const type = $('#typeFilter').value;
  const dir = $('#dirFilter').value;
  const recOnly = $('#recOnly').checked;
  const inTime = timeMatcher();
  const { key, dir: sd } = state.sort;
  state.filtered = state.calls
    .filter((c) => (!q || searchText(c).includes(q))
      && (!inTime || inTime(c.minuteOfDay))
      && (!type || c.type === type)
      && (!dir || c.direction === dir || c.scope === dir)
      && (!recOnly || c.recordings.length))
    .sort((a, b) => {
      const va = key === 'from' ? a.from.name.toLowerCase() : key === 'start' ? new Date(a.start).getTime() : a[key];
      const vb = key === 'from' ? b.from.name.toLowerCase() : key === 'start' ? new Date(b.start).getTime() : b[key];
      return (va > vb ? 1 : va < vb ? -1 : 0) * sd;
    });
}

// ---------- render ----------
function render() {
  applyFilters();
  renderFilterSummary();
  renderKpis();
  renderPerDay();
  renderTopPeople();
  renderTable();
}

function renderKpis() {
  const c = state.filtered;
  const recorded = c.filter((x) => x.recordings.length).length;
  const talk = c.reduce((s, x) => s + (x.durationSec || 0), 0);
  const inbound = c.filter((x) => x.direction === 'inbound').length;
  const outbound = c.filter((x) => x.direction === 'outbound').length;
  const people = new Set(c.flatMap((x) => [x.from, ...x.to]).map((p) => p.id || p.name)).size;
  const k = [
    ['Total calls', c.length.toLocaleString(), `${people} people / numbers`, 'var(--accent)'],
    ['Recorded calls', recorded.toLocaleString(), c.length ? `${Math.round((recorded / c.length) * 100)}% of calls` : '—', 'var(--green)'],
    ['Total talk time', fmtLong(talk), 'across all calls', 'var(--violet)'],
    ['Average duration', fmtDur(c.length ? talk / c.length : 0), 'per call', 'var(--cyan)'],
    ['Inbound / outbound', `${inbound} / ${outbound}`, 'received / dialled', 'var(--amber)'],
  ];
  $('#kpis').innerHTML = k.map(([label, value, hint, col]) =>
    `<div class="kpi" style="--c:${col}"><div class="label">${label}</div><div class="value">${value}</div><div class="hint">${hint}</div></div>`).join('');
}

function renderPerDay() {
  const { from, to } = range();
  const days = [];
  for (let d = from; d <= to && days.length < 100; d = addDays(d, 1)) days.push(d);
  const counts = Object.fromEntries(days.map((d) => [d, { all: 0, rec: 0 }]));
  for (const c of state.filtered) {
    const k = dayKey(c.start);
    if (counts[k]) {
      counts[k].all++;
      if (c.recordings.length) counts[k].rec++;
    }
  }
  const max = Math.max(1, ...Object.values(counts).map((v) => v.all));
  const every = Math.ceil(days.length / 15);
  $('#perDay').innerHTML = days.map((d, i) => {
    const v = counts[d];
    const label = new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short' });
    return `<div class="col" title="${esc(label)}: ${v.all} calls, ${v.rec} recorded">
      <div class="bar" style="height:${(v.all / max) * 100}%"><div class="rec" style="height:${v.all ? (v.rec / v.all) * 100 : 0}%"></div></div>
      <div class="day">${i % every === 0 ? esc(label) : '&nbsp;'}</div></div>`;
  }).join('') ;
  $('#perDayNote').innerHTML = `<span class="legend" style="margin:0"><span><i style="background:var(--accent)"></i>Calls</span><span><i style="background:var(--green)"></i>Recorded</span></span>`;
}

function renderTopPeople() {
  const m = new Map();
  for (const c of state.filtered) {
    for (const p of [c.from, ...c.to]) {
      const key = p.id || p.name;
      const e = m.get(key) || { p, n: 0 };
      e.n++;
      m.set(key, e);
    }
  }
  const top = [...m.values()].sort((a, b) => b.n - a.n).slice(0, 7);
  const max = top[0]?.n || 1;
  $('#topPeople').innerHTML = top.length
    ? top.map(({ p, n }) => `<div class="toprow" data-q="${esc(p.detail && p.kind === 'user' ? p.detail : p.name)}">
        <span class="avatar ${p.kind === 'phone' ? 'phone' : ''}" style="background:${color(p.name)};width:28px;height:28px">${p.kind === 'phone' ? '☎' : esc(initials(p.name))}</span>
        <div style="min-width:0"><div class="tname">${esc(p.name)}</div><div class="track"><div class="fill" style="width:${(n / max) * 100}%"></div></div></div>
        <span class="tcount">${n}</span></div>`).join('')
    : '<div class="muted">No calls in this range.</div>';
}

function renderTable() {
  const total = state.filtered.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  state.page = Math.min(state.page, pages - 1);
  const rows = state.filtered.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);

  $('#rows').innerHTML = rows.map((c) => {
    const first = c.to[0] || { name: '—', detail: '' };
    const more = c.to.length > 1 ? `<span class="more">+${c.to.length - 1}</span>` : '';
    const rec = c.recordings[0];
    const failed = c.status && c.status.startsWith('failed');
    return `<tr data-id="${esc(c.id)}" class="${state.playingId === c.id ? 'playing' : ''}">
      <td class="when"><div class="d">${esc(fmtDay(c.start))}</div><div class="t">${esc(fmtTime(c.start))}</div></td>
      <td>${partyHtml(c.from)}</td>
      <td class="arrow">${dirIcon(c.direction)}</td>
      <td>${partyHtml(first, more)}</td>
      <td><span class="tag ${c.type}">${TYPE_LABEL[c.type] || c.type}</span>${failed ? ' <span class="tag failed">Failed</span>' : ''}</td>
      <td class="num">${fmtDur(c.durationSec)}</td>
      <td class="center">${rec ? `<button class="play" data-play="${esc(c.id)}" title="Play recording">${PLAY_ICON}</button>` : '<span class="norec">—</span>'}</td>
    </tr>`;
  }).join('');

  const empty = $('#empty');
  empty.classList.toggle('hidden', total > 0);
  empty.textContent = state.calls.length ? 'No calls match your filters.' : 'No calls found in this date range.';
  $('#resultCount').textContent = `${total.toLocaleString()} call${total === 1 ? '' : 's'}`;
  $('#pageInfo').textContent = total ? `${state.page * PAGE_SIZE + 1}–${Math.min(total, (state.page + 1) * PAGE_SIZE)} of ${total}` : '';
  $('#prevPage').disabled = state.page === 0;
  $('#nextPage').disabled = state.page >= pages - 1;
  $$('th.sortable').forEach((th) => {
    th.classList.toggle('sorted', th.dataset.sort === state.sort.key);
    th.classList.toggle('asc', th.dataset.sort === state.sort.key && state.sort.dir === 1);
  });
}

// ---------- drawer ----------
const findCall = (id) => state.calls.find((c) => c.id === id);
const streamUrl = (r) => `/api/recordings/${encodeURIComponent(r.id)}/stream`;
const downloadUrl = (r) => `${streamUrl(r)}?download=1&name=${encodeURIComponent(r.name || '')}`;

async function openDrawer(id) {
  const c = findCall(id);
  if (!c) return;
  const facts = [
    ['Started', fmtFull(c.start)],
    ['Ended', c.end ? fmtFull(c.end) : '—'],
    ['Duration', fmtDur(c.durationSec)],
    ['Type', TYPE_LABEL[c.type] || c.type],
    ['Direction', c.direction ? c.direction[0].toUpperCase() + c.direction.slice(1) : '—'],
    ['Media', (c.modalities || []).join(', ') || '—'],
    ['Source', { analytics365: 'Analytics 365', teams: 'Teams call record', pstn: 'Calling Plan (PSTN)' }[c.source] || c.source],
    ...(c.info || []),
  ];
  if (c.status) facts.push(['Status', c.status]);
  if (c.charge) facts.push(['Charge', `${c.charge.amount} ${c.charge.currency}`]);
  if (c.title) facts.push(['Title', c.title]);

  $('#drawerBody').innerHTML = `
    <div class="flow">${partyHtml(c.from)}<span class="mid">${c.direction === 'inbound' ? '↙' : '→'}</span>${partyHtml(c.to[0] || { name: '—' }, c.to.length > 1 ? `<span class="more">+${c.to.length - 1}</span>` : '')}</div>
    <div>
      <div class="section-title">Recordings</div>
      <div class="reclist">${c.recordings.length ? c.recordings.map((r, i) => `
        <div class="recitem">
          <button class="play" data-play="${esc(c.id)}" data-rec="${i}" title="Play">${PLAY_ICON}</button>
          <div class="meta"><div class="rname" title="${esc(r.name)}">${esc(r.name)}</div>
            <div class="muted">${r.durationMs ? fmtDur(r.durationMs / 1000) + ' · ' : ''}${fmtSize(r.size)}</div></div>
          <a class="btn" href="${downloadUrl(r)}">Download</a>
        </div>`).join('') : '<div class="muted">No recording for this call.</div>'}
      </div>
    </div>
    <dl class="facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    <div>
      <div class="section-title">Participants (${c.to.length + 1})</div>
      <div class="plist">${partyHtml(c.from, ' <span class="more">caller / organiser</span>')}${c.to.map((p) => partyHtml(p)).join('')}</div>
    </div>
    <div id="sessions"></div>`;

  $('#drawer').classList.add('open');
  $('#drawer').setAttribute('aria-hidden', 'false');
  $('#scrim').classList.remove('hidden');

  if (c.source === 'teams') {
    $('#sessions').innerHTML = '<div class="section-title">Who called whom (call legs)</div><div class="muted">Loading…</div>';
    try {
      const d = await api(`/api/calls/${encodeURIComponent(c.id)}/detail`);
      if (findCall(id) !== c || !$('#drawer').classList.contains('open')) return;
      $('#sessions').innerHTML = `<div class="section-title">Who called whom (call legs)</div>` + (d.sessions.length
        ? `<div class="plist">${d.sessions.map((s) => `<div class="session">
            <div><b>${esc(s.caller.name)}</b> → <b>${esc(s.callee.name)}</b></div>
            <div class="smeta">${esc(fmtTime(s.start))} · ${fmtDur(s.durationSec)} · ${esc(s.modalities.join(', '))}${s.callerDevice ? ' · ' + esc(s.callerDevice) : ''}${s.failure ? ` · <span style="color:var(--red)">${esc(s.failure)}</span>` : ''}</div>
          </div>`).join('')}</div>`
        : '<div class="muted">No session detail available.</div>');
    } catch (err) {
      $('#sessions').innerHTML = `<div class="section-title">Who called whom (call legs)</div><div class="muted">Could not load: ${esc(err.message)}</div>`;
    }
  }
}

function closeDrawer() {
  $('#drawer').classList.remove('open');
  $('#drawer').setAttribute('aria-hidden', 'true');
  $('#scrim').classList.add('hidden');
}

// ---------- player ----------
function play(id, recIndex = 0) {
  const c = findCall(id);
  const r = c?.recordings[recIndex];
  if (!r) return;
  const media = $('#media');
  media.src = streamUrl(r);
  media.playbackRate = Number($('.speed button.active')?.dataset.rate || 1);
  media.play().catch(() => {});
  $('#playerTitle').textContent = `${c.from.name} → ${c.to.map((p) => p.name).join(', ') || '—'}`;
  $('#playerSub').textContent = `${fmtFull(c.start)} · ${fmtDur(c.durationSec)} · ${TYPE_LABEL[c.type] || c.type}`;
  $('#downloadLink').href = downloadUrl(r);
  $('#player').classList.remove('hidden');
  $('#player').classList.toggle('video-on', false);
  $('#toggleVideo').classList.toggle('hidden', !r.mimeType?.startsWith('video/'));
  state.playingId = id;
  renderTable();
}

// ---------- events ----------
function setPreset(preset) {
  const today = dayKey(Date.now());
  const [from, to] =
    preset === 'today' ? [today, today]
    : preset === 'yesterday' ? [addDays(today, -1), addDays(today, -1)]
    : [addDays(today, -(Number(preset) - 1)), today];
  $('#fromDate').value = from;
  $('#toDate').value = to;
  markDatePreset();
}

function markDatePreset() {
  const today = dayKey(Date.now());
  const { from, to } = range();
  const match = (p) =>
    p === 'today' ? from === today && to === today
    : p === 'yesterday' ? from === addDays(today, -1) && to === from
    : to === today && from === addDays(today, -(Number(p) - 1));
  $$('[data-preset]').forEach((b) => b.classList.toggle('active', match(b.dataset.preset)));
}

function markTimePreset() {
  const v = $('#fromTime').value || $('#toTime').value ? `${$('#fromTime').value}-${$('#toTime').value}` : '';
  $$('[data-time]').forEach((b) => b.classList.toggle('active', b.dataset.time === v));
}

function onTimeChange() {
  markTimePreset();
  state.page = 0;
  render();
}

document.addEventListener('click', (e) => {
  const playBtn = e.target.closest('[data-play]');
  if (playBtn) {
    e.stopPropagation();
    return play(playBtn.dataset.play, Number(playBtn.dataset.rec || 0));
  }
  const row = e.target.closest('tbody tr[data-id]');
  if (row) return openDrawer(row.dataset.id);
  const top = e.target.closest('.toprow');
  if (top) {
    $('#search').value = top.dataset.q;
    state.page = 0;
    return render();
  }
});

$$('[data-preset]').forEach((b) => b.addEventListener('click', () => { setPreset(b.dataset.preset); load(); }));
['#fromDate', '#toDate'].forEach((s) => $(s).addEventListener('change', () => {
  const f = $('#fromDate'), t = $('#toDate');
  if (!f.value || !t.value) return;
  if (f.value > t.value) (s === '#fromDate' ? (t.value = f.value) : (f.value = t.value));
  markDatePreset();
  load();
}));
$$('[data-time]').forEach((b) => b.addEventListener('click', () => {
  const [from = '', to = ''] = b.dataset.time.split('-');
  $('#fromTime').value = from;
  $('#toTime').value = to;
  onTimeChange();
}));
['#fromTime', '#toTime'].forEach((s) => $(s).addEventListener('change', onTimeChange));
$('#refreshBtn').addEventListener('click', () => load(true));
let searchTimer;
$('#search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { state.page = 0; render(); }, 150); });
['#typeFilter', '#dirFilter', '#recOnly'].forEach((s) => $(s).addEventListener('change', () => { state.page = 0; render(); }));
$$('th.sortable').forEach((th) => th.addEventListener('click', () => {
  const key = th.dataset.sort;
  state.sort = { key, dir: state.sort.key === key ? -state.sort.dir : key === 'from' ? 1 : -1 };
  renderTable(applyFilters());
}));
$('#prevPage').addEventListener('click', () => { state.page--; renderTable(); });
$('#nextPage').addEventListener('click', () => { state.page++; renderTable(); });
$('#closeDrawer').addEventListener('click', closeDrawer);
$('#scrim').addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });
$$('.speed button').forEach((b) => b.addEventListener('click', () => {
  $$('.speed button').forEach((x) => x.classList.toggle('active', x === b));
  $('#media').playbackRate = Number(b.dataset.rate);
}));
$('#toggleVideo').addEventListener('click', () => $('#player').classList.toggle('video-on'));
$('#closePlayer').addEventListener('click', () => {
  const m = $('#media');
  m.pause();
  m.removeAttribute('src');
  m.load();
  $('#player').classList.add('hidden');
  state.playingId = null;
  renderTable();
});

// ---------- init ----------
try {
  const { mode, timeZone } = await api('/api/status');
  if (timeZone) TZ = timeZone;
  const b = $('#modeBadge');
  b.textContent = mode === 'live' ? 'Live · Analytics 365' : 'Demo data';
  b.className = `badge ${mode}`;
  $('#tzNote').textContent = `Times in ${TZ.replace(/_/g, ' ')}`;
} catch {}
const today = dayKey(Date.now());
$('#fromDate').max = $('#toDate').max = today;
setPreset('7');
markTimePreset();
load();
