import type { PixelMap } from '../garage/model';
import { engine } from '../sim/engine';
import type { Garage, Pt } from '../types';
import { SLOT_MS, LEAD_MS, decode, findStart, patternCount, patternOn, sequenceAt, sequenceMs, type Found, type GrayImage } from './codes';
import { apply, fitHomography } from './homography';

export interface Shot { found: Found[]; w: number; h: number; picture: string }
export interface Source { grab: () => GrayImage; size: () => [number, number]; settleMs: number }
const W = 960;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const toGray = (ctx: CanvasRenderingContext2D, w: number, h: number): GrayImage => {
  const d = ctx.getImageData(0, 0, w, h).data, data = new Float32Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = (d[i * 4]! + d[i * 4 + 1]! + d[i * 4 + 2]!) / 3;
  return { w, h, data };
};

export function videoSource(v: HTMLVideoElement): Source {
  const c = document.createElement('canvas'), ctx = c.getContext('2d', { willReadFrequently: true })!;
  const size = (): [number, number] => [W, Math.round((W * v.videoHeight) / Math.max(v.videoWidth, 1))];
  return { size, settleMs: 350, grab: () => { [c.width, c.height] = size(); ctx.drawImage(v, 0, 0, c.width, c.height); return toGray(ctx, c.width, c.height); } };
}

/** A pretend camera on a pretend floor, for practising without any hardware. Its lights are deliberately not where the plan says. */
export function practiceSource(map: PixelMap, g: Garage): Source {
  const w = W, h = 540;
  const H = fitHomography([[0, 0], [g.widthFt, 0], [g.widthFt, g.depthFt], [0, g.depthFt]], [[915, 45], [45, 45], [190, 490], [770, 490]])!;
  const at = practicePositions(map).map((p) => apply(H, p));
  const outline = [[0, 0], [g.widthFt, 0], [g.widthFt, g.depthFt], [0, g.depthFt]].map((p) => apply(H, p as Pt));
  return {
    size: () => [w, h], settleMs: 30,
    grab: () => {
      const data = new Float32Array(w * h);
      for (let i = 0; i < data.length; i++) data[i] = 14 + Math.random() * 6;
      outline.forEach((a, k) => { const b = outline[(k + 1) % 4]!; for (let s = 0; s <= 1000; s++) data[Math.round(a[1] + ((b[1] - a[1]) * s) / 1000) * w + Math.round(a[0] + ((b[0] - a[0]) * s) / 1000)] = 60; });
      at.forEach(([x, y], i) => {
        const v = engine.frame[i * 3]!;
        if (v) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const X = Math.round(x) + dx, Y = Math.round(y) + dy; if (X >= 0 && Y >= 0 && X < w && Y < h) data[Y * w + X]! += v * 2.5 * Math.exp(-((X - x) ** 2 + (Y - y) ** 2) / 4); }
      });
      return { w, h, data };
    },
  };
}
export const practicePositions = (map: PixelMap): Pt[] => Array.from({ length: map.total }, (_, i) => [map.xy[i * 2]! + 0.5 * Math.sin(map.xy[i * 2 + 1]! * 0.9), map.xy[i * 2 + 1]! + 0.5 * Math.cos(map.xy[i * 2]! * 0.7)]);

function picture(img: GrayImage): string {
  const c = document.createElement('canvas'); c.width = img.w; c.height = img.h;
  const ctx = c.getContext('2d')!, o = ctx.createImageData(img.w, img.h);
  img.data.forEach((v, i) => { const g = 255 * (Math.min(v, 255) / 255) ** 0.55; o.data[i * 4] = o.data[i * 4 + 1] = o.data[i * 4 + 2] = g; o.data[i * 4 + 3] = 255; });
  ctx.putImageData(o, 0, 0);
  return c.toDataURL('image/jpeg', 0.85);
}

const show = (on: (i: number) => boolean, level: number) => (f: Uint8Array) => { for (let i = 0; i < f.length / 3; i++) f[i * 3] = f[i * 3 + 1] = f[i * 3 + 2] = on(i) ? level : 0; };

/** Blink the codes and photograph each one. */
export async function scanLive(src: Source, n: number, level: number, progress: (f: number) => void, cancelled: () => boolean): Promise<Shot | null> {
  const imgs: GrayImage[] = [], total = patternCount(n);
  try {
    for (let k = 0; k < total; k++) {
      engine.takeover = show((i) => patternOn(k, i, n), level);
      engine.tick(performance.now() + 20);
      await wait(src.settleMs + (k === 0 ? 400 : 0));
      const a = src.grab();
      for (let r = 1; r < 3; r++) { await wait(src.settleMs / 6); const b = src.grab(); for (let p = 0; p < a.data.length; p++) a.data[p]! += b.data[p]!; }
      for (let p = 0; p < a.data.length; p++) a.data[p]! /= 3;
      imgs.push(a);
      progress((k + 1) / total);
      if (cancelled()) return null;
    }
  } finally { engine.takeover = null; }
  return { found: decode(imgs, n), w: imgs[1]!.w, h: imgs[1]!.h, picture: picture(imgs[1]!) };
}

/** Play the timed sequence for a phone to film. */
export async function playSequence(n: number, level: number, progress: (f: number) => void, cancelled: () => boolean): Promise<void> {
  const t0 = performance.now(), len = sequenceMs(n);
  try {
    engine.takeover = (f) => { const s = sequenceAt(performance.now() - t0, n); show((i) => s === 'on' || (typeof s === 'number' && patternOn(s, i, n)), level)(f); };
    while (performance.now() - t0 < len && !cancelled()) { progress((performance.now() - t0) / len); await wait(100); }
  } finally { engine.takeover = null; }
}

/** Read a film of the timed sequence. */
export async function readFilm(file: Blob, n: number, progress: (f: number) => void): Promise<Shot> {
  const v = document.createElement('video'), url = URL.createObjectURL(file);
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  try {
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('This browser cannot open that film. On an iPhone choose Settings > Camera > Formats > Most Compatible and film again.')); });
    const at = (s: number) => new Promise<void>((res, rej) => { const t = setTimeout(() => rej(new Error('Reading the film got stuck.')), 8000); v.onseeked = () => { clearTimeout(t); res(); }; v.currentTime = s; });
    const small = document.createElement('canvas'); small.width = 96; small.height = 54;
    const sc = small.getContext('2d', { willReadFrequently: true })!, step = 50, level: number[] = [], len = Math.min(v.duration, 180) * 1000;
    for (let ms = 0; ms < len; ms += step) {
      await at(ms / 1000);
      sc.drawImage(v, 0, 0, 96, 54);
      const d = sc.getImageData(0, 0, 96, 54).data; let s = 0;
      for (let i = 0; i < d.length; i += 4) s += d[i]! + d[i + 1]! + d[i + 2]!;
      level.push(s / (d.length * 0.75));
      progress((ms / len) * 0.8);
    }
    const start = findStart(level, step, n);
    if (start === null) throw new Error('Could not see the opening flash. Start filming before you press Play, keep filming to the end, and turn the room lights down.');
    const src = videoSource(v), imgs: GrayImage[] = [], total = patternCount(n);
    for (let k = 0; k < total; k++) { await at((start + LEAD_MS + (k + 0.6) * SLOT_MS) / 1000); imgs.push(src.grab()); progress(0.8 + (0.2 * k) / total); }
    return { found: decode(imgs, n), w: imgs[1]!.w, h: imgs[1]!.h, picture: picture(imgs[1]!) };
  } finally { URL.revokeObjectURL(url); }
}
