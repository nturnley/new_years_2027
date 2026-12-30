import type { Pt } from '../types';

/** 3x3 perspective transform, row-major. */
export type H = number[];

function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[p]![c]!)) p = r;
    if (Math.abs(a[p]![c]!) < 1e-10) return null;
    [a[c], a[p]] = [a[p]!, a[c]!];
    [b[c], b[p]] = [b[p]!, b[c]!];
    for (let r = c + 1; r < n; r++) {
      const f = a[r]![c]! / a[c]![c]!;
      for (let k = c; k < n; k++) a[r]![k]! -= f * a[c]![k]!;
      b[r]! -= f * b[c]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r]!;
    for (let k = r + 1; k < n; k++) s -= a[r]![k]! * x[k]!;
    x[r] = s / a[r]![r]!;
  }
  return x;
}

function normalizer(p: Pt[]): { s: number; cx: number; cy: number } {
  const cx = p.reduce((a, q) => a + q[0], 0) / p.length, cy = p.reduce((a, q) => a + q[1], 0) / p.length;
  const d = p.reduce((a, q) => a + Math.hypot(q[0] - cx, q[1] - cy), 0) / p.length;
  return { s: d ? Math.SQRT2 / d : 1, cx, cy };
}

/** Best perspective transform taking each `from` point to its `to` point (least squares; needs 4 or more, not in a line). */
export function fitHomography(from: Pt[], to: Pt[]): H | null {
  if (from.length < 4 || from.length !== to.length) return null;
  const A = normalizer(from), B = normalizer(to);
  const ata = Array.from({ length: 8 }, () => new Array<number>(8).fill(0)), atb = new Array<number>(8).fill(0);
  const add = (row: number[], v: number) => {
    for (let i = 0; i < 8; i++) {
      atb[i]! += row[i]! * v;
      for (let j = 0; j < 8; j++) ata[i]![j]! += row[i]! * row[j]!;
    }
  };
  from.forEach((p, i) => {
    const x = (p[0] - A.cx) * A.s, y = (p[1] - A.cy) * A.s, u = (to[i]![0] - B.cx) * B.s, v = (to[i]![1] - B.cy) * B.s;
    add([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
    add([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  });
  const h = solve(ata, atb);
  if (!h || h.some((v) => !Number.isFinite(v))) return null;
  const N = [...h, 1];
  // Undo both normalisations: inv(B) * N * A
  const TA = [A.s, 0, -A.s * A.cx, 0, A.s, -A.s * A.cy, 0, 0, 1], TBi = [1 / B.s, 0, B.cx, 0, 1 / B.s, B.cy, 0, 0, 1];
  return mul(TBi, mul(N, TA));
}

function mul(a: H, b: H): H {
  const o: H = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o.push(a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[c + 3]! + a[r * 3 + 2]! * b[c + 6]!);
  return o;
}

export function apply(h: H, p: Pt): Pt {
  const w = h[6]! * p[0] + h[7]! * p[1] + h[8]!;
  return [(h[0]! * p[0] + h[1]! * p[1] + h[2]!) / w, (h[3]! * p[0] + h[4]! * p[1] + h[5]!) / w];
}

/** Fit, then repeatedly drop points that land far from where they should (reflections, misreads). */
export function fitRobust(from: Pt[], to: Pt[], tolerance = 0.5): { h: H; used: number; error: number } | null {
  let idx = from.map((_, i) => i);
  for (let round = 0; round < 12; round++) {
    const h = fitHomography(idx.map((i) => from[i]!), idx.map((i) => to[i]!));
    if (!h) return null;
    const err = idx.map((i) => { const q = apply(h, from[i]!); return Math.hypot(q[0] - to[i]![0], q[1] - to[i]![1]); });
    const mean = err.reduce((a, b) => a + b, 0) / err.length, med = [...err].sort((a, b) => a - b)[err.length >> 1]!;
    const keep = idx.filter((_, k) => err[k]! <= Math.max(tolerance, med * 3));
    if (keep.length === idx.length) return { h, used: idx.length, error: mean };
    if (keep.length < 4) return null;
    idx = keep;
  }
  return null;
}
