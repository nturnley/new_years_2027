import { Building2, Clapperboard, Lightbulb, Moon, Music, Pause, Play, Plug, SkipBack, SkipForward } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { loadLibrary, next, pause, play, position, seek, useMusic } from './audio/music';
import { useNet } from './hardware/net';
import { EFFECTS } from './sim/effects';
import { MIDNIGHT, engine } from './sim/engine';
import { useApp, type Tab } from './state/store';
import { GarageView, type Shot } from './three/GarageView';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { PlanEditor } from './ui/PlanEditor';
import { ScanDialog } from './ui/ScanDialog';
import { ConnectPanel, GaragePanel, LightsPanel, MusicPanel, ShowPanel } from './ui/panels';

const TABS: { id: Tab; label: string; icon: typeof Music; panel: () => React.ReactNode }[] = [
  { id: 'garage', label: 'Garage', icon: Building2, panel: GaragePanel }, { id: 'lights', label: 'Lights', icon: Lightbulb, panel: LightsPanel }, { id: 'show', label: 'Show', icon: Clapperboard, panel: ShowPanel },
  { id: 'music', label: 'Music', icon: Music, panel: MusicPanel }, { id: 'connect', label: 'Connect', icon: Plug, panel: ConnectPanel },
];
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function useTick(ms: number) { const [, set] = useState(0); useEffect(() => { const t = setInterval(() => set((v) => v + 1), ms); return () => clearInterval(t); }, [ms]); }

function ToMidnight() {
  useTick(500);
  const now = Date.now(), left = engine.rehearsal !== null ? (engine.rehearsal - now) / 1000 : (MIDNIGHT - now) / 1000, s = Math.ceil(left);
  if (left <= 0) return <span className="text-sm font-semibold text-amber-300">Happy New Year 2027!</span>;
  const h = Math.floor(s / 3600);
  return <span className="text-xs text-zinc-300">{engine.rehearsal !== null ? 'Rehearsal: ' : '2027 in '}<b className="tabular-nums text-amber-300">{h ? `${h}h ` : ''}{Math.floor((s % 3600) / 60)}m {String(s % 60).padStart(2, '0')}s</b></span>;
}

function BeatDot() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => { let r = 0; const f = () => { r = requestAnimationFrame(f); if (ref.current) ref.current.style.opacity = String(0.2 + 0.8 * (1 - engine.sound(performance.now()).phase)); }; f(); return () => cancelAnimationFrame(r); }, []);
  return <span ref={ref} title="Beat" className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-400" />;
}

function Transport() {
  useTick(250);
  const m = useMusic(), song = m.songs.find((s) => s.id === m.current), blackout = useApp((s) => s.blackout), setBlackout = useApp((s) => s.setBlackout);
  const fx = engine.scene.split('/')[0], label = engine.scene === 'countdown' ? 'Countdown' : EFFECTS.find((e) => e.id === fx)?.label;
  return (
    <footer className="flex flex-wrap items-center gap-3 border-t border-zinc-800 px-4 py-2 text-xs">
      <div className="flex items-center gap-1"><button type="button" aria-label="Previous song" disabled={!m.songs.length} onClick={() => next(-1)} className="p-1 disabled:opacity-30"><SkipBack size={16} /></button>
        <button type="button" aria-label={m.playing ? 'Pause' : 'Play'} data-testid="play" disabled={!m.songs.length} onClick={() => (m.playing ? pause() : void play())} className="rounded-full bg-amber-600 p-2 text-white disabled:opacity-30">{m.playing ? <Pause size={16} /> : <Play size={16} />}</button>
        <button type="button" aria-label="Next song" disabled={!m.songs.length} onClick={() => next()} className="p-1 disabled:opacity-30"><SkipForward size={16} /></button></div>
      <BeatDot />
      <span className="max-w-48 truncate">{song?.name ?? 'No music: lights pulse at 120 bpm'}</span>
      {song && <><span className="tabular-nums text-zinc-400">{clock(position())}</span><input type="range" aria-label="Position in song" className="min-w-24 flex-1 accent-amber-500" min={0} max={song.duration} step={0.1} value={Math.min(position(), song.duration)} onChange={(e) => seek(e.target.valueAsNumber)} /><span className="tabular-nums text-zinc-400">{clock(song.duration)}</span></>}
      <span className="ml-auto text-zinc-400" data-testid="scene">{blackout ? 'Lights off' : engine.takeover ? 'Mapping' : label}</span>
      <button type="button" data-testid="blackout" aria-pressed={blackout} onClick={() => setBlackout(!blackout)} className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 font-medium ${blackout ? 'bg-rose-600 text-white' : 'border border-zinc-700 hover:bg-zinc-800'}`}><Moon size={14} /> {blackout ? 'Lights back on' : 'Blackout'}</button>
    </footer>
  );
}

export default function App() {
  const { tab, view, scanning, set, map } = useApp(), live = useNet((s) => s.live), [shot, setShot] = useState<Shot>('street'), [token, setToken] = useState(0);
  useEffect(() => { void loadLibrary(); }, []);
  const Panel = TABS.find((t) => t.id === tab)!.panel;
  const pill = (on: boolean) => `px-2.5 py-1 ${on ? 'bg-amber-600 text-white' : 'text-zinc-300 hover:text-white'}`;
  return (
    <div className="flex h-dvh flex-col bg-zinc-950 text-zinc-100">
      <header className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-x-4 border-b border-zinc-800 px-4 py-1">
        <div className="flex items-baseline gap-3"><h1 className="text-sm font-semibold tracking-wide">New Year 2027 garage</h1><span className="text-[11px] text-zinc-500">{map.total} ceiling LEDs{live && <b className="ml-2 text-emerald-400">LIVE</b>}</span></div><ToMidnight />
      </header>
      <div className="flex min-h-0 flex-1 flex-col-reverse md:flex-row">
        <aside className="flex max-h-[50%] w-full shrink-0 flex-col border-zinc-800 md:max-h-none md:w-[23.5rem] md:border-r">
          <nav className="flex border-b border-zinc-800">{TABS.map((t) => <button key={t.id} type="button" onClick={() => set({ tab: t.id, drawing: false, view: t.id === 'lights' ? 'plan' : '3d' })} className={`flex flex-1 items-center justify-center gap-1 py-2 text-[11px] ${tab === t.id ? 'border-b-2 border-amber-500 text-white' : 'text-zinc-400 hover:text-zinc-200'}`}><t.icon size={13} /> {t.label}</button>)}</nav>
          <div className="min-h-0 flex-1 overflow-y-auto"><ErrorBoundary key={tab} label={`${tab} tab`}><Panel /></ErrorBoundary></div>
        </aside>
        <main className="relative min-h-0 min-w-0 flex-1">
          <ErrorBoundary label="picture">{view === '3d' ? <GarageView shot={shot} token={token} /> : <PlanEditor />}</ErrorBoundary>
          <div className="absolute left-3 top-3 flex overflow-hidden rounded border border-zinc-700 bg-zinc-900/90 text-xs">
            {([['street', 'From the driveway'], ['floor', 'Look up'], ['above', 'From above']] as const).map(([s, l]) => <button key={s} type="button" className={pill(view === '3d' && shot === s)} onClick={() => { setShot(s); setToken((t) => t + 1); set({ view: '3d' }); }}>{l}</button>)}
            <button type="button" className={pill(view === 'plan')} onClick={() => set({ view: 'plan' })}>Ceiling plan</button>
          </div>
          {scanning && <ErrorBoundary label="camera scan"><ScanDialog /></ErrorBoundary>}
        </main>
      </div>
      <Transport />
    </div>
  );
}
