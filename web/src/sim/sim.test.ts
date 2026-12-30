import { describe, expect, it } from 'vitest';
import { analyze } from '../audio/analyze';
import { LAYOUTS, buildMap, runPositions } from '../garage/model';
import { defaultProject } from '../state/defaults';
import type { Pt } from '../types';
import { EFFECTS, textAt } from './effects';
import { AUTO, Engine, MIDNIGHT, phaseAt } from './engine';

describe('ceiling model', () => {
  it('spaces LEDs along the line and fills gaps between measured ones', () => {
    const run = { id: 'a', name: 'a', count: 5, points: [[0, 0], [4, 0]] as Pt[] };
    expect(runPositions(run, {}).pts.map((p) => p[0])).toEqual([0, 1, 2, 3, 4]);
    const m = runPositions(run, { 'a:1': [1, 2], 'a:3': [5, 2] });
    expect(m.pts).toEqual([[0, 2], [1, 2], [3, 2], [5, 2], [6, 2]]);
    expect(m.measured).toEqual([false, true, false, true, false]);
  });
  it('every starter layout stays on the ceiling', () => {
    const g = defaultProject().garage;
    for (const l of Object.values(LAYOUTS)) for (const r of l.build(g)) for (const [x, y] of r.points) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(g.widthFt); expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(g.depthFt); }
  });
});

describe('music', () => {
  it.each([[100], [128], [150]])('finds %i bpm and lands on the beats', async (bpm) => {
    const rate = 22050, x = new Float32Array(rate * 24), gap = 60 / bpm;
    for (let i = 0; i < x.length; i++) x[i] = 0.05 * Math.sin((i * 2 * Math.PI * 330) / rate);
    for (let b = 0; 0.3 + b * gap < 23.8; b++) for (let i = 0; i < rate * 0.12; i++) x[Math.round((0.3 + b * gap) * rate) + i]! += 0.8 * Math.sin((2 * Math.PI * 70 * i) / rate) * Math.exp((-i / rate) * 30);
    const a = await analyze(x, rate);
    expect(Math.abs(a.bpm - bpm)).toBeLessThan(2);
    const off = a.beats.map((t) => { const p = (t - 0.3) / gap; return Math.abs(p - Math.round(p)) * gap; });
    expect(off.filter((o) => o > 0.05).length).toBeLessThan(3);
  });
  it('copes with silence', async () => { const a = await analyze(new Float32Array(22050 * 6), 22050); expect(a.beats).toEqual([]); expect([...a.bass].every(Number.isFinite)).toBe(true); });
});

const make = (over = {}) => { const p = defaultProject(), e = new Engine(); e.setProject(buildMap(p), p.garage, { ...p.show, ...over }); return e; };

describe('show', () => {
  it('every effect lights the ceiling with valid colours and respects brightness', () => {
    for (const fx of EFFECTS) {
      const e = make({ mode: 'manual', effect: fx.id, brightness: 40 });
      let peak = 0;
      for (let t = 1000; t < 6000; t += 25) for (const v of e.tick(t, 0)) peak = Math.max(peak, v);
      expect(peak, fx.id).toBeGreaterThan(40);
      expect(peak, fx.id).toBeLessThanOrEqual(102);
    }
    for (const a of AUTO) expect(EFFECTS.some((e) => e.id === a.effect)).toBe(true);
  });
  it('blackout wins and a scan takes over', () => {
    const e = make(); e.blackout = true;
    expect(e.tick(1000, 0).every((v) => v === 0)).toBe(true);
    e.takeover = (f) => f.fill(9);
    expect(e.tick(1100, 0).every((v) => v === 9)).toBe(true);
  });
  it('counts down at midnight only when armed', () => {
    expect([61, 60, 11, 10, 0.1, 0, -119, -121].map(phaseAt)).toEqual(['show', 'build', 'build', 'digits', 'digits', 'celebrate', 'celebrate', 'show']);
    const e = make({ armed: true }); e.tick(1000, MIDNIGHT - 5000); expect(e.phase).toBe('digits');
    e.tick(2000, MIDNIGHT + 1000); expect(e.phase).toBe('celebrate');
    e.tick(3000, MIDNIGHT - 3600e3); expect(e.phase).toBe('show');
    const d = make({ armed: false }); d.tick(1000, MIDNIGHT - 5000); expect(d.phase).toBe('show');
  });
  it('a rehearsal runs and ends by itself', () => {
    const e = make({ armed: false }); e.rehearsal = 20000;
    e.tick(1000, 15000); expect(e.phase).toBe('digits');
    e.tick(2000, 41000); expect(e.phase).toBe('show'); expect(e.rehearsal).toBeNull();
  });
  it('text turns around with the reader', () => {
    const g = defaultProject().garage;
    for (let u = 0.02; u < 1; u += 0.05) for (let v = 0.02; v < 1; v += 0.05) expect(textAt('7', u, v, g, 'back')).toBe(textAt('7', 1 - u, 1 - v, g, 'doors'));
    // The bar of a 7 is at the top: over the doors for someone facing the back wall.
    const row = (v: number) => Array.from({ length: 200 }, (_, i) => +textAt('7', i / 200, v, g, 'back')).reduce((a, b) => a + b);
    expect(row(0.1)).toBeGreaterThan(row(0.9) * 2);
  });
});
