import { useEffect, useRef, useState } from 'react';
import { useApp } from '../state/store';
import type { Pt } from '../types';

const COLORS = ['#fbbf24', '#38bdf8', '#f472b6', '#4ade80', '#c084fc', '#fb923c'];
export const runColor = (i: number) => COLORS[i % COLORS.length]!;

/** The ceiling from above, doors at the bottom. Drag the corners of the selected run, or draw it afresh. */
export function PlanEditor() {
  const { project, map, runId, drawing, set, setRun } = useApp();
  const g = project.garage, svg = useRef<SVGSVGElement>(null), canvas = useRef<HTMLCanvasElement>(null), [drag, setDrag] = useState<number | null>(null);
  const run = project.runs.find((r) => r.id === runId);
  const Y = (y: number) => g.depthFt - y;
  const at = (e: { clientX: number; clientY: number }): Pt => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    const snap = (v: number, max: number) => Math.round(Math.min(Math.max(v, 0), max) * 4) / 4;
    return [snap(p.x, g.widthFt), snap(g.depthFt - p.y, g.depthFt)];
  };
  useEffect(() => {
    const c = canvas.current!, k = 24, ctx = c.getContext('2d')!;
    c.width = g.widthFt * k; c.height = g.depthFt * k;
    for (let i = 0; i < map.total; i++) {
      ctx.fillStyle = map.measured[i] ? '#4ade80' : runColor(map.runOf[i]!);
      ctx.globalAlpha = map.measured[i] || project.runs[map.runOf[i]!]?.id === runId ? 1 : 0.55;
      ctx.beginPath(); ctx.arc(map.xy[i * 2]! * k, (g.depthFt - map.xy[i * 2 + 1]!) * k, 2.6, 0, 7); ctx.fill();
    }
  }, [map, runId, g, project.runs]);
  const click = (e: React.MouseEvent) => { if (drawing && run) setRun(run.id, { points: [...run.points, at(e)] }); };
  return (
    <div className="flex h-full items-center justify-center bg-zinc-950 p-4">
      <svg ref={svg} viewBox={`-1.5 -2 ${g.widthFt + 3} ${g.depthFt + 4.5}`} className={`h-full w-full select-none ${drawing ? 'cursor-crosshair' : ''}`} data-testid="plan" onClick={click}
        onPointerMove={(e) => { if (drag !== null && run) setRun(run.id, { points: run.points.map((p, i) => (i === drag ? at(e) : p)) }); }} onPointerUp={() => setDrag(null)} onPointerLeave={() => setDrag(null)}>
        <rect width={g.widthFt} height={g.depthFt} fill="#18181b" stroke="#52525b" strokeWidth={0.08} />
        {Array.from({ length: g.bays - 1 }, (_, i) => { const x = (g.widthFt * (i + 1)) / g.bays; return <line key={i} x1={x} x2={x} y1={0} y2={g.depthFt} stroke="#3f3f46" strokeWidth={0.05} strokeDasharray="0.4 0.4" />; })}
        {Array.from({ length: g.bays }, (_, i) => { const x = (g.widthFt * (i + 0.5)) / g.bays; return <g key={i}><rect x={x - g.doorWidthFt / 2} y={g.depthFt - 0.12} width={g.doorWidthFt} height={0.3} fill="#71717a" /><text x={x} y={g.depthFt + 1.4} fontSize={0.85} textAnchor="middle" fill="#a1a1aa">Door {i + 1}</text></g>; })}
        <text x={g.widthFt / 2} y={-0.7} fontSize={0.85} textAnchor="middle" fill="#a1a1aa">Back wall</text>
        <foreignObject width={g.widthFt} height={g.depthFt} style={{ pointerEvents: 'none' }}><canvas ref={canvas} style={{ width: '100%', height: '100%', display: 'block' }} /></foreignObject>
        {project.runs.map((r, i) => r.points[0] && (
          <g key={r.id} onClick={(e) => { if (!drawing) { e.stopPropagation(); set({ runId: r.id }); } }} style={{ cursor: drawing ? undefined : 'pointer' }}>
            <polyline points={r.points.map((p) => `${p[0]},${Y(p[1])}`).join(' ')} fill="none" stroke={runColor(i)} strokeWidth={r.id === runId ? 0.09 : 0.04} opacity={0.6} />
            <polyline points={r.points.map((p) => `${p[0]},${Y(p[1])}`).join(' ')} fill="none" stroke="transparent" strokeWidth={0.8} />
          </g>
        ))}
        {run?.points.map((p, i) => (
          <g key={i} style={{ cursor: 'grab' }} onPointerDown={(e) => { if (drawing) return; e.stopPropagation(); setDrag(i); }}
            onDoubleClick={() => run.points.length > 2 && setRun(run.id, { points: run.points.filter((_, k) => k !== i) })}>
            <circle cx={p[0]} cy={Y(p[1])} r={0.42} fill={i === 0 ? '#fff' : '#18181b'} stroke="#fff" strokeWidth={0.08} />
            {i === 0 && <text x={p[0]} y={Y(p[1]) + 0.2} fontSize={0.6} fontWeight={700} textAnchor="middle" fill="#000" pointerEvents="none">1</text>}
          </g>
        ))}
        {!drawing && run?.points.slice(1).map((p, i) => { const a = run.points[i]!, m: Pt = [(a[0] + p[0]) / 2, (a[1] + p[1]) / 2]; return (
          <g key={`m${i}`} style={{ cursor: 'copy' }} onPointerDown={(e) => { e.stopPropagation(); setRun(run.id, { points: [...run.points.slice(0, i + 1), m, ...run.points.slice(i + 1)] }); setDrag(i + 1); }}>
            <circle cx={m[0]} cy={Y(m[1])} r={0.26} fill="#3f3f46" stroke="#a1a1aa" strokeWidth={0.05} /></g>); })}
      </svg>
    </div>
  );
}
