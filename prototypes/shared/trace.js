// THROWAWAY PROTOTYPE CODE.
// A stylised trace drawn from a quake's reported magnitude. It is NOT a seismogram:
// the shape is fixed (P onset, S burst, coda) and seeded by the event id so the
// same quake always draws the same mark. Only the amplitude and length carry data.

export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 0..1 amplitude from magnitude (log-like, capped). M2.5 ~0.1, M5 ~0.53, M6+ 1. */
export function traceAmp(mag) { return Math.min(1, 0.1 * Math.pow(1.95, Math.max(0, mag) - 2.5)); }
/** relative length of the mark, 0.35..1 */
export function traceLen(mag) { return Math.min(1, 0.35 + 0.11 * Math.max(0, mag - 1)); }

/** n samples in [-amp, amp] */
export function makeTrace(mag, id, n = 400) {
  const r = rng(hash(id));
  const amp = traceAmp(mag);
  const f1 = 34 + r() * 14 - Math.min(10, mag * 1.5);
  const f2 = f1 * (2.1 + r() * 0.6);
  const p1 = r() * 6.28, p2 = r() * 6.28;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    const envP = x < 0.05 ? 0 : 0.32 * Math.exp(-(x - 0.05) * 10) * Math.min(1, (x - 0.05) / 0.01);
    const envS = x < 0.24 ? 0 : x < 0.29 ? (x - 0.24) / 0.05 : Math.exp(-(x - 0.29) * 4.4);
    const tail = 1 - smooth(0.82, 1, x);
    const carrier = 0.55 * Math.sin(6.283 * f1 * x + p1) + 0.28 * Math.sin(6.283 * f2 * x + p2) + 0.3 * (r() * 2 - 1);
    out[i] = (envP + envS) * tail * carrier * amp;
  }
  return out;
}
function smooth(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
