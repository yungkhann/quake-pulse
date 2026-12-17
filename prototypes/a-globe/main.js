// THROWAWAY PROTOTYPE A: particle globe with shockwaves and spikes.
import * as THREE from 'three';
import { geoEquirectangular, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import {
  startFeed, createDirector, bindStatus, bindDebug, reducedMotion, isPhone,
  magRGB, magCSS, fmtUTC, fmtLocal, ago, placeShort, DAY_MS, POLL_MS,
} from '../shared/feed.js';
import { makeTrace, traceLen } from '../shared/trace.js';

const ui = document.querySelector('.ui');
const $ = (s) => document.querySelector(s);
const statusUI = bindStatus(ui);

// ---------------------------------------------------------------- three setup
const canvas = $('#globe');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x07080a, 1);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 60);
const globe = new THREE.Group();
scene.add(globe);

const lonLatToVec = (lon, lat, r = 1) => {
  const la = (lat * Math.PI) / 180, lo = (lon * Math.PI) / 180;
  return new THREE.Vector3(Math.cos(la) * Math.sin(lo) * r, Math.sin(la) * r, Math.cos(la) * Math.cos(lo) * r);
};

// dark body of the planet with a faint limb so the sphere reads
const body = new THREE.Mesh(
  new THREE.SphereGeometry(0.992, 96, 64),
  new THREE.ShaderMaterial({
    vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `varying vec3 vN; varying vec3 vV; void main(){ float f = 1. - max(dot(vN, vV), 0.); vec3 c = mix(vec3(.031,.035,.043), vec3(.93,.90,.84)*.16, pow(f, 3.5)); gl_FragColor = vec4(c, 1.); }`,
  }),
);
globe.add(body);

// ---------------------------------------------------------------- ripples (uniform slots)
const RIP = 16;
const shared = {
  uTime: { value: 0 },
  uRip: { value: Array.from({ length: RIP }, () => new THREE.Vector4(0, 0, 1, -999)) },
  uRipP: { value: Array.from({ length: RIP }, () => new THREE.Vector4(0, 0, 0, 0)) },
  uDpr: { value: renderer.getPixelRatio() },
  uScale: { value: 1 },
};
const RIPPLE_GLSL = /* glsl */ `
uniform float uTime; uniform vec4 uRip[${RIP}]; uniform vec4 uRipP[${RIP}];
// returns x: displacement, y: heat, z: redness
vec3 shock(vec3 n){
  vec3 o = vec3(0.);
  for(int i=0;i<${RIP};i++){
    if(uRipP[i].z < .5) continue;
    float age = uTime - uRip[i].w;
    if(age < 0. || age > 9.) continue;
    float s = uRipP[i].x;
    float ang = acos(clamp(dot(n, uRip[i].xyz), -1., 1.));
    float reach = mix(exp(-ang / (.25 + 2.6*s)), 1., s*s*.55);
    float life = 1. - smoothstep(4.5, 9., age);
    float dS = ang - age*.62;                // the main front, reaches the far side in ~5 s
    float ring = exp(-dS*dS/.005);
    float wake = dS < 0. ? sin(dS*34.)*exp(dS*5.)*.55 : 0.;
    float dP = ang - age*1.15;                // a faster, fainter precursor
    float pre = exp(-dP*dP/.0016)*.35;
    float k = reach*life*s;
    o.x += (ring + wake)*k*.055 + pre*k*.02;
    float h = (ring + abs(wake)*.6 + pre)*k;
    o.y += h;
    o.z = max(o.z, uRipP[i].y*h);
  }
  return o;
}`;

