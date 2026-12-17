// THROWAWAY PROTOTYPE C: a full-screen recording drum. One line = 30 minutes.
import {
  startFeed, createDirector, bindStatus, bindDebug, reducedMotion, isPhone,
  magCSS, fmtUTC, fmtLocal, ago, placeShort, DAY_MS,
} from '../shared/feed.js';
import { makeTrace, traceLen, traceAmp } from '../shared/trace.js';

const $ = (s) => document.querySelector(s);
const top = $('.top');
const statusUI = bindStatus(top);
const cv = $('#drum');
const ctx = cv.getContext('2d');

const SLOT = 30 * 60 * 1000;
const DTH = (Math.PI / 2) / 52; // angle between lines on the drum

let W, H, DPR, g;
function layout() {
  DPR = Math.min(devicePixelRatio, 2);
  W = innerWidth; H = innerHeight;
  cv.width = W * DPR; cv.height = H * DPR;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  const phone = W < 700;
  const yC = phone ? H * 0.52 : H * 0.6;
  g = {
    phone, yC, R: yC - H * (phone ? 0.12 : 0.13),
    left: phone ? 14 : Math.max(86, W * 0.065), right: W - (phone ? 14 : Math.max(36, W * 0.03)),
    maxA: H * (phone ? 0.05 : 0.1), step: phone ? 3 : 2.5,
  };
}
addEventListener('resize', layout);
layout();

// ------------------------------------------------------------------ state
const marks = new Map();   // id -> { q, trace, w0 (write start s), wDur, flash }
const ripples = [];        // { x, y, t0, s }
let shown = null;          // displayed drum position (fractional slot), eases toward the clock
let shake = null;
let focus = null;
const labels = [];
const slotOf = (ms) => Math.floor(ms / SLOT);
const clockNow = (perf) => director.replayClock(perf) ?? Date.now();

function rowGeom(s, shift) {
  const phi = (shift - s) * DTH;
  return { phi, y: g.yC - g.R * Math.sin(phi), shade: Math.cos(phi) };
}
const xAt = (u) => g.left + u * (g.right - g.left);

function disp(x, y, t) {
  let d = 0;
  for (const r of ripples) {
    const age = t - r.t0;
    const front = age * (g.phone ? 420 : 640);
    const dist = Math.hypot((x - r.x) * 0.8, (y - r.y) * 1.25);
    const k = dist - front;
    if (k > 30 || k < -260) continue;
    const life = 1 - Math.min(1, Math.max(0, (age - 1.6) / 2.6));
    const fall = 1 / (1 + dist / 900);
    d += Math.sin(k * 0.11) * Math.exp(-(k * k) / 5200) * r.s * 9 * life * fall * (1 + 2 * Math.exp(-(k * k) / 300));
  }
  return d;
}

