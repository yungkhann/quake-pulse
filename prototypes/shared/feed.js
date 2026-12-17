// THROWAWAY PROTOTYPE CODE. Shared by prototypes A, B and C.
// Real USGS data only. Nothing here invents an event.

export const FEED_URL =
  'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson';
export const POLL_MS = 60_000; // never more often than once a minute
export const DAY_MS = 24 * 3600 * 1000;

export const params = new URLSearchParams(location.search);
export const DEBUG = params.has('debug');
export const reducedMotion =
  matchMedia('(prefers-reduced-motion: reduce)').matches || params.has('still');
export const isPhone = matchMedia('(max-width: 700px)').matches;

export function parseFeed(json) {
  const quakes = [];
  for (const f of json.features ?? []) {
    const p = f.properties;
    if (p.type !== 'earthquake' || p.mag == null) continue;
    const [lon, lat, depth] = f.geometry.coordinates;
    quakes.push({
      id: f.id, mag: p.mag, place: p.place || 'Unnamed location', time: p.time,
      updated: p.updated, lon, lat, depth, url: p.url, magType: p.magType,
      status: p.status, tsunami: p.tsunami,
    });
  }
  quakes.sort((a, b) => a.time - b.time);
  return { generated: json.metadata.generated, quakes };
}

/** Polls the feed. First result -> onInitial, later new ids -> onArrivals. */
export function startFeed({ onInitial, onArrivals, onUpdate, onStatus }) {
  const known = new Map();
  let first = true;
  let lastCheck = 0;
  let timer;
  async function check() {
    clearTimeout(timer);
    lastCheck = Date.now();
    try {
      const res = await fetch(FEED_URL, { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = parseFeed(await res.json());
      onStatus({ ok: true, generated: data.generated, checked: lastCheck });
      if (first) {
        first = false;
        data.quakes.forEach((q) => known.set(q.id, q));
        onInitial(data.quakes, data.generated);
      } else {
        const arrivals = [];
        for (const q of data.quakes) {
          const k = known.get(q.id);
          if (!k) { known.set(q.id, q); arrivals.push(q); }
          else if (k.mag !== q.mag || k.updated !== q.updated) { Object.assign(k, q); onUpdate?.(k); }
        }
        if (arrivals.length) onArrivals(arrivals, document.hidden || Date.now() - lastCheck > POLL_MS * 2);
      }
    } catch (e) {
      onStatus({ ok: false, checked: lastCheck, error: String(e.message || e) });
    }
    timer = setTimeout(check, POLL_MS);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastCheck >= POLL_MS) check();
  });
  check();
  return { known };
}

/**
 * Decides what plays when. Tick-driven so it stays in step with the render loop.
 * Events: { q, kind: 'ripple' | 'flash', trace, major, replay, debug }
 */