// ---------------------------------------------------------------- particles
async function buildLand() {
  const topo = await fetch('https://cdn.jsdelivr.net/npm/world-atlas@2/land-50m.json').then((r) => r.json());
  const land = feature(topo, topo.objects.land);
  const W = 2048, H = 1024;
  const c = new OffscreenCanvas(W, H);
  const ctx = c.getContext('2d');
  const proj = geoEquirectangular().scale(W / (2 * Math.PI)).translate([W / 2, H / 2]);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  geoPath(proj, ctx)(land);
  ctx.fill();
  const img = ctx.getImageData(0, 0, W, H).data;
  const at = (lon, lat) => {
    const x = Math.min(W - 1, Math.max(0, Math.floor(((lon + 180) / 360) * W)));
    const y = Math.min(H - 1, Math.max(0, Math.floor(((90 - lat) / 180) * H)));
    return img[(y * W + x) * 4] > 127;
  };
  return at;
}

function buildParticles(isLand) {
  const N = isPhone ? 90000 : 180000;
  const pos = [], land = [], seed = [];
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) {
    const y = 1 - (2 * (i + 0.5)) / N;
    const r = Math.sqrt(1 - y * y);
    const th = i * ga;
    const x = Math.cos(th) * r, z = Math.sin(th) * r;
    const lat = (Math.asin(y) * 180) / Math.PI;
    const lon = (Math.atan2(x, z) * 180) / Math.PI;
    const h = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
    const L = isLand(lon, lat);
    let coast = 0;
    if (L) {
      const d = 0.9;
      if (!isLand(lon + d, lat) || !isLand(lon - d, lat) || !isLand(lon, lat + d) || !isLand(lon, lat - d)) coast = 1;
    } else if (h > 0.34) continue;
    pos.push(x, y, z);
    land.push(L ? (coast ? 2 : 1) : 0);
    seed.push(h);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aLand', new THREE.Float32BufferAttribute(land, 1));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: shared,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      ${RIPPLE_GLSL}
      uniform float uDpr; uniform float uScale;
      attribute float aLand; attribute float aSeed;
      varying vec3 vC; varying float vA;
      void main(){
        vec3 n = normalize(position);
        vec3 s = shock(n);
        vec3 p = n*(1. + s.x);
        vec4 mv = modelViewMatrix*vec4(p,1.);
        float facing = dot(normalize(normalMatrix*n), normalize(-mv.xyz));
        float isL = step(.5, aLand); float isC = step(1.5, aLand);
        float base = mix(.1, mix(.62, 1., isC), isL);
        base *= .75 + .25*aSeed;
        float heat = clamp(s.y, 0., 1.4);
        vec3 bone = vec3(.929,.902,.839), amber = vec3(1.,.69,0.), red = vec3(1.,.231,.129);
        vec3 hot = mix(amber, red, clamp(s.z/(s.y+1e-3), 0., 1.));
        vC = mix(bone, hot, clamp(heat*1.6, 0., 1.));
        vA = base * smoothstep(-.05, .35, facing) * (1. + heat*1.8);
        gl_PointSize = (mix(1.0, 1.9, isL) + heat*2.8) * uDpr * uScale * (4.6 / -mv.z);
        gl_Position = projectionMatrix*mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vC; varying float vA;
      void main(){ vec2 c = gl_PointCoord-.5; float d = dot(c,c); if(d>.25) discard; gl_FragColor = vec4(vC, vA*smoothstep(.25,.05,d)); }`,
  });
  const pts = new THREE.Points(g, m);
  globe.add(pts);
}

// ---------------------------------------------------------------- plate hairlines
async function buildPlates() {
  const gj = await fetch('https://raw.githubusercontent.com/fraxen/tectonicplates/master/GeoJSON/PB2002_boundaries.json').then((r) => r.json());
  const v = [];
  for (const f of gj.features) {
    const lines = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
    for (const line of lines) {
      for (let i = 0; i < line.length - 1; i++) {
        const [a, b] = [line[i], line[i + 1]];
        if (Math.abs(a[0] - b[0]) > 180) continue;
        const A = lonLatToVec(a[0], a[1], 1.003), B = lonLatToVec(b[0], b[1], 1.003);
        v.push(A.x, A.y, A.z, B.x, B.y, B.z);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  const m = new THREE.ShaderMaterial({
    uniforms: shared, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `${RIPPLE_GLSL}
      varying float vA; varying float vH;
      void main(){ vec3 n = normalize(position); vec3 s = shock(n); vec4 mv = modelViewMatrix*vec4(n*(1.003+s.x),1.);
        float facing = dot(normalize(normalMatrix*n), normalize(-mv.xyz)); vA = smoothstep(0., .4, facing); vH = s.y; gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `varying float vA; varying float vH; void main(){ gl_FragColor = vec4(mix(vec3(1.,.69,0.)*.55, vec3(1.,.69,0.), clamp(vH,0.,1.)), vA*(.42 + vH*.8)); }`,
  });
  globe.add(new THREE.LineSegments(g, m));
}

