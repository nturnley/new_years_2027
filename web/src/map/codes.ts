/**
 * Finding every LED with a camera. Each LED blinks its own number in binary, all at the same time, so a few hundred or a
 * few thousand LEDs need only about 20 pictures. Every picture is followed by its exact opposite; comparing the two cancels out
 * room light and the camera's automatic brightness. A parity bit throws away spots that were read wrongly.
 */
export interface GrayImage {
  w: number;
  h: number;
  data: Float32Array;
}
export interface Found {
  index: number;
  x: number;
  y: number;
  /** Camera pixels that agreed on this LED. */
  size: number;
}

export const bitsFor = (n: number) => Math.max(1, Math.ceil(Math.log2(Math.max(n, 2))));
const gray = (i: number) => i ^ (i >> 1);
const ungray = (g: number) => { let b = g; for (let s = g >> 1; s; s >>= 1) b ^= s; return b; };
const parity = (v: number) => { let p = 0; for (; v; v &= v - 1) p ^= 1; return p; };

/** off, on, then for every bit (and the parity bit) a pattern and its opposite. */
export const patternCount = (n: number) => 2 + (bitsFor(n) + 1) * 2;

export function patternOn(k: number, i: number, n: number): boolean {
  if (k < 2) return k === 1;
  const b = (k - 2) >> 1, inverse = (k & 1) === 1, bits = bitsFor(n);
  const v = b === bits ? parity(gray(i)) === 1 : ((gray(i) >> b) & 1) === 1;
  return v !== inverse;
}

export function decode(images: GrayImage[], n: number): Found[] {
  const need = patternCount(n);
  if (images.length !== need) throw new Error(`expected ${need} pictures, got ${images.length}`);
  const off = images[0]!, on = images[1]!, { w, h } = on, size = w * h, bits = bitsFor(n);
  const s = new Float32Array(size), hist = new Uint32Array(256);
  for (let p = 0; p < size; p++) {
    s[p] = on.data[p]! - off.data[p]!;
    hist[Math.max(0, Math.min(255, s[p]! | 0))]!++;
  }
  // Brightness of the brightest few pixels, so one hot reflection does not set the bar.
  let top = 255;
  for (let c = 0; top > 0 && (c += hist[top]!) < Math.max(4, size * 0.0002); ) top--;
  const thr = Math.max(10, top * 0.12);
  const hits = new Map<number, number[]>();
  for (let p = 0; p < size; p++) {
    if (s[p]! < thr) continue;
    let code = 0, par = 0, ok = true;
    for (let b = 0; b <= bits; b++) {
      const d = images[2 + b * 2]!.data[p]! - images[3 + b * 2]!.data[p]!;
      if (Math.abs(d) < s[p]! * 0.3) { ok = false; break; }
      if (d > 0) { if (b === bits) par = 1; else code |= 1 << b; }
    }
    if (!ok || parity(code) !== par) continue;
    const id = ungray(code);
    if (id >= n) continue;
    const list = hits.get(id);
    if (list) list.push(p); else hits.set(id, [p]);
  }
  // The LED itself is brighter than its reflections: start at the brightest spot and average only what surrounds it.
  const r = Math.max(4, w / 80), out: Found[] = [];
  for (const [index, px] of hits) {
    let best = -1, bx = 0, by = 0;
    for (const p of px) {
      const x = p % w, y = (p / w) | 0;
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h) sum += s[p + dy * w + dx]!;
      if (sum > best) { best = sum; bx = x; by = y; }
    }
    let sx = 0, sy = 0, sw = 0, c = 0;
    for (const p of px) {
      const x = p % w, y = (p / w) | 0;
      if (Math.hypot(x - bx, y - by) > r) continue;
      const k = s[p]! * s[p]!;
      sx += x * k; sy += y * k; sw += k; c++;
    }
    if (c >= 2) out.push({ index, x: sx / sw, y: sy / sw, size: c });
  }
  return out.sort((a, b) => a.index - b.index);
}

// ---- timed version, for filming with a phone that is not connected to this page
export const SLOT_MS = 500;
/** Dark, flash, dark, then the pictures. The lone flash is how the video is lined up. */
export const LEAD_MS = 3000;
export const sequenceMs = (n: number) => LEAD_MS + patternCount(n) * SLOT_MS + 1000;

/** What to show `ms` after the start: 'off', 'on' or a picture number. */
export function sequenceAt(ms: number, n: number): 'off' | 'on' | number {
  if (ms < 1000) return 'off';
  if (ms < 2000) return 'on';
  if (ms < LEAD_MS) return 'off';
  const k = Math.floor((ms - LEAD_MS) / SLOT_MS);
  return k < patternCount(n) ? k : 'off';
}

/** Find when the sequence started in a film, from the overall brightness sampled every `stepMs`. */
export function findStart(level: number[], stepMs: number, n: number): number | null {
  const sec = Math.round(1000 / stepMs), body = Math.ceil((LEAD_MS + patternCount(n) * SLOT_MS) / stepMs);
  const mean = (a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += level[i]!; return s / (b - a); };
  let best = 0, at = -1;
  for (let i = 0; i + body <= level.length; i++) {
    const m = 2; // skip samples right at the edges
    const score = mean(i + sec, i + 2 * sec) - Math.max(mean(i + m, i + sec), mean(i + 2 * sec, i + 3 * sec - m));
    // All of the flash must be bright and both sides dark; blinking pictures never do that for a whole second.
    if (score > best) { best = score; at = i; }
  }
  const range = Math.max(...level) - Math.min(...level);
  return at >= 0 && range > 0 && best > range * 0.3 ? at * stepMs : null;
}
