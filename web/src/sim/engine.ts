import { FPS, SPECTRUM, type Analysis } from '../audio/analyze';
import { buildMap, type PixelMap } from '../garage/model';
import type { Garage, ShowSettings } from '../types';
import { EFFECTS, PALETTES, effectById, textAt, type Ctx, type Sound } from './effects';

/** Order of the automatic show: calm and busy scenes alternate. */
export const AUTO: { effect: string; palette: string }[] = [
  { effect: 'bubbles', palette: 'champagne' }, { effect: 'pulse', palette: 'party' }, { effect: 'sweep', palette: 'neon' }, { effect: 'spectrum', palette: 'rainbow' },
  { effect: 'sparkle', palette: 'goldsilver' }, { effect: 'bays', palette: 'party' }, { effect: 'comets', palette: 'ice' }, { effect: 'fireworks', palette: 'party' },
  { effect: 'plasma', palette: 'neon' }, { effect: 'pulse', palette: 'goldsilver' },
];
export const MIDNIGHT = new Date(2027, 0, 1, 0, 0, 0).getTime();
export const LEAD_IN_S = 60;
export const CELEBRATE_S = 120;

export type Phase = 'show' | 'build' | 'digits' | 'celebrate';
/** Where a countdown is, `s` seconds before midnight (negative after). */
export function phaseAt(s: number): Phase {
  if (s > LEAD_IN_S || s <= -CELEBRATE_S) return 'show';
  return s > 10 ? 'build' : s > 0 ? 'digits' : 'celebrate';
}

const EMPTY = new Float32Array(SPECTRUM);

/** Turns the project, the music and the clock into one colour per LED. The preview and the real LEDs both read `frame`. */
export class Engine {
  map: PixelMap = buildMap({ garage: { widthFt: 1, depthFt: 1, heightFt: 1, bays: 1, doorWidthFt: 1, doorHeightFt: 1 }, runs: [], mapped: {} });
  garage: Garage | null = null;
  show: ShowSettings | null = null;
  analysis: Analysis | null = null;
  /** Song position in seconds, or null when nothing plays. */
  songTime: () => number | null = () => null;
  /** When set, a camera scan or wiring test owns the LEDs: fills the frame with 0..255. */
  takeover: ((frame: Uint8Array, now: number) => void) | null = null;
  blackout = false;
  /** Wall-clock time a rehearsal reaches midnight. */
  rehearsal: number | null = null;
  frame = new Uint8Array(0);
  scene = '';
  phase: Phase = 'show';
  private out = new Float32Array(0);
  private old = new Float32Array(0);
  private last = 0;
  private t = 0;
  private fadeFrom = -1e9;

  setProject(map: PixelMap, garage: Garage, show: ShowSettings): void {
    if (map.total * 3 !== this.frame.length) {
      this.frame = new Uint8Array(map.total * 3);
      this.out = new Float32Array(map.total * 3);
      this.old = new Float32Array(map.total * 3);
    }
    this.map = map; this.garage = garage; this.show = show;
  }