// ---------------------------------------------------------------- spikes (one column of particles per quake)
const K = 40, MAXQ = 1600;
const spike = {
  pos: new Float32Array(MAXQ * K * 3), t: new Float32Array(MAXQ * K), mag: new Float32Array(MAXQ * K),
  start: new Float32Array(MAXQ * K).fill(-999), kind: new Float32Array(MAXQ * K), born: new Float32Array(MAXQ * K),
  count: 0, index: new Map(),
};
const sg = new THREE.BufferGeometry();
const sAttr = {
  position: new THREE.BufferAttribute(spike.pos, 3), aT: new THREE.BufferAttribute(spike.t, 1),
  aMag: new THREE.BufferAttribute(spike.mag, 1), aStart: new THREE.BufferAttribute(spike.start, 1),
  aKind: new THREE.BufferAttribute(spike.kind, 1), aBorn: new THREE.BufferAttribute(spike.born, 1),
};
for (const [k, a] of Object.entries(sAttr)) { a.setUsage(THREE.DynamicDrawUsage); sg.setAttribute(k, a); }
sg.setDrawRange(0, 0);
const spikeMat = new THREE.ShaderMaterial({
  uniforms: { ...shared, uNowFeed: { value: 0 } },
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: /* glsl */ `
    uniform float uTime; uniform float uDpr; uniform float uScale; uniform float uNowFeed;
    attribute float aT; attribute float aMag; attribute float aStart; attribute float aKind; attribute float aBorn;
    varying vec3 vC; varying float vA;
    float easeOutBack(float x){ float c1=1.70158, c3=c1+1.; return 1.+c3*pow(x-1.,3.)+c1*pow(x-1.,2.); }
    void main(){
      vec3 n = normalize(position);
      float age = uTime - aStart;
      float act = 0.;
      if(age >= 0.){
        float rise = aKind > .5 ? easeOutBack(clamp(age/.7, 0., 1.)) : clamp(age/.12, 0., 1.);
        float hold = aKind > .5 ? 1. - smoothstep(3.8, 5.5, age) : 1. - smoothstep(.15, .9, age);
        act = rise*hold;
      }
      float m = max(aMag, 0.);
      float hS = .012 + .009*m;                         // settled pin
      float hA = aKind > .5 ? .09 + .07*max(m-2.,0.) : hS*2.2; // risen spike
      float h = mix(hS, hA, act);
      vec4 mv = modelViewMatrix*vec4(n*(1.004 + aT*h), 1.);
      float facing = dot(normalize(normalMatrix*n), normalize(-mv.xyz));
      float t = clamp((m-2.)/4., 0., 1.);
      vec3 col = mix(vec3(1.,.69,0.), vec3(1.,.231,.129), t);
      float ageH = (uNowFeed - aBorn)/86400000.;           // fade with age over the day
      float fade = mix(1., .35, clamp(ageH, 0., 1.));
      vC = mix(col, vec3(1.,.95,.85), act*aT*aT*.6);
      vA = smoothstep(-.05, .3, facing) * fade * (.5 + .5*aT) * mix(.16, 1.6, act);
      gl_PointSize = (2.1 + 1.6*aT*act + .3*m) * uDpr * uScale * (4.6 / -mv.z);
      gl_Position = projectionMatrix*mv;
    }`,
  fragmentShader: `varying vec3 vC; varying float vA; void main(){ vec2 c = gl_PointCoord-.5; float d = dot(c,c); if(d>.25) discard; gl_FragColor = vec4(vC, vA*smoothstep(.25,.02,d)); }`,
});
globe.add(new THREE.Points(sg, spikeMat));

