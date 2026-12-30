import { SPECTRUM } from '../audio/analyze';
import type { PixelMap } from '../garage/model';
import type { Garage, Vec3 } from '../types';

export interface Sound {
  bass: number;
  mid: number;
  high: number;
  level: number;
  /** Beats since the start of the song (or of a steady 120 bpm pulse when nothing plays). */
  beat: number;
  /** 0 on the beat, rising to 1 just before the next. */
  phase: number;
  spectrum: ArrayLike<number>;
}
export interface Ctx {
  /** Seconds, already scaled by the speed slider. */
  t: number;
  /** Real seconds since the last frame. */
  dt: number;
  map: PixelMap;
  garage: Garage;
  sound: Sound;
  intensity: number; // 0..1
  colors: Vec3[];
  /** 0..1 per channel, written by the effect. */
  out: Float32Array;
}
export interface Effect {
  id: string;
  label: string;
  hint: string;
  draw: (c: Ctx) => void;
}

export const PALETTES: Record<string, { label: string; colors: Vec3[] }> = {
  champagne: { label: 'Champagne gold', colors: [[1, 0.55, 0.1], [1, 0.75, 0.35], [1, 0.38, 0.03]] },
  goldsilver: { label: 'Gold & silver', colors: [[1, 0.5, 0.06], [0.75, 0.85, 1], [1, 0.7, 0.25]] },
  party: { label: 'Party mix', colors: [[1, 0, 0.35], [0, 0.45, 1], [1, 0.45, 0], [0.55, 0, 1], [0, 1, 0.45]] },
  neon: { label: 'Neon', colors: [[1, 0, 0.6], [0, 0.9, 1], [0.45, 0, 1]] },
  ice: { label: 'Ice blue', colors: [[0, 0.3, 1], [0.3, 0.8, 1], [0.8, 0.95, 1]] },
  rainbow: { label: 'Rainbow', colors: [[1, 0, 0], [1, 0.6, 0], [0, 1, 0], [0, 0.6, 1], [0.4, 0, 1], [1, 0, 0.5]] },
};

const fract = (v: number) => v - Math.floor(v);
const hash = (i: number, k = 0) => fract(Math.sin(i * 127.1 + k * 311.7) * 43758.5453);
const mod = (a: number, n: number) => ((a % n) + n) % n;
const pulse = (phase: number, k = 4) => Math.exp(-phase * k);
const smooth = (v: number) => { const x = Math.min(1, Math.max(0, v)); return x * x * (3 - 2 * x); };

const tmp: Vec3 = [0, 0, 0];
/** Smoothly blended palette colour; u wraps every 1. */
function pick(colors: Vec3[], u: number): Vec3 {
  const p = fract(u) * colors.length, a = colors[Math.floor(p) % colors.length]!, b = colors[(Math.floor(p) + 1) % colors.length]!, k = smooth(p - Math.floor(p));
  for (let c = 0; c < 3; c++) tmp[c] = a[c]! + (b[c]! - a[c]!) * k;
  return tmp;
}
function put(o: Float32Array, i: number, c: Vec3, v: number, white = 0): void {
  for (let k = 0; k < 3; k++) o[i * 3 + k] = c[k]! * v + white;
}