  sound(now: number): Sound {
    const at = this.songTime(), a = this.analysis;
    if (at === null || !a) {
      const beat = now / 500, phase = beat - Math.floor(beat), b = Math.exp(-phase * 4);
      return { bass: b * 0.6, mid: 0.4, high: 0.4, level: 0.5, beat, phase, spectrum: Array.from({ length: SPECTRUM }, (_, i) => 0.45 + 0.4 * Math.sin(now / 700 + i * 0.9)) };
    }
    const f = Math.max(0, Math.min(a.bass.length - 1, Math.round(at * FPS)));
    let lo = 0, hi = a.beats.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a.beats[m]! <= at) lo = m + 1; else hi = m; }
    const i = lo - 1, gap = 60 / (a.bpm || 120), start = i >= 0 ? a.beats[i]! : (a.beats[0] ?? 0) - gap, end = a.beats[i + 1] ?? start + gap;
    const phase = Math.min(0.999, Math.max(0, (at - start) / Math.max(end - start, 0.05)));
    return { bass: a.bass[f]!, mid: a.mid[f]!, high: a.high[f]!, level: a.level[f]!, beat: Math.max(0, i) + phase, phase, spectrum: a.spectrum.length ? a.spectrum.subarray(f * SPECTRUM, (f + 1) * SPECTRUM) : EMPTY };
  }

  /** Seconds to midnight if a countdown is running now, otherwise null. */
  countdown(wall: number): number | null {
    if (this.rehearsal !== null) {
      const s = (this.rehearsal - wall) / 1000;
      // A rehearsal celebrates for only 20 s.
      if (s > -20) return s;
      this.rehearsal = null;
    }
    if (!this.show?.armed) return null;
    const s = (MIDNIGHT - wall) / 1000;
    return phaseAt(s) === 'show' ? null : s;
  }

  tick(now: number, wall = Date.now()): Uint8Array {
    if (now - this.last < 8) return this.frame; // the viewport and the streamer both call this
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const { frame, out, show, garage, map } = this;
    if (!show || !garage || !map.total) return frame;
    if (this.takeover) { this.takeover(frame, now); return frame; }
    if (this.blackout) { frame.fill(0); return frame; }
    this.t += dt * Math.pow(4, (show.speed - 50) / 50);
    const sound = this.sound(now), left = this.countdown(wall);
    this.phase = left === null ? 'show' : phaseAt(left);
    const auto = AUTO[Math.floor(sound.beat / show.beatsPerScene) % AUTO.length]!;
    const pickd = this.phase === 'celebrate' ? { effect: 'fireworks', palette: 'party' } : this.phase === 'build' ? { effect: 'sparkle', palette: 'champagne' } : show.mode === 'auto' ? auto : show;
    const name = this.phase === 'digits' ? 'countdown' : `${pickd.effect}/${pickd.palette}`;
    if (name !== this.scene) {
      this.scene = name;
      this.old.set(out);
      // The countdown must be sharp; everything else crossfades.
      this.fadeFrom = this.phase === 'digits' || this.phase === 'celebrate' ? -1e9 : now;
    }
    const c: Ctx = { t: this.t, dt, map, garage, sound, intensity: this.phase === 'celebrate' ? 1 : show.intensity / 100, colors: (PALETTES[pickd.palette] ?? PALETTES.champagne!).colors, out };
    if (this.phase === 'digits') this.drawDigits(left!, show);
    else {
      effectById(pickd.effect).draw(c);
      if (this.phase === 'build') { const k = 0.35 + 0.65 * (1 - (left! - 10) / (LEAD_IN_S - 10)); for (let i = 0; i < out.length; i++) out[i]! *= k; }
      if (this.phase === 'celebrate') this.drawYear(-left!, show);
    }
    const k = Math.min(1, (now - this.fadeFrom) / 700), gain = (show.brightness / 100) * 255;
    for (let i = 0; i < out.length; i++) {
      const v = k < 1 ? this.old[i]! + (out[i]! - this.old[i]!) * k : out[i]!;
      frame[i] = Math.max(0, Math.min(1, v)) ** 1.4 * gain;
    }
    return frame;
  }

  /** The number, plus a ring that closes in each second so it reads even where the lights are too sparse for digits. */
  private drawDigits(left: number, show: ShowSettings): void {
    const { map, garage, out } = this, text = String(Math.ceil(left)), age = 1 - (left - Math.floor(left) || 1);
    const max = Math.hypot(garage!.widthFt, garage!.depthFt) / 2, ring = max * (1 - age);
    for (let i = 0; i < map.total; i++) {
      const on = textAt(text, map.uv[i * 2]!, map.uv[i * 2 + 1]!, garage!, show.readFacing);
      const d = Math.hypot(map.xy[i * 2]! - garage!.widthFt / 2, map.xy[i * 2 + 1]! - garage!.depthFt / 2);
      const v = on ? 1 - 0.35 * age : 0, r = Math.max(0, 1 - Math.abs(d - ring) / 1.2) * 0.45;
      out[i * 3] = Math.max(v, r * 0.2); out[i * 3 + 1] = Math.max(v * 0.6, r * 0.3); out[i * 3 + 2] = Math.max(v * 0.12, r);
    }
  }

  private drawYear(since: number, show: ShowSettings): void {
    const { map, garage, out } = this;
    if (since < 0.6) { const w = 1 - since / 0.6; for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i]!, w); }
    if (since % 12 > 5) return; // 5 s of "2027", then 7 s of fireworks
    for (let i = 0; i < map.total; i++) {
      const on = textAt('2027', map.uv[i * 2]!, map.uv[i * 2 + 1]!, garage!, show.readFacing);
      for (let k = 0; k < 3; k++) out[i * 3 + k] = on ? [1, 0.62, 0.15][k]! : out[i * 3 + k]! * 0.25;
    }
  }
}

export const engine = new Engine();
if (new Set(EFFECTS.map((e) => e.id)).size !== EFFECTS.length) throw new Error('duplicate effect id');
