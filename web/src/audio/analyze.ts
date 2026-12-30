/** Everything the lights need to know about a song, worked out once when it is added. */
export const FPS = 60;
export const SPECTRUM = 12;
export interface Analysis {
  duration: number;
  bpm: number;
  beats: number[]; // seconds
  /** 0..1 per 1/60 s */
  bass: Float32Array;
  mid: Float32Array;
  high: Float32Array;
  level: Float32Array;
  /** SPECTRUM values per 1/60 s */
  spectrum: Float32Array;
}

const N = 1024;
const cosT = new Float32Array(N / 2), sinT = new Float32Array(N / 2), win = new Float32Array(N), rev = new Uint16Array(N);
for (let i = 0; i < N / 2; i++) { cosT[i] = Math.cos((2 * Math.PI * i) / N); sinT[i] = -Math.sin((2 * Math.PI * i) / N); }
for (let i = 0; i < N; i++) {
  win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  let r = 0;
  for (let b = 0; b < 10; b++) r |= ((i >> b) & 1) << (9 - b);
  rev[i] = r;
}
const re = new Float32Array(N), im = new Float32Array(N);

function fft(): void {
  for (let i = 0; i < N; i++) { const j = rev[i]!; if (j > i) { const t = re[i]!; re[i] = re[j]!; re[j] = t; } }
  im.fill(0);
  for (let len = 2; len <= N; len <<= 1) {
    const half = len >> 1, step = N / len;
    for (let i = 0; i < N; i += len) for (let k = 0; k < half; k++) {
      const a = i + k, b = a + half, c = cosT[k * step]!, s = sinT[k * step]!;
      const tr = re[b]! * c - im[b]! * s, ti = re[b]! * s + im[b]! * c;
      re[b] = re[a]! - tr; im[b] = im[a]! - ti; re[a]! += tr; im[a]! += ti;
    }
  }
}

/** Scale so that loud moments reach 1 without one peak flattening the rest. */
function normalize(a: Float32Array, stride = 1, off = 0): void {
  const v: number[] = [];
  for (let i = off; i < a.length; i += stride) v.push(a[i]!);
  v.sort((x, y) => x - y);
  const hi = v[Math.floor(v.length * 0.97)] || v[v.length - 1] || 1;
  for (let i = off; i < a.length; i += stride) a[i] = Math.min(1, a[i]! / (hi || 1));
}

export async function analyze(samples: Float32Array, rate: number, progress?: (f: number) => void): Promise<Analysis> {
  const frames = Math.max(1, Math.floor((samples.length / rate) * FPS)), hz = rate / N;
  const mk = () => new Float32Array(frames);
  const bass = mk(), mid = mk(), high = mk(), level = mk(), flux = mk(), spectrum = new Float32Array(frames * SPECTRUM);
  const bin = (f: number) => Math.max(1, Math.min(N / 2 - 1, Math.round(f / hz)));
  const edges = Array.from({ length: SPECTRUM + 1 }, (_, i) => 45 * Math.pow(12000 / 45, i / SPECTRUM));
  const mag = new Float32Array(N / 2), prev = new Float32Array(N / 2);
  const band = (a: number, b: number) => { let s = 0; const lo = bin(a), hi = Math.max(lo + 1, bin(b)); for (let i = lo; i < hi; i++) s += mag[i]!; return s / (hi - lo); };
  for (let f = 0; f < frames; f++) {
    const at = Math.round((f / FPS) * rate) - N / 2;
    for (let i = 0; i < N; i++) re[i] = (samples[at + i] ?? 0) * win[i]!;
    fft();
    let up = 0;
    for (let i = 1; i < N / 2; i++) {
      const m = Math.log1p(Math.hypot(re[i]!, im[i]!));
      if (m > prev[i]!) up += (m - prev[i]!) * (i * hz < 200 ? 4 : 1);
      prev[i] = m; mag[i] = m;
    }
    flux[f] = up;
    bass[f] = band(30, 160); mid[f] = band(160, 2000); high[f] = band(2000, 11000); level[f] = band(30, 8000);
    for (let b = 0; b < SPECTRUM; b++) spectrum[f * SPECTRUM + b] = band(edges[b]!, edges[b + 1]!);
    if (f % 1800 === 1799) { progress?.(f / frames); await new Promise((r) => setTimeout(r)); }
  }
  for (const a of [bass, mid, high, level]) normalize(a);
  for (let b = 0; b < SPECTRUM; b++) normalize(spectrum, SPECTRUM, b);
  const { bpm, beats } = trackBeats(flux);
  return { duration: samples.length / rate, bpm, beats, bass, mid, high, level, spectrum };
}

/** Tempo from self-similarity of the hits, then the best evenly spaced chain of beats through them. */
export function trackBeats(flux: Float32Array): { bpm: number; beats: number[] } {
  const n = flux.length, on = new Float32Array(n), R = 24;
  let run = 0;
  for (let i = 0; i < n + R; i++) {
    if (i < n) run += flux[i]!;
    if (i >= 2 * R + 1) run -= flux[i - 2 * R - 1]!;
    const c = i - R;
    if (c >= 0 && c < n) on[c] = Math.max(0, flux[c]! - run / (Math.min(n, c + R + 1) - Math.max(0, c - R)));
  }
  let sd = 0;
  for (const v of on) sd += v * v;
  sd = Math.sqrt(sd / n);
  if (n < FPS * 4 || sd < 1e-3) return { bpm: 0, beats: [] };
  for (let i = 0; i < n; i++) on[i]! /= sd;
  const ac = (lag: number) => { let s = 0; for (let i = lag; i < n; i++) s += on[i]! * on[i - lag]!; return s / (n - lag); };
  const lags = new Map<number, number>();
  const at = (l: number) => { let v = lags.get(l); if (v === undefined) lags.set(l, (v = l < n ? ac(l) : 0)); return v; };
  let period = 30, best = -Infinity;
  for (let l = 20; l <= 55; l++) {
    // Also reward multiples (bars), and prefer party tempos near 120.
    const s = (at(l) + 0.5 * Math.max(at(2 * l - 1), at(2 * l), at(2 * l + 1)) + 0.25 * at(4 * l)) * Math.exp(-0.5 * (Math.log2((60 * FPS) / l / 120) / 0.7) ** 2);
    if (s > best) { best = s; period = l; }
  }
  const score = new Float32Array(n), from = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    let b = 0;
    for (let d = Math.round(period * 0.6); d <= Math.round(period * 1.6) && d <= i; d++) {
      const s = score[i - d]! - 60 * Math.log(d / period) ** 2;
      if (s > b) { b = s; from[i] = i - d; }
    }
    score[i] = on[i]! + b;
  }
  let e = n - 1;
  for (let i = Math.max(0, n - Math.round(period * 1.5)); i < n; i++) if (score[i]! > score[e]!) e = i;
  const beats: number[] = [];
  for (; e >= 0; e = from[e]!) beats.push(e / FPS);
  beats.reverse();
  const bpm = beats.length > 4 ? (60 * (beats.length - 1)) / (beats[beats.length - 1]! - beats[0]!) : (60 * FPS) / period;
  return { bpm: Math.round(bpm * 10) / 10, beats };
}