function ensureSpike(q) {
  let i = spike.index.get(q.id);
  if (i == null) {
    if (spike.count >= MAXQ) return null;
    i = spike.count++;
    spike.index.set(q.id, i);
    const v = lonLatToVec(q.lon, q.lat);
    for (let k = 0; k < K; k++) {
      const j = i * K + k;
      spike.pos.set([v.x, v.y, v.z], j * 3);
      spike.t[j] = k / (K - 1);
      spike.born[j] = q.time;
    }
    sg.setDrawRange(0, spike.count * K);
  }
  for (let k = 0; k < K; k++) spike.mag[i * K + k] = q.mag;
  for (const a of Object.values(sAttr)) a.needsUpdate = true;
  return i;
}
function fireSpike(q, kind, t) {
  const i = ensureSpike(q);
  if (i == null) return;
  for (let k = 0; k < K; k++) { spike.start[i * K + k] = t; spike.kind[i * K + k] = kind; }
  sAttr.aStart.needsUpdate = sAttr.aKind.needsUpdate = true;
}

// ---------------------------------------------------------------- view: drag, drift, turn-to
const view = { lon: 150, lat: 18, vLon: 0, vLat: 0, drag: null, lastInput: -1e9, tween: null };
const D2R = Math.PI / 180;
canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); view.drag = { x: e.clientX, y: e.clientY }; view.tween = null; view.lastInput = performance.now(); });
canvas.addEventListener('pointermove', (e) => {
  if (!view.drag) return;
  const k = 0.25 / Math.max(0.6, shared.uScale.value);
  const dx = e.clientX - view.drag.x, dy = e.clientY - view.drag.y;
  view.drag = { x: e.clientX, y: e.clientY };
  view.vLon = -dx * k; view.vLat = dy * k;
  view.lon += view.vLon; view.lat = Math.max(-70, Math.min(70, view.lat + view.vLat));
  view.lastInput = performance.now();
});
const endDrag = () => { view.drag = null; };
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
addEventListener('keydown', (e) => {
  const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, 8], ArrowDown: [0, -8] }[e.key];
  if (step && !e.target.closest('input, textarea')) { turnTo(view.lon + step[0], view.lat + step[1], 0.5); view.lastInput = performance.now(); }
});
function turnTo(lon, lat, dur = 1.5) {
  let d = ((lon - view.lon + 540) % 360) - 180;
  view.tween = { fromLon: view.lon, fromLat: view.lat, dLon: d, toLat: Math.max(-55, Math.min(55, lat)), t0: performance.now(), dur: dur * 1000 };
}
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

// ---------------------------------------------------------------- layout
function layout() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  const tan = Math.tan((camera.fov / 2) * D2R);
  let dist, shiftX = 0, shiftY = 0;
  if (w > 700) {
    dist = Math.max(1 / (0.76 * tan), 1 / (0.5 * tan * camera.aspect));
    shiftX = -w * 0.035;
    shiftY = h * 0.035;
  } else {
    dist = 1 / (0.86 * tan * camera.aspect);
    shiftY = h * 0.16;
  }
  camera.position.set(0, 0, dist);
  camera.setViewOffset(w, h, shiftX, shiftY, w, h);
  camera.updateProjectionMatrix();
  shared.uScale.value = Math.min(1.25, Math.max(0.65, h / 900)) * (4.6 / dist) * 1.1;
  sizeStrip();
}
addEventListener('resize', layout);

