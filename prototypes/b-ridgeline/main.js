// THROWAWAY PROTOTYPE B: the last 24 h as stacked ridgelines (rows = 15 min, x = longitude).
import {
  startFeed, createDirector, bindStatus, bindDebug, reducedMotion, isPhone,
  magCSS, fmtUTC, fmtLocal, ago, placeShort, DAY_MS,
} from '../shared/feed.js';
import { makeTrace, traceLen } from '../shared/trace.js';

const $ = (s) => document.querySelector(s);
const header = $('header');
const statusUI = bindStatus(header);
const cv = $('#field');
const ctx = cv.getContext('2d');

const SLOT = 15 * 60 * 1000;
const ROWS = 96;
const SAMPLES = isPhone ? 360 : 720;

let W, H, DPR, geo;
function layout() {
  DPR = Math.min(devicePixelRatio, 2);
  W = innerWidth; H = innerHeight;
  cv.width = W * DPR; cv.height = H * DPR;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  const phone = W < 700;
  const frontY = phone ? H * 0.86 : H * 0.84;
  const backY = phone ? H * 0.30 : H * 0.36;
  const backScale = phone ? 0.78 : 0.6;
  const k = 1 / backScale - 1;
  const vy = (backY - frontY * backScale) / (1 - backScale);
  const padX = phone ? 26 : Math.max(32, W * 0.04);
  geo = { frontY, backY, k, vy, padX, maxA: (phone ? 0.32 : 0.36) * H, phone };
}
addEventListener('resize', layout);
layout();

// depth z in [0,1]: 0 = now (front), 1 = 24 h ago (back)
const scaleAt = (z) => 1 / (1 + geo.k * z);
const rowY = (z) => geo.vy + (geo.frontY - geo.vy) * scaleAt(z);
function xAt(lon, z) {
  const s = scaleAt(z);
  const half = (W / 2 - geo.padX) * s;
  return W / 2 + (lon / 180) * half;
}

// ------------------------------------------------------------------ state
const quakes = new Map(); // id -> { q, born (perf ms), trace, flash }
const ripples = [];       // { lon, z, t0, s, red }
let tagged = null;

function slotOf(ms) { return Math.floor(ms / SLOT); }

function frameNowFeed(nowPerf) {
  // during replay the field fills up to the replay clock; live it is wall time
  return director.replayClock(nowPerf) ?? Date.now();
}