// ------------------------------------------------------------------ draw
const BG = '#07080A';
function draw(perf) {
  const t = perf / 1000;
  const clock = clockNow(perf);
  const cur = slotOf(clock);
  const penU = (clock - cur * SLOT) / SLOT;
  // the drum advances a line at a time; an M5+ rolls it back to that quake's line for a moment
  const target = focus && t < focus.until ? focus.slot : cur;
  if (shown == null) shown = target;
  shown += (target - shown) * (reducedMotion ? 1 : 1 - Math.exp(-(1 / 60) * 7));
  for (let i = ripples.length - 1; i >= 0; i--) if (t - ripples[i].t0 > 5) ripples.splice(i, 1);
  const jolt = shake ? Math.sin((t - shake.t0) * 48) * 5 * Math.exp(-(t - shake.t0) * 3.2) : 0;

  ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.translate(0, jolt);

  const start = slotOf(director.replayStartFeed ?? clock - DAY_MS);
  const hasRip = ripples.length > 0;
  // rows from the back of the drum (oldest) to the front; then future paper
  for (let s = cur - 52; s <= cur + 30; s++) {
    const { phi, y, shade } = rowGeom(s, shown);
    if (phi > Math.PI / 2 || phi < -Math.PI * 0.32) continue;
    const vis = Math.max(0, shade) * (phi < 0 ? Math.max(0, 1 + phi / 0.36) * 0.7 : 1);
    if (vis < 0.03) continue;
    const written = s < cur ? 1 : s === cur ? penU : 0;
    const old = s < start;
    // ruling of the paper (future and the unwritten end of the current line)
    if (written < 1) {
      ctx.strokeStyle = `rgba(237,230,214,${(0.11 * vis).toFixed(3)})`;
      ctx.setLineDash([1, 5]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(xAt(written), y); ctx.lineTo(xAt(1), y); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (written > 0 && !old) {
      const a = 0.12 + 0.6 * Math.pow(vis, 2.2) * (s === cur ? 1.3 : 1);
      ctx.strokeStyle = `rgba(237,230,214,${Math.min(0.95, a).toFixed(3)})`;
      ctx.lineWidth = s === cur ? 1.4 : 1;
      ctx.beginPath();
      if (!hasRip) { ctx.moveTo(xAt(0), y); ctx.lineTo(xAt(written), y); }
      else {
        const x1 = xAt(written);
        for (let x = xAt(0); x <= x1; x += g.step * 2) {
          const yy = y + disp(x, y, t);
          x === xAt(0) ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy);
        }
      }
      ctx.stroke();
    }
    // hour labels
    const gap = g.R * DTH * Math.max(0, shade);
    if (!g.phone && s % 2 === 0 && gap > 7 && !old && written > 0) {
      ctx.fillStyle = `rgba(237,230,214,${(0.18 + 0.5 * vis * vis).toFixed(3)})`;
      ctx.font = '10px "DM Mono"'; ctx.textAlign = 'right';
      ctx.fillText(fmtUTC(s * SLOT, false), g.left - 14, y + 3);
    }
  }

  // quake marks (signed traces, drawn where and when the quake happened)
  ctx.lineJoin = 'round';
  labels.length = 0;
  const ordered = [...marks.values()].sort((a, b) => b.q.mag - a.q.mag);
  for (const m of ordered) drawMark(m, t, cur, penU);

  // the pen at now, on the front line
  const pen = rowGeom(cur, shown);
  const px = xAt(penU);
  ctx.strokeStyle = 'rgba(237,230,214,.35)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(px, pen.y - 34); ctx.lineTo(px, pen.y - 4); ctx.stroke();
  ctx.fillStyle = '#EDE6D6'; ctx.beginPath(); ctx.arc(px, pen.y, 2.6, 0, 7); ctx.fill();
  ctx.font = '10px "DM Mono"'; ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(237,230,214,.7)';
  ctx.fillText(director.phase === 'replay' ? fmtUTC(clock, false) + ' UTC' : 'NOW ' + fmtUTC(clock, false), px + 8, pen.y - 26);

  ctx.restore();
  // drum lighting: the top falls into shadow
  const gr = ctx.createLinearGradient(0, 0, 0, g.yC - g.R * 0.55);
  gr.addColorStop(0, 'rgba(7,8,10,.92)'); gr.addColorStop(1, 'rgba(7,8,10,0)');
  ctx.fillStyle = gr; ctx.fillRect(0, 0, W, g.yC - g.R * 0.55);
}

function drawMark(m, t, cur, penU) {
  const q = m.q;
  const s = slotOf(q.time);
  const u0 = (q.time - s * SLOT) / SLOT;
  const wu = ((0.6 + 3.4 * traceLen(q.mag)) / 30) * (g.phone ? 0.55 : 1);
  const prog = m.w0 == null ? 1 : Math.min(1, (t - m.w0) / m.wDur);
  const n = m.trace.length;
  const nDraw = Math.max(1, Math.floor(prog * (n - 1)));
  const col = magCSS(q.mag);
  let tip = null;
  // the mark can run past the end of a line: continue it at the start of the next, like paper does
  for (const part of [0, 1]) {
    const row = s + part;
    const { phi, y, shade } = rowGeom(row, shown);
    if (phi > Math.PI / 2 || phi < -0.4) continue;
    const vis = Math.max(0, shade) * (phi < 0 ? Math.max(0, 1 + phi / 0.36) : 1);
    const amp = g.maxA * Math.max(0, shade);
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < nDraw; i++) {
      const u = u0 + (i / (n - 1)) * wu - part;
      if (u < 0 || u > 1) continue;
      const x = xAt(u);
      const yy = y - m.trace[i] * amp + (ripples.length ? disp(x, y, t) : 0);
      started ? ctx.lineTo(x, yy) : (ctx.moveTo(x, yy), (started = true));
      tip = { x, y: yy };
    }
    if (!started) continue;
    const fl = m.flash != null ? Math.max(0, 1 - (t - m.flash) / 0.45) : 0;
    ctx.strokeStyle = fl > 0 ? `rgba(255,240,215,${0.6 + 0.4 * fl})` : col;
    ctx.globalAlpha = (0.25 + 0.75 * Math.pow(vis, 1.5)) * (q.mag < 2.5 ? 0.5 : 1);
    ctx.lineWidth = q.mag >= 4.5 ? 1.4 : 1.1;
    ctx.stroke();
    // label the bigger ones
    if (part === 0 && q.mag >= 2.5 && vis > 0.55 && prog > 0.3) {
      ctx.globalAlpha = Math.min(1, vis * 1.2) * Math.min(1, (prog - 0.3) * 3);
      ctx.font = '400 22px "League Gothic"'; ctx.textAlign = 'left'; ctx.fillStyle = col;
      const x = xAt(u0), yl = y - Math.min(g.maxA * vis * traceAmp(q.mag) * 0.9, 90) - 10;
      const w = ctx.measureText(q.mag.toFixed(1)).width;
      ctx.font = '10px "DM Mono"';
      const name = placeShort(q.place).toUpperCase();
      const box = { x0: x - 2, x1: x + w + 10 + ctx.measureText(name).width, y0: yl - 20, y1: yl + 3 };
      if (box.x1 <= W && !labels.some((b) => b.x0 < box.x1 && box.x0 < b.x1 && b.y0 < box.y1 && box.y0 < b.y1)) {
        labels.push(box);
        ctx.font = '400 22px "League Gothic"'; ctx.fillStyle = col; ctx.fillText(q.mag.toFixed(1), x, yl);
        ctx.font = '10px "DM Mono"'; ctx.fillStyle = 'rgba(237,230,214,.8)'; ctx.fillText(name, x + w + 6, yl - 2);
      }
    }
    ctx.globalAlpha = 1;
  }
  // the stylus arm while the needle is still scratching
  if (tip && prog < 1 && m.wDur > 1) {
    ctx.strokeStyle = 'rgba(237,230,214,.55)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(tip.x, 0); ctx.lineTo(tip.x, tip.y - 3); ctx.stroke();
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(tip.x, tip.y, 3, 0, 7); ctx.fill();
  }
}