// ---------------------------------------------------------------- trace strip (2D)
const strip = { c: $('#trace'), marks: [], speed: isPhone ? 42 : 64 };
strip.ctx = strip.c.getContext('2d');
function sizeStrip() {
  const r = strip.c.getBoundingClientRect();
  const d = Math.min(devicePixelRatio, 2);
  strip.c.width = Math.max(1, r.width * d); strip.c.height = Math.max(1, r.height * d);
  strip.d = d;
}
function addTrace(q, now) {
  const dur = (reducedMotion ? 0.001 : 2.8) * traceLen(q.mag);
  strip.marks.push({ q, t0: now, dur, s: makeTrace(q.mag, q.id, 600), still: reducedMotion });
  if (strip.marks.length > 24) strip.marks.shift();
}
function drawStrip(now) {
  const { ctx, c, d, speed } = strip;
  const W = c.width, H = c.height;
  ctx.clearRect(0, 0, W, H);
  const mid = H * 0.62, amp = H * 0.5, nx = W * 0.9;
  const xAt = (t) => nx - (now - t) * speed * d;
  // time ticks every 10 s of wall time, so the paper visibly moves even when flat
  ctx.fillStyle = 'rgba(237,230,214,.25)';
  for (let t = Math.floor(now / 10) * 10; xAt(t) > 0; t -= 10) ctx.fillRect(xAt(t), mid + 6 * d, 1 * d, 5 * d);
  // flat line + marks
  ctx.lineWidth = 1.2 * d; ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(237,230,214,.55)';
  ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(nx, mid); ctx.stroke();
  let needleY = mid, labelEdge = -1e9;
  for (const m of strip.marks) {
    const w = m.still ? 2.8 * traceLen(m.q.mag) * speed * d : m.dur * speed * d;
    const x0 = m.still ? nx - w : xAt(m.t0);
    if (x0 + w < 0) continue;
    const prog = m.still ? 1 : Math.min(1, (now - m.t0) / m.dur);
    const n = Math.floor(prog * (m.s.length - 1));
    ctx.strokeStyle = magCSS(m.q.mag);
    ctx.beginPath(); ctx.moveTo(x0, mid);
    for (let i = 0; i <= n; i++) ctx.lineTo(x0 + (i / (m.s.length - 1)) * w, mid - m.s[i] * amp);
    ctx.stroke();
    if (prog < 1) needleY = mid - m.s[n] * amp;
    ctx.fillStyle = magCSS(m.q.mag, 0.9);
    ctx.font = `${10 * d}px "JetBrains Mono"`;
    ctx.font = `${10 * d}px "JetBrains Mono"`;
    const label = `M${m.q.mag.toFixed(1)} ${placeShort(m.q.place).toUpperCase()}`;
    const lw = ctx.measureText(label).width;
    if (x0 > labelEdge + 12 * d) { ctx.fillText(label, x0, H - 2 * d); labelEdge = x0 + lw; }
  }
  // needle
  ctx.strokeStyle = 'rgba(237,230,214,.9)'; ctx.lineWidth = 1 * d;
  ctx.beginPath(); ctx.moveTo(nx, 16 * d); ctx.lineTo(nx, needleY); ctx.stroke();
  ctx.fillStyle = '#EDE6D6'; ctx.beginPath(); ctx.arc(nx, needleY, 2.4 * d, 0, 7); ctx.fill();
}