// ------------------------------------------------------------------ draw
const BG = '#07080A';
const heights = new Float32Array(SAMPLES + 1);
function draw(nowPerf) {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  const feedNow = frameNowFeed(nowPerf);
  const wallSlot = slotOf(Date.now());
  const frac = (Date.now() % SLOT) / SLOT;
  const t = nowPerf / 1000;

  // group visible quakes by row
  const byRow = new Map();
  for (const e of quakes.values()) {
    const r = wallSlot - slotOf(e.q.time);
    if (r < 0 || r > ROWS) continue;
    (byRow.get(r) ?? byRow.set(r, []).get(r)).push(e);
  }
  // live ripples
  for (let i = ripples.length - 1; i >= 0; i--) if (t - ripples[i].t0 > 7) ripples.splice(i, 1);

  const revealSlot = slotOf(feedNow);
  ctx.lineJoin = 'round';
  // longitude grid ticks behind everything
  ctx.font = '10px "IBM Plex Mono"';
  for (let lon = -180; lon <= 180; lon += 30) {
    const xb = xAt(lon, 1), xf = xAt(lon, 0);
    ctx.strokeStyle = lon === 0 ? 'rgba(237,230,214,.10)' : 'rgba(237,230,214,.05)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(xb, rowY(1)); ctx.lineTo(xf, rowY(0) + 10); ctx.stroke();
    if (!geo.phone || lon % 60 === 0) {
      ctx.fillStyle = 'rgba(237,230,214,.5)';
      ctx.textAlign = 'center';
      ctx.fillText(lon === 0 ? '0°' : `${Math.abs(lon)}°${lon < 0 ? 'W' : 'E'}`, xf, rowY(0) + 26);
    }
  }

  for (let r = ROWS; r >= 0; r--) {
    const rowSlot = wallSlot - r;
    if (rowSlot > revealSlot) continue; // not yet unfolded in the replay
    const z = Math.min(1, (r + frac) / ROWS);
    const s = scaleAt(z);
    const y0 = rowY(z);
    const list = byRow.get(r) ?? [];
    const hasRip = ripples.length > 0;
    const depthA = 0.16 + 0.7 * Math.pow(1 - z, 1.4);
    const hourRow = rowSlot % 4 === 0;

    // build heights
    heights.fill(0);
    for (const e of list) addTrace(e, s, t);
    if (hasRip) for (const rp of ripples) addRipple(rp, z, s, t);

    const flat = !list.length && !hasRip;
    const x0 = xAt(-180, z), x1 = xAt(180, z);
    ctx.beginPath();
    if (flat) { ctx.moveTo(x0, y0); ctx.lineTo(x1, y0); }
    else for (let i = 0; i <= SAMPLES; i++) {
      const x = x0 + ((x1 - x0) * i) / SAMPLES;
      i ? ctx.lineTo(x, y0 - heights[i]) : ctx.moveTo(x, y0 - heights[i]);
    }
    // occlude what's behind
    if (!flat) {
      ctx.lineTo(x1, y0 + 4); ctx.lineTo(x0, y0 + 4); ctx.closePath();
      ctx.fillStyle = BG; ctx.fill();
    }
    ctx.strokeStyle = `rgba(237,230,214,${(depthA * (hourRow ? 1 : 0.62)).toFixed(3)})`;
    ctx.lineWidth = r === 0 ? 1.6 : 1;
    ctx.stroke();

    // colour the quake segments
    for (const e of list) {
      const span = spanDeg(e.q.mag);
      const lonA = e.q.lon - span * 0.27, lonB = lonA + span;
      const iA = Math.max(0, Math.floor(((lonA + 180) / 360) * SAMPLES));
      const iB = Math.min(SAMPLES, Math.ceil(((lonB + 180) / 360) * SAMPLES));
      ctx.beginPath();
      for (let i = iA; i <= iB; i++) {
        const x = x0 + ((x1 - x0) * i) / SAMPLES;
        i === iA ? ctx.moveTo(x, y0 - heights[i]) : ctx.lineTo(x, y0 - heights[i]);
      }
      const fl = e.flash != null ? Math.max(0, 1 - (t - e.flash) / 0.5) : 0;
      ctx.strokeStyle = fl > 0 ? `rgba(255,236,200,${0.5 + fl * 0.5})` : magCSS(e.q.mag, Math.min(1, 0.35 + depthA));
      ctx.lineWidth = (r === 0 ? 1.8 : 1.2) * (e.q.mag >= 5 ? 1.3 : 1);
      ctx.stroke();
    }

    // time labels at the left edge
    if (rowSlot % 24 === 0 || r === 0) {
      ctx.textAlign = 'right';
      ctx.fillStyle = r === 0 ? 'rgba(237,230,214,.9)' : 'rgba(237,230,214,.5)';
      ctx.font = `${r === 0 ? 11 : 10}px "IBM Plex Mono"`;
      const label = r === 0 ? 'NOW' : fmtUTC(rowSlot * SLOT, false);
      if (!geo.phone) ctx.fillText(label, x0 - 10, y0 + 3);
    }
  }

  // tag over the active spike
  if (tagged && t - tagged.t0 < 6) {
    const e = quakes.get(tagged.id);
    if (e) {
      const r = wallSlot - slotOf(e.q.time);
      const z = Math.min(1, (r + frac) / ROWS);
      const x = xAt(e.q.lon, z), y = rowY(z);
      const top = y - traceAmpPx(e, scaleAt(z), t) - 18;
      const a = Math.min(1, (t - tagged.t0) / 0.4) * (1 - Math.max(0, (t - tagged.t0 - 5) / 1));
      ctx.globalAlpha = a;
      ctx.strokeStyle = magCSS(e.q.mag); ctx.lineWidth = 1;
      const flip = x > W - 340;
      const dir = flip ? -1 : 1;
      ctx.beginPath(); ctx.moveTo(x, top + 12); ctx.lineTo(x, top - 26); ctx.lineTo(x + 10 * dir, top - 26); ctx.stroke();
      ctx.textAlign = flip ? 'right' : 'left';
      ctx.fillStyle = magCSS(e.q.mag);
      ctx.font = '800 26px Archivo'; ctx.fontStretch = 'extra-condensed';
      ctx.fillText(e.q.mag.toFixed(1), x + 14 * dir, top - 17);
      const w = ctx.measureText(e.q.mag.toFixed(1)).width;
      ctx.fontStretch = 'normal';
      ctx.font = '10px "IBM Plex Mono"'; ctx.fillStyle = 'rgba(237,230,214,.85)';
      ctx.fillText(placeShort(e.q.place).toUpperCase(), x + (20 + w) * dir, top - 20);
      ctx.globalAlpha = 1;
    }
  }
  hit.rows = { wallSlot, frac };
}