// ------------------------------------------------------------------ reading
function showReading(q, kicker) {
  document.documentElement.style.setProperty('--mag', magCSS(q.mag));
  const n = $('[data-num]');
  n.textContent = q.mag.toFixed(1);
  n.classList.remove('hit'); void n.offsetWidth; n.classList.add('hit');
  $('[data-kicker]').textContent = kicker;
  $('[data-where]').textContent = q.place;
  $('[data-meta]').innerHTML = `Depth <b>${q.depth.toFixed(0)} km</b> · <b>${fmtUTC(q.time)}</b> UTC · ${fmtLocal(q.time)} · <a href="${q.url}" style="color:inherit;pointer-events:auto" target="_blank" rel="noopener">USGS ↗</a>`;
}

// ------------------------------------------------------------------ events
let largest = null;
function onEvent(ev) {
  const { q } = ev;
  const t = performance.now() / 1000;
  let m = marks.get(q.id);
  if (!m) { m = { q, trace: makeTrace(q.mag, q.id, 320), w0: null, wDur: 0, flash: null }; marks.set(q.id, m); }
  m.q = q;
  if (!largest || q.mag > largest.mag) largest = q;
  if (ev.kind === 'settle') return;
  if (ev.kind === 'flash') { m.flash = t; return; }
  m.w0 = t;
  m.wDur = ev.replay && !ev.trace ? 0.35 : ev.replay ? 1.1 : 2.6; // the needle scratches it out
  // ripple from where the mark sits on the drum
  const s = slotOf(q.time);
  const u0 = (q.time - s * SLOT) / SLOT;
  const yy = g.yC - g.R * Math.sin((shown - s) * DTH);
  ripples.push({ x: xAt(u0), y: yy, t0: t, s: ev.major ? 2.2 : Math.min(1.3, 0.3 + 0.2 * Math.max(0, q.mag - 1)) });
  if (ev.major && !ev.replay) { focus = { slot: s, until: t + 7 }; m.w0 = t + 1.1; shake = { t0: t + 1.1 }; ripples[ripples.length - 1].t0 = t + 1.1; ripples[ripples.length - 1].y = g.yC; }
  else if (ev.major) shake = { t0: t };
  if (ev.trace || !ev.replay) {
    showReading(q, ev.debug ? 'Debug · re-playing a real report' : ev.replay ? `Replay · ${fmtUTC(q.time, false)} UTC` : `Just reported · ${ago(q.time)}`);
  }
}
const director = createDirector({ cap: isPhone ? 5 : 10, onEvent,
  onPhase: (p) => { statusUI.phase(p); if (p === 'live' && largest) showReading(largest, 'Largest in the past 24 h'); },
  onNote: (n) => { const el = $('[data-note]'); el.textContent = `+${n} while you were away`; el.classList.add('on'); setTimeout(() => el.classList.remove('on'), 6000); },
});
bindDebug(() => [...marks.values()].map((m) => m.q), director);

startFeed({
  onInitial: (qs, generated) => { director.replayStartFeed = generated - DAY_MS; director.begin(qs, generated, performance.now()); shown = null; },
  onArrivals: (qs, backlog) => director.arrive(qs, backlog),
  onUpdate: (q) => { const m = marks.get(q.id); if (m) { m.q = q; m.trace = makeTrace(q.mag, q.id, 320); } },
  onStatus: (s) => statusUI.status(s),
});

function frame(now) {
  if (!window.__pause) { director.tick(now); draw(now); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.__qp = { director, marks };
