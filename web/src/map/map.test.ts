import { describe, expect, it } from 'vitest';
import type { Pt } from '../types';
import { SLOT_MS, bitsFor, decode, findStart, patternCount, patternOn, sequenceAt, sequenceMs, type GrayImage } from './codes';
import { apply, fitHomography, fitRobust } from './homography';

let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/** A camera on the floor: mirrored, tilted, noisy, with drifting exposure and a weaker reflection of every LED. */
export function shoot(leds: Pt[], lit: (i: number) => boolean, H: number[], w: number, h: number, exposure = 1): GrayImage {
  const data = new Float32Array(w * h);
  for (let p = 0; p < data.length; p++) data[p] = 18 + 6 * rnd();
  const dot = (x: number, y: number, a: number, r: number) => {
    for (let j = Math.max(0, Math.floor(y - 3 * r)); j <= Math.min(h - 1, y + 3 * r); j++) for (let i = Math.max(0, Math.floor(x - 3 * r)); i <= Math.min(w - 1, x + 3 * r); i++) data[j * w + i]! += a * Math.exp(-((i - x) ** 2 + (j - y) ** 2) / (2 * r * r));
  };
  leds.forEach((l, i) => { if (!lit(i)) return; const [x, y] = apply(H, l); dot(x, y, 190, 1.6); dot(x + 7, h - 12 - y * 0.05, 14, 2); });
  for (let p = 0; p < data.length; p++) data[p] = Math.min(255, data[p]! * exposure);
  return { w, h, data };
}

describe('homography', () => {
  it('recovers a perspective view and ignores bad points', () => {
    const src: Pt[] = [[0, 0], [30, 0], [30, 22], [0, 22], [10, 5], [20, 15], [15, 11], [4, 18]], H = fitHomography([[0, 0], [30, 0], [30, 22], [0, 22]], [[900, 80], [40, 60], [180, 500], [800, 520]])!;
    const img = src.map((p) => apply(H, p));
    const back = fitHomography(img, src)!;
    src.forEach((p, i) => { const q = apply(back, img[i]!); expect(Math.hypot(q[0] - p[0], q[1] - p[1])).toBeLessThan(1e-6); });
    img[4] = [img[4]![0] + 60, img[4]![1]];
    const r = fitRobust(img, src, 0.2)!;
    expect(r.used).toBe(7);
    expect(r.error).toBeLessThan(0.01);
    expect(fitHomography([[0, 0], [1, 1], [2, 2], [3, 3]], [[0, 0], [1, 1], [2, 2], [3, 3]])).toBeNull();
  });
});

describe('camera codes', () => {
  it('gives every LED a different code', () => {
    const n = 700, seen = new Set<string>();
    for (let i = 0; i < n; i++) { let s = ''; for (let k = 2; k < patternCount(n); k += 2) { expect(patternOn(k, i, n)).toBe(!patternOn(k + 1, i, n)); s += +patternOn(k, i, n); } seen.add(s); }
    expect(seen.size).toBe(n);
    expect(bitsFor(700)).toBe(10);
  });
  it('finds LEDs in noisy, mirrored, tilted pictures', () => {
    const leds: Pt[] = Array.from({ length: 300 }, (_, i) => [1 + (i % 25) * 1.16, 1 + Math.floor(i / 25) * 1.8]);
    const H = fitHomography([[0, 0], [30, 0], [30, 22], [0, 22]], [[900, 60], [60, 40], [200, 470], [780, 480]])!;
    const imgs = Array.from({ length: patternCount(300) }, (_, k) => shoot(leds, (i) => patternOn(k, i, 300), H, 960, 540, 0.9 + 0.2 * rnd()));
    const found = decode(imgs, 300);
    expect(found.length).toBeGreaterThan(290);
    const back = fitHomography([[900, 60], [60, 40], [200, 470], [780, 480]], [[0, 0], [30, 0], [30, 22], [0, 22]])!;
    const errs = found.map((f) => { const q = apply(back, [f.x, f.y]), l = leds[f.index]!; return Math.hypot(q[0] - l[0], q[1] - l[1]); });
    expect(errs.filter((e) => e > 0.25).length).toBe(0);
  });
  it('finds nothing in darkness', () => {
    const imgs = Array.from({ length: patternCount(50) }, () => shoot([], () => false, [], 200, 100));
    expect(decode(imgs, 50)).toEqual([]);
  });
  it('lines up a film from the opening flash', () => {
    const n = 300, step = 50, start = 2350, level: number[] = [];
    for (let ms = 0; ms < sequenceMs(n) + 6000; ms += step) {
      const s = ms < start ? 'off' : sequenceAt(ms - start, n);
      level.push(10 + 3 * rnd() + (s === 'off' ? 0 : s === 'on' ? 60 : patternLevel(s, n) * 60));
    }
    expect(Math.abs(findStart(level, step, n)! - start)).toBeLessThanOrEqual(SLOT_MS * 0.2);
    expect(findStart(new Array(600).fill(10), step, n)).toBeNull();
  });
});
function patternLevel(k: number, n: number) { let c = 0; for (let i = 0; i < n; i++) c += +patternOn(k, i, n); return c / n; }