function spanDeg(mag) { return (geo.phone ? 5 : 3.2) + 2.3 * Math.max(0, mag) * traceLen(mag); }
function rise(e, t) {
  if (reducedMotion || e.born == null) return 1;
  const x = Math.min(1, (t - e.born) / 0.75);
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}
function traceAmpPx(e, s, t) {
  let m = 0; for (const v of e.trace) m = Math.max(m, Math.abs(v));
  return m * geo.maxA * s * rise(e, t);
}
function addTrace(e, s, t) {
  const span = spanDeg(e.q.mag);
  const lonA = e.q.lon - span * 0.27;
  const k = rise(e, t) * geo.maxA * s;
  const tr = e.trace;
  const iA = Math.max(0, Math.floor(((lonA + 180) / 360) * SAMPLES));
  const iB = Math.min(SAMPLES, Math.ceil(((lonA + span + 180) / 360) * SAMPLES));
  for (let i = iA; i <= iB; i++) {
    const lon = (i / SAMPLES) * 360 - 180;
    const u = (lon - lonA) / span;
    if (u < 0 || u > 1) continue;
    const v = tr[Math.min(tr.length - 1, Math.floor(u * (tr.length - 1)))];
    heights[i] += Math.abs(v) * k;
  }
}
function addRipple(rp, z, s, t) {
  const age = t - rp.t0;
  const front = age * 0.42;
  const life = 1 - Math.min(1, Math.max(0, (age - 3) / 4));
  const dz = (z - rp.z) * 1.1;
  const amp = (geo.phone ? 3.5 : 5.5) * rp.s * s * life;
  for (let i = 0; i <= SAMPLES; i += 1) {
    const lon = (i / SAMPLES) * 360 - 180;
    const dx = ((lon - rp.lon) / 360) * 1.8;
    const r = Math.sqrt(dx * dx + dz * dz);
    const d = r - front;
    if (d > 0.08 || d < -0.4) continue;
    heights[i] += Math.sin(d * 150) * Math.exp(-d * d / 0.0025) * amp * (1 + 2.6 * Math.exp(-d * d / 0.0003));
  }
}

