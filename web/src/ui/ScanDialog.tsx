import { Camera, Film, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNet } from '../hardware/net';
import { sequenceMs } from '../map/codes';
import { apply, fitRobust, type H } from '../map/homography';
import { playSequence, practiceSource, readFilm, scanLive, videoSource, type Shot } from '../map/scan';
import { useApp } from '../state/store';
import type { Pt } from '../types';
import { Button, Field, Slider } from './controls';

type Way = 'camera' | 'film' | 'practice';

export function ScanDialog() {
  const { project, map, set, setMapped } = useApp(), g = project.garage, live = useNet((s) => s.live);
  const [way, setWay] = useState<Way | null>(null), [busy, setBusy] = useState<string | null>(null), [pct, setPct] = useState(0), [error, setError] = useState<string | null>(null);
  const [shot, setShot] = useState<Shot | null>(null), [marks, setMarks] = useState<(Pt | null)[]>([]), [fit, setFit] = useState<{ h: H; used: number; error: number } | null>(null);
  const [level, setLevel] = useState(70), video = useRef<HTMLVideoElement>(null), stop = useRef(false), stream = useRef<MediaStream | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const closeCamera = () => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; setCameraOn(false); };
  useEffect(() => () => { stop.current = true; closeCamera(); }, []);

  const bays = Array.from({ length: g.bays - 1 }, (_, i) => ((i + 1) * g.widthFt) / g.bays);
  const refs: { label: string; at: Pt }[] = [
    { label: 'the corner by the doors, on the left', at: [0, 0] }, { label: 'the corner by the doors, on the right', at: [g.widthFt, 0] },
    { label: 'the back corner on the right', at: [g.widthFt, g.depthFt] }, { label: 'the back corner on the left', at: [0, g.depthFt] },
    ...bays.flatMap((x, i) => [{ label: `above the doors, between bays ${i + 1} and ${i + 2}`, at: [x, 0] as Pt }, { label: `along the back wall, between bays ${i + 1} and ${i + 2}`, at: [x, g.depthFt] as Pt }]),
  ];
  const run = async (label: string, job: () => Promise<Shot | null | void>) => {
    stop.current = false; setBusy(label); setPct(0); setError(null);
    try { const s = await job(); if (s) { setShot(s); setMarks([]); setFit(null); } } catch (e) { setError((e as Error).message); }
    setBusy(null);
  };
  const cancelled = () => stop.current;
  const openCamera = async () => {
    setError(null);
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
      video.current!.srcObject = stream.current; await video.current!.play(); setCameraOn(true);
    } catch { setError('Could not open the camera. Allow camera access for this page and try again.'); }
  };
  const known = shot?.found.filter((f) => map.measured[f.index]) ?? [];
  const solve = (from: Pt[], to: Pt[]) => {
    const r = fitRobust(from, to, 1);
    if (r) { setFit(r); setError(null); } else setError('Those points do not line up. Start the marking again and click each spot carefully.');
  };
  const mark = (p: Pt | null) => {
    const m = [...marks, p]; setMarks(m);
    const got = m.flatMap((q, i) => (q ? [{ q, at: refs[i]!.at }] : []));
    if (got.length === 4 || (m.length === refs.length && got.length >= 4)) solve(got.map((x) => x.q), got.map((x) => x.at));
    else if (m.length === refs.length) setError('At least 4 spots are needed. Take the picture from somewhere that shows more of the ceiling edges.');
  };
  const placed = fit && shot ? shot.found.map((f) => ({ f, p: apply(fit.h, [f.x, f.y]) })).filter(({ p }) => p[0] > -1 && p[1] > -1 && p[0] < g.widthFt + 1 && p[1] < g.depthFt + 1) : [];
  const save = () => {
    setMapped({ ...project.mapped, ...Object.fromEntries(placed.map(({ f, p }) => [map.keys[f.index]!, [Math.round(Math.min(Math.max(p[0], 0), g.widthFt) * 100) / 100, Math.round(Math.min(Math.max(p[1], 0), g.depthFt) * 100) / 100] as Pt])) });
    closeCamera(); set({ scanning: false, view: 'plan' });
  };
  const needLive = way !== 'practice' && !live;
  return (
    <div className="absolute inset-0 z-20 flex flex-col overflow-y-auto bg-zinc-950 p-4 text-sm" role="dialog" aria-label="Find the lights with a camera">
      <div className="mb-3 flex items-center justify-between"><h2 className="text-base font-semibold">Find the lights with a camera</h2><button type="button" aria-label="Close" onClick={() => { stop.current = true; closeCamera(); set({ scanning: false }); }}><X size={18} /></button></div>
      {error && <p role="alert" className="mb-3 rounded bg-rose-950 px-3 py-2 text-xs text-rose-200">{error}</p>}
      {busy && <div className="mb-3 text-xs text-zinc-300">{busy}<div className="mt-1 h-1.5 rounded bg-zinc-800"><div className="h-full rounded bg-amber-500" style={{ width: `${pct * 100}%` }} /></div><div className="mt-2"><Button onClick={() => { stop.current = true; }}>Cancel</Button></div></div>}
      {!shot && <p className="mb-3 max-w-2xl text-xs text-zinc-400">Every LED blinks its own number at once, and the picture shows where each one is. Put the camera on the floor looking up, keep it still, and dim the room. If the whole ceiling does not fit, do several scans that overlap: later ones line themselves up.</p>}
      {!shot && !busy && (
        <div className="mb-3 grid max-w-3xl gap-2 sm:grid-cols-3">
          {([['film', Film, 'Film with a phone', 'Best picture. Film the lights, then open the film here.'], ['camera', Camera, "Use this computer's camera", 'Lay the laptop open on the floor, camera up.'], ['practice', Sparkles, 'Practice run', 'Pretend lights and camera. Nothing real is used.']] as const).map(([id, Icon, t, d]) => (
            <button key={id} type="button" onClick={() => { closeCamera(); setWay(id); setError(null); }} className={`rounded border p-3 text-left ${way === id ? 'border-amber-500 bg-amber-950/30' : 'border-zinc-700 hover:border-zinc-500'}`}><Icon size={18} className="mb-1 text-amber-400" /><div className="font-medium">{t}</div><div className="text-xs text-zinc-400">{d}</div></button>
          ))}
        </div>
      )}
      {!shot && way && !busy && (
        <div className="max-w-md space-y-3">
          {needLive && <p className="rounded bg-amber-950 px-3 py-2 text-xs text-amber-200">The real lights are not connected. Turn on "Send to the real lights" in the Connect tab first.</p>}
          {way !== 'practice' && <Field label="Light level while scanning"><Slider value={level} onChange={setLevel} min={15} max={255} /></Field>}
          {way === 'camera' && (cameraOn ? <Button variant="primary" disabled={needLive} onClick={() => run('Scanning, keep the camera still', () => scanLive(videoSource(video.current!), map.total, level, setPct, cancelled))}>Start the scan</Button> : <Button variant="primary" onClick={openCamera}>Open the camera</Button>)}
          {way === 'practice' && <Button variant="primary" testId="practice-scan" onClick={() => run('Scanning', () => scanLive(practiceSource(map, g), map.total, level, setPct, cancelled))}>Start the practice scan</Button>}
          {way === 'practice' && <p className="text-xs text-zinc-400">Afterwards press "Clear measured positions" in the Lights tab before mapping the real ceiling.</p>}
          {way === 'film' && <>
            <p className="text-xs text-zinc-300">1. Start filming on the phone. 2. Press Play. 3. Stop filming after about {Math.ceil(sequenceMs(map.total) / 1000)} seconds, when the lights return to normal. 4. Get the film onto this computer and open it.</p>
            <div className="flex gap-2"><Button variant="primary" disabled={needLive} onClick={() => run('Playing the sequence, keep filming', () => playSequence(map.total, level, setPct, cancelled))}>Play</Button>
              <label className="cursor-pointer rounded border border-zinc-700 bg-zinc-800 px-2 py-1 text-xs hover:bg-zinc-700">Open the film<input type="file" accept="video/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run('Reading the film', () => readFilm(f, map.total, setPct)); }} /></label></div>
          </>}
        </div>
      )}
      <video ref={video} muted playsInline className={`mt-3 max-h-[50vh] rounded ${cameraOn && !shot ? '' : 'hidden'}`} />
      {shot && (
        <div className="space-y-2">
          <p data-testid="scan-found">Found {shot.found.length} of {map.total} LEDs.{shot.found.length < map.total * 0.5 && ' That is few: try a darker room, a different light level, or another spot.'}</p>
          {!fit ? <>
            {known.length >= 8 && <div><Button variant="primary" onClick={() => solve(known.map((f) => [f.x, f.y]), known.map((f) => [map.xy[f.index * 2]!, map.xy[f.index * 2 + 1]!]))}>Line up using {known.length} LEDs already mapped</Button> <span className="text-xs text-zinc-400">or mark the ceiling by hand:</span></div>}
            {marks.length < refs.length && <p className="text-amber-300">Click <b data-testid="mark-prompt">{refs[marks.length]!.label}</b> <span className="text-xs text-zinc-400">(left and right as you stand at the doors looking in; {marks.filter(Boolean).length} of 4 marked)</span> <Button onClick={() => mark(null)}>Not visible</Button></p>}
          </> : <p data-testid="scan-placed">{placed.length} LEDs placed. {fit.used > 4 ? `Typical error ${(fit.error * 12).toFixed(1)} inches. ` : ''}Check the ceiling plan after saving. The dots below should sit on the lights.</p>}
          <div className="relative inline-block max-w-full">
            <img src={shot.picture} alt="Ceiling as the camera saw it" draggable={false} data-testid="scan-picture" className={`max-h-[60vh] max-w-full ${fit ? '' : 'cursor-crosshair'}`}
              onClick={(e) => { if (fit || marks.length >= refs.length) return; const r = e.currentTarget.getBoundingClientRect(); mark([((e.clientX - r.left) / r.width) * shot.w, ((e.clientY - r.top) / r.height) * shot.h]); }} />
            <svg viewBox={`0 0 ${shot.w} ${shot.h}`} className="pointer-events-none absolute inset-0 h-full w-full">
              {shot.found.map((f) => <circle key={f.index} cx={f.x} cy={f.y} r={4} fill="none" stroke="#4ade80" strokeWidth={1.2} />)}
              {marks.map((m, i) => m && <g key={i}><circle cx={m[0]} cy={m[1]} r={9} fill="none" stroke="#fbbf24" strokeWidth={2} /><circle cx={m[0]} cy={m[1]} r={1.5} fill="#fbbf24" /></g>)}
            </svg>
          </div>
          <div className="flex gap-2">{fit && <Button variant="primary" testId="scan-save" onClick={save}>Use these positions</Button>}<Button onClick={() => { setMarks([]); setFit(null); setError(null); }}>Mark again</Button><Button onClick={() => { setShot(null); setFit(null); setError(null); }}>Scan again</Button></div>
        </div>
      )}
    </div>
  );
}
