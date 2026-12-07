// Sample data so the dashboard can be explored before Microsoft 365 credentials are configured.

function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

const PEOPLE = [
  ['Ayesha Khan', 'ayesha.khan'], ['Bilal Ahmed', 'bilal.ahmed'], ['Sara Malik', 'sara.malik'],
  ['Omar Farooq', 'omar.farooq'], ['Zainab Ali', 'zainab.ali'], ['Daniel Brooks', 'daniel.brooks'],
  ['Priya Sharma', 'priya.sharma'], ['Hamza Qureshi', 'hamza.qureshi'], ['Emily Carter', 'emily.carter'],
].map(([name, u], i) => ({ id: `demo-user-${i}`, name, detail: `${u}@contoso.com`, kind: 'user' }));

const NUMBERS = ['+1 312 555 0147', '+44 20 7946 0321', '+92 300 555 1188', '+1 646 555 0199', '+971 4 555 0102', '+1 415 555 0123'];

let cache = null;

export function demoCalls(from, to) {
  if (!cache) {
    const r = rng(42);
    const pick = (a) => a[Math.floor(r() * a.length)];
    const calls = [];
    const now = Date.now();
    for (let i = 0; i < 140; i++) {
      const start = new Date(now - r() * 29 * 86400_000);
      start.setHours(8 + Math.floor(r() * 10), Math.floor(r() * 60), Math.floor(r() * 60));
      const dur = Math.floor(30 + r() * r() * 2400);
      const end = new Date(start.getTime() + dur * 1000);
      const kind = r();
      let call;
      if (kind < 0.45) {
        const a = pick(PEOPLE);
        let b = pick(PEOPLE);
        while (b === a) b = pick(PEOPLE);
        call = { source: 'teams', type: 'peerToPeer', direction: 'internal', from: a, to: [b] };
      } else if (kind < 0.8) {
        const user = pick(PEOPLE);
        const num = { name: pick(NUMBERS), detail: 'Phone number', kind: 'phone' };
        const inbound = r() < 0.5;
        call = { source: 'pstn', type: 'pstn', direction: inbound ? 'inbound' : 'outbound', from: inbound ? num : user, to: [inbound ? user : num] };
      } else {
        const org = pick(PEOPLE);
        const others = PEOPLE.filter((p) => p !== org && r() < 0.35);
        call = { source: 'teams', type: 'groupCall', direction: 'internal', from: org, to: others.length ? others : [pick(PEOPLE.filter((p) => p !== org))] };
      }
      const id = `demo-${i}`;
      const recorded = r() < 0.45;
      calls.push({
        id,
        ...call,
        start: start.toISOString(),
        end: end.toISOString(),
        durationSec: dur,
        modalities: call.type === 'groupCall' && r() < 0.5 ? ['audio', 'video', 'screenSharing'] : ['audio'],
        recordings: recorded
          ? [{
              id: `rec-${i}`,
              driveId: 'demo',
              name: `Call with ${call.to[0].name}-${start.toISOString().slice(0, 10).replace(/-/g, '')}_${start.toTimeString().slice(0, 8).replace(/:/g, '')}-Meeting Recording.mp4`,
              size: Math.round(dur * 42_000),
              created: start.toISOString(),
              mimeType: 'audio/wav',
              durationMs: dur * 1000,
              owner: call.from.kind === 'user' ? call.from : call.to[0],
            }]
          : [],
      });
    }
    cache = calls;
  }
  const f = new Date(from).getTime();
  const t = new Date(to).getTime();
  return {
    calls: cache.filter((c) => {
      const s = new Date(c.start).getTime();
      return s >= f && s < t;
    }),
    warnings: ['Demo mode: showing sample data. Real calls will load once the Analytics 365 API is connected.'],
  };
}

export function demoDetail(id) {
  const call = cache?.find((c) => c.id === id);
  if (!call) return { sessions: [] };
  return {
    sessions: call.to.map((p, i) => ({
      start: new Date(new Date(call.start).getTime() + i * 4000).toISOString(),
      end: call.end,
      durationSec: call.durationSec - i * 4,
      modalities: call.modalities,
      caller: call.from,
      callee: p,
      callerDevice: 'Teams Desktop (Windows)',
      failure: null,
    })),
  };
}

/** Synthesises a short WAV with alternating "voices" so the player has something to play. */
let wavCache = null;
export function demoAudio() {
  if (wavCache) return wavCache;
  const rate = 8000;
  const seconds = 40;
  const n = rate * seconds;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const speaker = Math.floor(t / 3) % 2;
    const base = speaker ? 220 : 150;
    const syllable = Math.max(0, Math.sin(Math.PI * ((t * 4) % 1)));
    const pause = (t % 3) > 2.6 ? 0 : 1;
    const v = (Math.sin(2 * Math.PI * base * t) * 0.6 + Math.sin(2 * Math.PI * base * 2.01 * t) * 0.25) * syllable * pause * 0.35;
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  wavCache = buf;
  return buf;
}