// ------------------------------------------------------------------ reading + card
function showReading(q, kicker) {
  document.documentElement.style.setProperty('--mag', magCSS(q.mag));
  const n = $('[data-num]');
  n.textContent = q.mag.toFixed(1);
  n.classList.remove('hit'); void n.offsetWidth; n.classList.add('hit');
  $('[data-kicker]').textContent = kicker;
  $('[data-where]').textContent = q.place;
  $('[data-meta]').innerHTML = `Depth <b>${q.depth.toFixed(0)} km</b> · <b>${fmtUTC(q.time)}</b> UTC`;
}
const card = $('[data-card]');
const hit = { rows: null };
cv.addEventListener('pointermove', (ev) => {
  if (!hit.rows) return;
  let best = null, bd = 28 * 28;
  for (const e of quakes.values()) {
    const r = hit.rows.wallSlot - slotOf(e.q.time);
    const z = Math.min(1, (r + hit.rows.frac) / ROWS);
    const x = xAt(e.q.lon, z), y = rowY(z) - traceAmpPx(e, scaleAt(z), performance.now() / 1000) * 0.5;
    const d = (x - ev.clientX) ** 2 + (y - ev.clientY) ** 2;
    if (d < bd) { bd = d; best = { e, x, y }; }
  }
  if (!best) { card.classList.remove('on'); return; }
  const q = best.e.q;
  card.style.setProperty('--c', magCSS(q.mag));
  card.innerHTML = `<b>${q.mag.toFixed(1)}</b><h3>${q.place}</h3><dl><dt>Depth</dt><dd>${q.depth.toFixed(0)} km</dd><dt>UTC</dt><dd>${fmtUTC(q.time)}</dd><dt>Local</dt><dd>${fmtLocal(q.time)}</dd><dt>Reported</dt><dd>${ago(q.time)}</dd></dl><a href="${q.url}" target="_blank" rel="noopener">USGS event page ↗</a>`;
  card.classList.add('on');
  const cx = Math.min(W - 260, best.x + 16), cy = Math.max(10, best.y - 200);
  card.style.transform = `translate(${cx}px, ${cy}px)`;
});
cv.addEventListener('pointerleave', () => card.classList.remove('on'));

// ------------------------------------------------------------------ events
let largest = null;
function onEvent(ev) {
  const { q } = ev;
  const t = performance.now() / 1000;
  let e = quakes.get(q.id);
  if (!e) { e = { q, trace: makeTrace(q.mag, q.id, 260), born: null, flash: null }; quakes.set(q.id, e); }
  e.q = q;
  if (!largest || q.mag > largest.mag) largest = q;
  if (ev.kind === 'settle') { e.born = null; return; }
  if (ev.kind === 'flash') { e.born = t - 1; e.flash = t; return; }
  e.born = t;
  const wallSlot = slotOf(Date.now());
  const z = Math.min(1, (wallSlot - slotOf(q.time)) / ROWS);
  ripples.push({ lon: q.lon, z, t0: t, s: ev.major ? 1.6 : Math.min(1.2, 0.35 + 0.17 * Math.max(0, q.mag - 1)), red: ev.major });
  if (ev.trace || !ev.replay) {
    tagged = { id: q.id, t0: t };
    showReading(q, ev.debug ? 'Debug · re-playing a real report' : ev.replay ? `Replay · ${fmtUTC(q.time, false)} UTC` : `Just reported · ${ago(q.time)}`);
  }
}
const director = createDirector({ cap: isPhone ? 5 : 10, onEvent,
  onPhase: (p) => { statusUI.phase(p); if (p === 'live' && largest) showReading(largest, 'Largest in the past 24 h'); },
  onNote: (n) => { const el = $('[data-note]'); el.textContent = `+${n} while you were away`; el.classList.add('on'); setTimeout(() => el.classList.remove('on'), 6000); },
});
bindDebug(() => [...quakes.values()].map((e) => e.q), director);

startFeed({
  onInitial: (qs, generated) => director.begin(qs, generated, performance.now()),
  onArrivals: (qs, backlog) => director.arrive(qs, backlog),
  onUpdate: (q) => { const e = quakes.get(q.id); if (e) { e.q = q; e.trace = makeTrace(q.mag, q.id, 260); } },
  onStatus: (s) => statusUI.status(s),
});

let paused = false;
function frame(now) {
  if (!window.__pause) { director.tick(now); draw(now); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.__qp = { director, quakes };
