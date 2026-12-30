import type { Garage, Project, Pt, Run } from '../types';

export const MAX_LEDS = 4000;

export interface PixelMap {
  total: number;
  /** Ceiling feet, x then y per pixel. */
  xy: Float32Array;
  /** Same, scaled 0..1 across the garage. */
  uv: Float32Array;
  /** 1 where the position was measured by the camera. */
  measured: Uint8Array;
  runOf: Uint16Array;
  keys: string[];
}

export const keyOf = (runId: string, i: number) => `${runId}:${i}`;

/** Point at a fraction (0..1) of the way along a polyline. */
export function along(points: Pt[], f: number): Pt {
  if (!points.length) return [0, 0];
  if (points.length === 1) return points[0]!;
  const lens = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i]![0], p[1] - points[i]![1]));
  let d = Math.min(Math.max(f, 0), 1) * lens.reduce((a, b) => a + b, 0);
  for (let i = 0; i < lens.length; i++) {
    const l = lens[i]!;
    if (d <= l || i === lens.length - 1) {
      const k = l ? Math.min(d / l, 1) : 0;
      const a = points[i]!, b = points[i + 1]!;
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    }
    d -= l;
  }
  return points[points.length - 1]!;
}

/**
 * Positions for one run. Without measurements LEDs sit evenly on the drawn line. LEDs the camera missed are placed
 * between their measured neighbours; before the first and after the last measured one, the drawn line is shifted to meet it.
 */
export function runPositions(run: Run, mapped: Record<string, Pt>): { pts: Pt[]; measured: boolean[] } {
  const n = run.count;
  const drawn = Array.from({ length: n }, (_, i) => along(run.points, n > 1 ? i / (n - 1) : 0));
  const m = drawn.map((_, i) => mapped[keyOf(run.id, i)]);
  const known = m.flatMap((p, i) => (p ? [i] : []));
  const pts = drawn.map((p, i): Pt => {
    if (m[i]) return m[i]!;
    if (!known.length) return p;
    const next = known.findIndex((k) => k > i);
    if (next > 0) {
      const a = known[next - 1]!, b = known[next]!, k = (i - a) / (b - a);
      return [m[a]![0] + (m[b]![0] - m[a]![0]) * k, m[a]![1] + (m[b]![1] - m[a]![1]) * k];
    }
    const e = next === 0 ? known[0]! : known[known.length - 1]!;
    return [p[0] + m[e]![0] - drawn[e]![0], p[1] + m[e]![1] - drawn[e]![1]];
  });
  return { pts, measured: m.map(Boolean) };
}

export function buildMap(p: Pick<Project, 'garage' | 'runs' | 'mapped'>): PixelMap {
  const total = Math.min(p.runs.reduce((a, r) => a + r.count, 0), MAX_LEDS);
  const out: PixelMap = { total, xy: new Float32Array(total * 2), uv: new Float32Array(total * 2), measured: new Uint8Array(total), runOf: new Uint16Array(total), keys: [] };
  let g = 0;
  p.runs.forEach((run, r) => {
    const { pts, measured } = runPositions(run, p.mapped);
    for (let i = 0; i < pts.length && g < total; i++, g++) {
      const x = clamp(pts[i]![0], 0, p.garage.widthFt), y = clamp(pts[i]![1], 0, p.garage.depthFt);
      out.xy[g * 2] = x;
      out.xy[g * 2 + 1] = y;
      out.uv[g * 2] = x / p.garage.widthFt;
      out.uv[g * 2 + 1] = y / p.garage.depthFt;
      out.measured[g] = measured[i] ? 1 : 0;
      out.runOf[g] = r;
      out.keys.push(keyOf(run.id, i));
    }
  });
  return out;
}

const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);

export function bayLoop(g: Garage, bay: number, inset = 1.2): Pt[] {
  const w = g.widthFt / g.bays, x0 = bay * w + inset, x1 = (bay + 1) * w - inset, y0 = inset, y1 = g.depthFt - inset;
  return [[x0, y0], [x0, y1], [x1, y1], [x1, y0], [x0 + 0.3, y0]];
}

/** Common ways to run lights on a ceiling, to start from instead of a blank plan. */
export const LAYOUTS: Record<string, { label: string; build: (g: Garage) => Omit<Run, 'id' | 'count'>[] }> = {
  bays: { label: 'A loop over each bay', build: (g) => Array.from({ length: g.bays }, (_, b) => ({ name: `Bay ${b + 1} loop`, points: bayLoop(g, b) })) },
  perimeter: {
    label: 'Once around the edge',
    build: (g) => {
      const i = 0.5, w = g.widthFt - i, d = g.depthFt - i;
      return [{ name: 'Edge', points: [[i, i], [i, d], [w, d], [w, i], [i + 0.3, i]] }];
    },
  },
  zigzag: {
    label: 'Back and forth (zigzag)',
    build: (g) => {
      const rows = 8, pts: Pt[] = [];
      for (let r = 0; r < rows; r++) {
        const y = 1 + ((g.depthFt - 2) * r) / (rows - 1), xs: Pt = r % 2 ? [g.widthFt - 1, 1] : [1, g.widthFt - 1];
        pts.push([xs[0], y], [xs[1], y]);
      }
      return [{ name: 'Zigzag', points: pts }];
    },
  },
  lines: {
    label: 'Straight lines, doors to back',
    build: (g) => Array.from({ length: g.bays * 2 }, (_, k) => {
      const x = (g.widthFt * (k + 0.5)) / (g.bays * 2), a: Pt = [x, 1], b: Pt = [x, g.depthFt - 1];
      return { name: `Line ${k + 1}`, points: k % 2 ? [b, a] : [a, b] };
    }),
  },
};