// ---------------------------------------------------------------- hero + list
const all = new Map();
function showQuake(q, kicker) {
  ui.style.setProperty('--mag', magCSS(q.mag));
  const mag = $('[data-mag]');
  mag.textContent = q.mag.toFixed(1);
  mag.classList.remove('hit'); void mag.offsetWidth; mag.classList.add('hit');
  $('[data-kicker]').textContent = kicker;
  $('[data-place]').textContent = q.place;
  $('[data-meta]').innerHTML =
    `<span>Magnitude <b>${q.mag.toFixed(1)} ${q.magType || ''}</b></span><span>Depth <b>${q.depth.toFixed(0)} km</b></span><span><b>${fmtUTC(q.time)}</b> UTC</span>` +
    `<span>${fmtLocal(q.time)}</span><span><a href="${q.url}" target="_blank" rel="noopener">USGS event page ↗</a></span>`;
}
function renderList(newId) {
  const list = [...all.values()].sort((a, b) => b.time - a.time).slice(0, 8);
  $('[data-count]').textContent = `${all.size} in 24 h`;
  const ol = $('[data-list]');
  ol.innerHTML = list.map((q) => `<li data-id="${q.id}" class="${q.id === newId ? 'new' : ''}" style="--c:${magCSS(q.mag)}"><b style="color:${magCSS(q.mag)}">${q.mag.toFixed(1)}</b><span>${placeShort(q.place)}</span><i>${fmtUTC(q.time, false)}</i></li>`).join('');
}
$('[data-list]').addEventListener('click', (e) => {
  const li = e.target.closest('li'); if (!li) return;
  const q = all.get(li.dataset.id); if (!q) return;
  turnTo(q.lon, q.lat - 24, 1.2); view.lastInput = performance.now();
  showQuake(q, 'Selected');
  fireSpike(q, 1, shared.uTime.value);
});

// ---------------------------------------------------------------- events
let slot = 0;
function addRipple(q, t, major) {
  let best = 0, bestAge = -1;
  for (let i = 0; i < RIP; i++) {
    const age = shared.uRipP.value[i].z < 0.5 ? 1e9 : t - shared.uRip.value[i].w;
    if (age > bestAge) { bestAge = age; best = i; }
  }
  slot = best;
  const v = lonLatToVec(q.lon, q.lat);
  shared.uRip.value[slot].set(v.x, v.y, v.z, t);
  const s = Math.min(1, Math.max(0.16, 0.22 + 0.16 * (q.mag - 2)));
  shared.uRipP.value[slot].set(major ? 1 : s, major ? 1 : Math.min(1, Math.max(0, (q.mag - 2) / 4)), 1, 0);
}

let largest = null;
// a small tag that rides the tip of the active spike
const tag = document.createElement('div');
tag.className = 'tag'; document.body.append(tag);
let tagged = null;
function placeTag() {
  if (!tagged || shared.uTime.value - tagged.t > 5.2) { tag.classList.remove('on'); return; }
  const m = Math.max(0, tagged.q.mag);
  const v = lonLatToVec(tagged.q.lon, tagged.q.lat, 1.004 + 0.09 + 0.07 * Math.max(m - 2, 0)).applyMatrix4(globe.matrixWorld);
  const facing = v.clone().normalize().dot(camera.position.clone().sub(v).normalize());
  v.project(camera);
  const tx = (v.x * 0.5 + 0.5) * innerWidth, flip = tx > innerWidth - 240;
  tag.classList.toggle('flip', flip);
  tag.style.transform = `translate(${flip ? tx - tag.offsetWidth : tx}px, ${(-v.y * 0.5 + 0.5) * innerHeight}px)`;
  tag.classList.toggle('on', facing > 0.05 && shared.uTime.value - tagged.t > 0.5);
}
function onEvent(ev) {
  const { q } = ev;
  const isNew = !all.has(q.id);
  all.set(q.id, q);
  if (!largest || q.mag > largest.mag) largest = q;
  const t = shared.uTime.value;
  if (ev.kind === 'settle') { ensureSpike(q); }
  else if (ev.kind === 'flash') { ensureSpike(q); fireSpike(q, 0, t); }
  else {
    const delay = ev.major && !ev.replay ? 1.1 : 0;
    if (ev.major) turnTo(q.lon, q.lat - 24, ev.replay ? 0.9 : 1.4);
    ensureSpike(q);
    setTimeout(() => { const tt = shared.uTime.value; addRipple(q, tt, ev.major); fireSpike(q, 1, tt);
      if (ev.trace || !ev.replay) { tagged = { q, t: tt }; tag.style.setProperty('--c', magCSS(q.mag)); tag.innerHTML = `<b>${q.mag.toFixed(1)}</b><span>${placeShort(q.place)}</span>`; } }, delay * 1000);
  }
  if (ev.trace) addTrace(q, t + (ev.major && !ev.replay ? 1.1 : 0));
  if (ev.trace || (!ev.replay && ev.kind !== 'settle')) showQuake(q, ev.debug ? 'Debug · re-playing a real report' : ev.replay ? 'Replay · ' + fmtUTC(q.time, false) + ' UTC' : 'Just reported · ' + ago(q.time));
  if (!ev.replay || isNew) renderList(ev.replay ? null : q.id);
}
const director = createDirector({ cap: isPhone ? 5 : 10, onEvent,
  onPhase: (p) => {
    statusUI.phase(p);
    if (p === 'live' && largest) showQuake(largest, 'Largest in the past 24 h');
  },
  onNote: (n) => { const el = $('[data-note]'); el.textContent = `+${n} while you were away`; el.classList.add('on'); setTimeout(() => el.classList.remove('on'), 6000); },
});
bindDebug(() => all.values(), director);