export const EFFECTS: Effect[] = [
  {
    id: 'bubbles', label: 'Champagne bubbles', hint: 'Gold bubbles drift from the doors to the back wall',
    draw: ({ t, map, garage, sound, intensity, colors, out }) => {
      const n = 12 + Math.round(intensity * 30), D = garage.depthFt;
      const bs = Array.from({ length: n }, (_, b) => {
        const life = t * (0.08 + 0.1 * hash(b, 1)) + hash(b, 2), k = Math.floor(life), r = 0.7 + 1.5 * hash(b, 3);
        return { x: (hash(b, k + 9) + 0.04 * Math.sin(t * 1.5 + b)) * garage.widthFt, y: fract(life) * (D + 4) - 2, r: r * (1 + 0.35 * sound.bass), c: hash(b, 5) };
      });
      for (let i = 0; i < map.total; i++) {
        const x = map.xy[i * 2]!, y = map.xy[i * 2 + 1]!;
        let v = 0, u = 0;
        for (const b of bs) { const q = 1 - Math.hypot(x - b.x, y - b.y) / b.r; if (q > v) { v = q; u = b.c; } }
        put(out, i, pick(colors, u), 0.05 + smooth(v * 1.6), v > 0.75 ? 0.35 : 0);
      }
    },
  },
  {
    id: 'pulse', label: 'Beat rings', hint: 'A ring bursts from the middle on every beat',
    draw: ({ map, garage, sound, intensity, colors, out }) => {
      const cx = garage.widthFt / 2, cy = garage.depthFt / 2, max = Math.hypot(cx, cy), w = 1.2 + 3 * intensity, b = Math.floor(sound.beat);
      for (let i = 0; i < map.total; i++) {
        const d = Math.hypot(map.xy[i * 2]! - cx, map.xy[i * 2 + 1]! - cy);
        let v = 0, u = 0;
        for (let k = 0; k < 2; k++) { const q = Math.max(0, 1 - Math.abs(d - ((sound.phase + k) / 1.5) * (max + w)) / w) * (1 - k * 0.5); if (q > v) { v = q; u = (b - k) / colors.length; } }
        put(out, i, pick(colors, u), 0.06 + 0.1 * sound.bass + v);
      }
    },
  },
  {
    id: 'bays', label: 'Bay bounce', hint: 'The three bays take turns on the beat',
    draw: ({ map, garage, sound, intensity, colors, out }) => {
      const b = Math.floor(sound.beat), n = garage.bays, seq = n > 1 ? mod(b, 2 * n - 2) : 0, on = seq < n ? seq : 2 * n - 2 - seq, all = mod(b, 16) > 13;
      for (let i = 0; i < map.total; i++) {
        const bay = Math.min(n - 1, Math.floor(map.uv[i * 2]! * n)), hit = all || bay === on;
        put(out, i, pick(colors, (all ? b : bay) / colors.length), (hit ? 0.15 + 0.85 * pulse(sound.phase, 4 - 3 * intensity) : 0.05));
      }
    },
  },
  {
    id: 'spectrum', label: 'Music bars', hint: 'Bass on the left, treble on the right; louder reaches further back',
    draw: ({ map, sound, intensity, colors, out }) => {
      for (let i = 0; i < map.total; i++) {
        const p = map.uv[i * 2]! * (SPECTRUM - 1), a = Math.floor(p), lo = sound.spectrum[a] ?? 0, hi = sound.spectrum[Math.min(a + 1, SPECTRUM - 1)] ?? 0;
        const h = (lo + (hi - lo) * (p - a)) ** 1.8 * (0.7 + 0.5 * intensity), y = map.uv[i * 2 + 1]!, v = smooth((h - y) * 12 + 0.5);
        put(out, i, pick(colors, y * 0.9), 0.03 + v, Math.abs(h - y) < 0.04 ? 0.25 : 0);
      }
    },
  },
  {
    id: 'sweep', label: 'Searchlight', hint: 'Beams turn around the middle of the ceiling',
    draw: ({ t, map, garage, sound, intensity, colors, out }) => {
      const arms = 2 + Math.round(intensity * 3);
      for (let i = 0; i < map.total; i++) {
        const a = Math.atan2(map.xy[i * 2 + 1]! - garage.depthFt / 2, map.xy[i * 2]! - garage.widthFt / 2) / (2 * Math.PI);
        const q = fract((a + t * 0.12) * arms), v = Math.exp(-q * 5);
        put(out, i, pick(colors, Math.floor((a + t * 0.12) * arms) / colors.length), 0.04 + v * (0.6 + 0.4 * sound.bass));
      }
    },
  },
  {
    id: 'plasma', label: 'Slow colour flow', hint: 'Soft blending colours for mingling',
    draw: ({ t, map, sound, intensity, colors, out }) => {
      for (let i = 0; i < map.total; i++) {
        const x = map.xy[i * 2]! * 0.22, y = map.xy[i * 2 + 1]! * 0.22;
        const u = 0.5 + 0.2 * (Math.sin(x + t * 0.5) + Math.sin(y * 1.3 - t * 0.4) + Math.sin((x + y) * 0.7 + t * 0.3));
        put(out, i, pick(colors, u), 0.45 + 0.35 * intensity * sound.level + 0.15 * Math.sin(t + x * 2));
      }
    },
  },
  {
    id: 'sparkle', label: 'Gold sparkle', hint: 'Glitter that gets busier with the high notes',
    draw: ({ t, map, sound, intensity, colors, out }) => {
      const share = 0.06 + 0.3 * intensity * (0.3 + 0.7 * sound.high);
      for (let i = 0; i < map.total; i++) {
        const k = t * 1.6 + hash(i, 4) * 10, cell = Math.floor(k), on = hash(i, cell) < share, v = on ? Math.sin(Math.PI * (k - cell)) ** 2 : 0;
        put(out, i, pick(colors, hash(i, 7)), 0.1 + 0.08 * sound.bass + v, v * 0.3);
      }
    },
  },
  {
    id: 'comets', label: 'Racing comets', hint: 'Streaks run along the wires; the only effect that follows the wiring',
    draw: ({ t, map, intensity, sound, colors, out }) => {
      const gap = 60 - 35 * intensity;
      for (let i = 0; i < map.total; i++) {
        const p = (i - t * 30) / gap, q = mod(p, 1);
        put(out, i, pick(colors, Math.floor(p) / colors.length), 0.03 + q ** 6 * (0.6 + 0.4 * sound.level), q > 0.97 ? 0.4 : 0);
      }
    },
  },
  {
    id: 'fireworks', label: 'Fireworks', hint: 'Bursts open all over the ceiling',
    draw: ({ t, map, garage, sound, intensity, colors, out }) => {
      const n = 3 + Math.round(intensity * 6), bursts = Array.from({ length: n }, (_, b) => {
        const k = t * (0.55 + 0.25 * hash(b, 1)) + hash(b, 2), id = Math.floor(k);
        return { age: k - id, x: hash(b, id + 20) * garage.widthFt, y: hash(b, id + 50) * garage.depthFt, c: hash(b, id + 80), size: 4 + 5 * hash(b, id + 3) };
      });
      out.fill(0);
      for (let i = 0; i < map.total; i++) {
        const x = map.xy[i * 2]!, y = map.xy[i * 2 + 1]!;
        let r = 0.02, g = 0.012, bl = 0.004;
        for (const b of bursts) {
          const d = Math.hypot(x - b.x, y - b.y), front = b.size * (1 - (1 - b.age) ** 3);
          if (d > front + 0.6) continue;
          const fade = (1 - b.age) ** 1.6, edge = Math.exp(-((d - front) ** 2) / 0.9), trail = (d / (front + 0.01)) ** 2 * 0.5 * (0.4 + 0.6 * hash(i, Math.floor(t * 12)));
          const v = fade * (edge + trail) * (0.8 + 0.3 * sound.bass), white = b.age < 0.12 ? Math.max(0, 1 - d / 2) : 0, c = pick(colors, b.c);
          r += c[0] * v + white; g += c[1] * v + white; bl += c[2] * v + white;
        }
        out[i * 3] = r; out[i * 3 + 1] = g; out[i * 3 + 2] = bl;
      }
    },
  },
];

export const effectById = (id: string) => EFFECTS.find((e) => e.id === id) ?? EFFECTS[0]!;

// ------------------------------------------------------------------------------------------- text on the ceiling
const FONT: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'], '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'], '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'], '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'], '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'], '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};

/** Is this spot inside the text? Text fills the ceiling and is upright for someone looking up while facing `facing`. */
export function textAt(text: string, u: number, v: number, garage: Garage, facing: 'back' | 'doors'): boolean {
  // Tilting your head back while facing the back wall puts the doors at the top of what you see; right stays right.
  const sx = facing === 'back' ? u : 1 - u, sy = facing === 'back' ? v : 1 - v;
  const cols = text.length * 6 - 1, cell = Math.min((garage.widthFt * 0.92) / cols, (garage.depthFt * 0.92) / 7);
  const c = (sx - 0.5) * (garage.widthFt / cell) + cols / 2, r = (sy - 0.5) * (garage.depthFt / cell) + 3.5;
  if (c < 0 || r < 0 || r >= 7 || c >= cols) return false;
  const ch = Math.floor(c / 6), col = Math.floor(c - ch * 6);
  return FONT[text[ch]!]?.[Math.floor(r)]?.[col] === '1';
}