export function createDirector({ cap = 10, rippleMs = 4200, liveGapMs = 2600, replayMs = 8000,
  onEvent, onPhase, onNote }) {
  let phase = 'loading';
  let replay = null;
  const ripplesEnd = [];
  const queue = [];
  let busyUntil = 0;

  const setPhase = (p) => { phase = p; onPhase?.(p); };
  const liveRipples = (now) => {
    while (ripplesEnd.length && ripplesEnd[0] <= now) ripplesEnd.shift();
    return ripplesEnd.length;
  };
  const addRipple = (now) => { ripplesEnd.push(now + rippleMs); ripplesEnd.sort((a, b) => a - b); };

  return {
    get phase() { return phase; },
    begin(quakes, generated, now) {
      if (reducedMotion || !quakes.length) {
        quakes.forEach((q) => onEvent({ q, kind: 'settle', trace: false, major: false, replay: false }));
        setPhase('live');
        return;
      }
      const t1 = generated, t0 = generated - DAY_MS;
      const top = new Set([...quakes].sort((a, b) => b.mag - a.mag).slice(0, 5).map((q) => q.id));
      replay = {
        start: now, t0, t1, i: 0,
        items: quakes.map((q) => ({ q, at: ((q.time - t0) / (t1 - t0)) * replayMs, top: top.has(q.id) })),
      };
      setPhase('replay');
    },
    /** Feed time the replay is currently showing (ms epoch), or null when live. */
    replayClock(now) {
      if (!replay) return null;
      const k = Math.min(1, (now - replay.start) / replayMs);
      return replay.t0 + k * (replay.t1 - replay.t0);
    },
    replayProgress(now) { return replay ? Math.min(1, (now - replay.start) / replayMs) : 1; },
    tick(now) {
      if (replay) {
        const el = now - replay.start;
        while (replay.i < replay.items.length && replay.items[replay.i].at <= el) {
          const it = replay.items[replay.i++];
          const canRipple = it.top || liveRipples(now) < cap;
          if (canRipple) addRipple(now);
          onEvent({ q: it.q, kind: canRipple ? 'ripple' : 'flash', trace: it.top,
            major: it.top && it.q.mag >= 5, replay: true });
        }
        if (el >= replayMs && replay.i >= replay.items.length) { replay = null; setPhase('live'); }
        return;
      }
      if (phase === 'live' && queue.length && now >= busyUntil) {
        const it = queue.shift();
        addRipple(now);
        busyUntil = now + (it.q.mag >= 5 ? liveGapMs * 1.8 : liveGapMs);
        onEvent({ q: it.q, kind: 'ripple', trace: it.q.mag >= 2.5, major: it.q.mag >= 5,
          replay: false, debug: it.debug });
      }
    },
    /** New quakes from a poll. backlog=true after the tab was hidden. */
    arrive(quakes, backlog, opts = {}) {
      const list = [...quakes].sort((a, b) => a.time - b.time);
      if (reducedMotion) {
        list.forEach((q) => onEvent({ q, kind: 'settle', trace: q.mag >= 2.5, major: false, replay: false }));
        return;
      }
      if (backlog && list.length > 3) {
        const keep = new Set([...list].sort((a, b) => b.mag - a.mag).slice(0, 3).map((q) => q.id));
        const rest = list.filter((q) => !keep.has(q.id));
        rest.forEach((q) => onEvent({ q, kind: 'settle', trace: false, major: false, replay: false }));
        onNote?.(rest.length);
        queue.push(...list.filter((q) => keep.has(q.id)).map((q) => ({ q })));
      } else {
        // fresh live quakes jump ahead of any backlog
        queue.unshift(...list.map((q) => ({ q, debug: opts.debug })));
      }
    },
  };
}

// ---------- shared helpers ----------
export const AMBER = [255, 176, 0];
export const RED = [255, 59, 33];
export const BONE = [237, 230, 214];

export function magT(mag) { return Math.min(1, Math.max(0, (mag - 2) / 4)); }
export function magRGB(mag) {
  const t = magT(mag);
  return AMBER.map((a, i) => Math.round(a + (RED[i] - a) * t));
}
export function magCSS(mag, a = 1) { const [r, g, b] = magRGB(mag); return `rgba(${r},${g},${b},${a})`; }

export function fmtUTC(ms, secs = true) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}${secs ? ':' + p(d.getUTCSeconds()) : ''}`;
}
export function fmtLocal(ms) {
  return new Date(ms).toLocaleString(undefined, { hour: '2-digit', minute: '2-digit', weekday: 'short', timeZoneName: 'short' });
}
export function ago(ms, now = Date.now()) {
  const m = Math.round((now - ms) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return m + ' min ago';
  const h = Math.floor(m / 60);
  return h + ' h ' + String(m % 60).padStart(2, '0') + ' ago';
}
export function placeShort(place) {
  // "5 km WNW of Cobb, CA" -> "Cobb, CA"; "Kuril Islands" stays.
  const m = place.match(/ of (.+)$/);
  return (m ? m[1] : place);
}

/** Wire the status block: [data-phase] [data-generated] [data-checked] [data-status] */
export function bindStatus(root) {
  const $ = (s) => root.querySelector(s);
  return {
    status(s) {
      root.classList.toggle('is-failing', !s.ok);
      if (s.ok) {
        $('[data-generated]').textContent = fmtUTC(s.generated);
        $('[data-checked]').textContent = fmtUTC(s.checked);
        $('[data-retry]').hidden = true;
      } else {
        $('[data-checked]').textContent = fmtUTC(s.checked);
        $('[data-retry]').hidden = false;
      }
    },
    phase(p) { root.dataset.phase = p; const el = $('[data-phase]'); if (el) el.textContent = p === 'replay' ? 'Replay' : p === 'live' ? 'Live' : 'Loading'; },
  };
}

/** ?debug: press D to re-play the largest real quakes as if they had just arrived. */
export function bindDebug(getQuakes, director) {
  if (!DEBUG) return;
  let k = 0;
  addEventListener('keydown', (e) => {
    if (e.key !== 'd' && e.key !== 'D') return;
    const top = [...getQuakes()].sort((a, b) => b.mag - a.mag).slice(0, 6);
    if (!top.length) return;
    director.arrive([top[k++ % top.length]], false, { debug: true });
  });
}