// ---------------------------------------------------------------- go
layout();
const t0 = performance.now();
let ready = false;
Promise.all([buildLand().then(buildParticles), buildPlates()]).then(() => {
  ready = true;
  startFeed({
    onInitial: (quakes, generated) => {
      const big = [...quakes].sort((a, b) => b.mag - a.mag)[0];
      if (big) { view.lon = big.lon - 25; view.lat = Math.max(-40, Math.min(40, big.lat)); }
      director.begin(quakes, generated, performance.now());
    },
    onArrivals: (qs, backlog) => director.arrive(qs, backlog),
    onUpdate: (q) => { ensureSpike(q); renderList(); },
    onStatus: (s) => { statusUI.status(s); lastChecked = s.checked; },
  });
});

let last = performance.now(), clock = 0, lastChecked = 0;
const meter = $('[data-meter]');
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (window.__pause) { requestAnimationFrame(frame); return; }
  clock += dt; shared.uTime.value = clock;
  spikeMat.uniforms.uNowFeed.value = Date.now();
  director.tick(now);
  const k = director.phase === 'replay' ? director.replayProgress(now)
    : lastChecked ? Math.min(1, (Date.now() - lastChecked) / POLL_MS) : 0;
  meter.style.setProperty('--k', k.toFixed(4));
  // view
  if (view.tween) {
    const k = Math.min(1, (now - view.tween.t0) / view.tween.dur), e = ease(k);
    view.lon = view.tween.fromLon + view.tween.dLon * e;
    view.lat = view.tween.fromLat + (view.tween.toLat - view.tween.fromLat) * e;
    if (k >= 1) view.tween = null;
  } else if (!view.drag) {
    view.vLon *= 0.94; view.vLat *= 0.94;
    view.lon += view.vLon; view.lat = Math.max(-70, Math.min(70, view.lat + view.vLat));
    if (!reducedMotion && now - view.lastInput > 3500) view.lon += 3 * dt; // slow idle drift
  }
  globe.rotation.set(view.lat * D2R, -view.lon * D2R, 0);
  for (let i = 0; i < RIP; i++) if (shared.uRipP.value[i].z > 0.5 && shared.uTime.value - shared.uRip.value[i].w > 9.5) shared.uRipP.value[i].z = 0;
  if (ready) renderer.render(scene, camera);
  drawStrip(shared.uTime.value);
  placeTag();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.__qp = { director, all, view, shared };
