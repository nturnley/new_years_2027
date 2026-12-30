import { Camera, Download, FolderOpen, Pencil, Plus, Speaker, Trash2, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { addSongs, connectSpeakers, findSpeakers, play, removeSong, setDelay, setOutput, setVolume, useMusic } from '../audio/music';
import { LAYOUTS, MAX_LEDS } from '../garage/model';
import { checkBridge, connectController, startLive, stopLive, useNet } from '../hardware/net';
import { EFFECTS, PALETTES } from '../sim/effects';
import { engine } from '../sim/engine';
import { parseProject, useApp } from '../state/store';
import type { Run } from '../types';
import { Button, Field, NumberInput, Section, Select, Slider, Toggle, downloadJson } from './controls';
import { runColor } from './PlanEditor';

const id = () => Math.random().toString(36).slice(2, 8);
const Note = ({ children }: { children: React.ReactNode }) => <p className="text-[11px] leading-relaxed text-zinc-400">{children}</p>;
const Err = ({ children }: { children: React.ReactNode }) => <p role="alert" className="rounded bg-rose-950 px-2 py-1 text-xs text-rose-200">{children}</p>;

export function GaragePanel() {
  const { project, setGarage, setProject } = useApp(), g = project.garage, [error, setError] = useState<string | null>(null);
  const ft = (k: keyof typeof g, label: string, min: number, max: number, step = 0.25) => <Field label={label}><NumberInput value={g[k]} min={min} max={max} step={step} suffix={k === 'bays' ? '' : 'ft'} onChange={(v) => setGarage({ [k]: k === 'bays' ? Math.round(v) : v })} /></Field>;
  return <>
    <Section title="Size">{ft('widthFt', 'Width (across the doors)', 8, 100)}{ft('depthFt', 'Depth (doors to back wall)', 8, 100)}{ft('heightFt', 'Ceiling height', 6, 30)}<Note>Measure the inside. Width and depth set how evenly the effects move, so they matter most.</Note></Section>
    <Section title="Doors">{ft('bays', 'Number of bays', 1, 6, 1)}{ft('doorWidthFt', 'Door width', 4, 30)}{ft('doorHeightFt', 'Door height', 5, 20)}</Section>
    <Section title="Project file">
      <div className="flex gap-2"><Button onClick={() => downloadJson(project, 'garage-party.json')}><Download size={13} /> Save</Button>
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-zinc-700 bg-zinc-800 px-2 py-1 text-xs hover:bg-zinc-700"><FolderOpen size={13} /> Open<input type="file" accept=".json" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; let p = null; try { p = parseProject(JSON.parse(await f.text())); } catch { /* reported below */ } if (p) { setProject(p); setError(null); } else setError('That is not a garage project file.'); }} /></label></div>
      {error && <Err>{error}</Err>}<Note>Everything also saves by itself in this browser.</Note>
    </Section>
  </>;
}

export function LightsPanel() {
  const { project, map, runId, drawing, set, setRun, setRuns, setMapped } = useApp(), [layout, setLayout] = useState('bays'), [walking, setWalking] = useState(false);
  const runs = project.runs, total = runs.reduce((a, r) => a + r.count, 0), measured = map.measured.reduce((a, b) => a + b, 0), info = useNet((s) => s.info);
  useEffect(() => {
    if (!walking) return;
    // First LED green, last red, and a white dot walking the selected run, to check the wiring order.
    engine.takeover = (f, now) => { f.fill(0); const r = runs.findIndex((x) => x.id === runId); let s = 0; for (let i = 0; i < r; i++) s += runs[i]!.count; const n = runs[r]?.count ?? 0; for (let i = 0; i < n; i++) f[(s + i) * 3 + 2] = 25; const w = s + (Math.floor(now / 40) % Math.max(n, 1)); f.fill(200, w * 3, w * 3 + 3); if (n) { f.set([0, 200, 0], s * 3); f.set([200, 0, 0], (s + n - 1) * 3); } };
    return () => { engine.takeover = null; };
  }, [walking, runId, runs]);
  const move = (i: number, d: number) => { const r = [...runs]; const [x] = r.splice(i, 1); r.splice(i + d, 0, x!); setRuns(r); };
  return <>
    <Section title="Find them with a camera"><Button variant="primary" testId="open-scan" onClick={() => { setWalking(false); set({ scanning: true, drawing: false }); }}><Camera size={14} /> Scan the ceiling</Button>
      <Note>{measured ? `${measured} of ${map.total} LEDs measured (green on the plan). The rest are filled in between.` : 'The quickest way to map the real ceiling. Set the LED counts below first.'}</Note>
      {measured > 0 && <Button onClick={() => confirm('Forget all measured positions and go back to the drawn lines?') && setMapped({})}>Clear measured positions</Button>}</Section>
    <Section title="Runs, in wiring order" right={<Button onClick={() => { const r: Run = { id: id(), name: `Run ${runs.length + 1}`, count: 50, points: [[2, project.garage.depthFt / 2], [project.garage.widthFt - 2, project.garage.depthFt / 2]] }; setRuns([...runs, r]); set({ runId: r.id, view: 'plan' }); }}><Plus size={13} /> Add</Button>}>
      {runs.map((r, i) => (
        <div key={r.id} onClick={() => set({ runId: r.id, drawing: false })} className={`cursor-pointer rounded border p-2 ${r.id === runId ? 'border-amber-600 bg-amber-950/20' : 'border-zinc-800'}`}>
          <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: runColor(i) }} /><input aria-label="Run name" className="min-w-0 flex-1 bg-transparent text-xs focus:outline-none" value={r.name} onChange={(e) => setRun(r.id, { name: e.target.value })} /><NumberInput width="w-16" value={r.count} min={1} max={MAX_LEDS} suffix="LEDs" onChange={(v) => setRun(r.id, { count: Math.round(v) })} /></div>
          {r.id === runId && <div className="mt-2 flex flex-wrap gap-1">
            <Button onClick={() => { if (drawing) set({ drawing: false }); else { setRun(r.id, { points: [] }); set({ drawing: true, view: 'plan' }); } }} variant={drawing ? 'primary' : 'default'}><Pencil size={12} /> {drawing ? 'Done drawing' : 'Redraw'}</Button>
            <Button onClick={() => setRun(r.id, { points: [...r.points].reverse() })}>Flip direction</Button>
            <Button disabled={i === 0} onClick={() => move(i, -1)}>Up</Button><Button disabled={i === runs.length - 1} onClick={() => move(i, 1)}>Down</Button>
            <Button variant="danger" title="Delete this run" onClick={() => setRuns(runs.filter((x) => x.id !== r.id))}><Trash2 size={12} /></Button></div>}
        </div>
      ))}
      {drawing && <Note>Click along the ceiling plan where the wire goes, starting at the first LED. Press Done when finished.</Note>}
      <Note>{total} LEDs in total{info ? `; the controller is set up for ${info.leds}` : ''}. The first run is the one that starts at the controller's first LED.</Note>
      {info && info.leds !== total && <Err>The counts differ. Change the runs here, or the LED count in the controller's own settings page.</Err>}
      {total > MAX_LEDS && <Err>Only the first {MAX_LEDS} LEDs are used.</Err>}
      <Toggle label="Walk a dot along the selected run" checked={walking} onChange={setWalking} />{walking && <Note>Green is the first LED, red the last.</Note>}
    </Section>
    <Section title="Start from a common layout"><Field label="Layout"><Select value={layout} onChange={setLayout} width="w-48" options={Object.entries(LAYOUTS).map(([value, l]) => ({ value, label: l.label }))} /></Field>
      <Button onClick={() => { if (!confirm('Replace all runs? Measured positions are cleared too.')) return; const l = LAYOUTS[layout]!.build(project.garage); setRuns(l.map((r) => ({ ...r, id: id(), count: Math.max(1, Math.round(Math.min(total, MAX_LEDS) / l.length)) }))); set({ view: 'plan' }); }}>Use this layout</Button></Section>
  </>;
}

export function ShowPanel() {
  const { project, setShow } = useApp(), s = project.show, [rehearsing, setRehearsing] = useState(false);
  useEffect(() => { const t = setInterval(() => setRehearsing(engine.rehearsal !== null), 500); return () => clearInterval(t); }, []);
  return <>
    <Section title="Effects"><div className="flex rounded border border-zinc-700 text-xs">{(['auto', 'manual'] as const).map((m) => <button key={m} type="button" onClick={() => setShow({ mode: m })} className={`flex-1 py-1 ${s.mode === m ? 'bg-amber-600 text-white' : 'text-zinc-300'}`}>{m === 'auto' ? 'Automatic mix' : 'Pick one'}</button>)}</div>
      {s.mode === 'auto' ? <Field label="Change every"><Select value={s.beatsPerScene} onChange={(v) => setShow({ beatsPerScene: v })} options={[16, 32, 64, 128].map((v) => ({ value: v, label: `${v} beats` }))} /></Field> : <Field label="Colours"><Select value={s.palette} onChange={(palette) => setShow({ palette })} options={Object.entries(PALETTES).map(([value, p]) => ({ value, label: p.label }))} /></Field>}
      <div className="grid grid-cols-2 gap-1.5">{EFFECTS.map((e) => <button key={e.id} type="button" title={e.hint} onClick={() => setShow({ mode: 'manual', effect: e.id })} className={`rounded border px-2 py-1.5 text-left text-xs ${s.mode === 'manual' && s.effect === e.id ? 'border-amber-500 bg-amber-950/40' : 'border-zinc-700 hover:border-zinc-500'}`}>{e.label}</button>)}</div>
      {s.mode === 'manual' && <Note>{EFFECTS.find((e) => e.id === s.effect)?.hint}.</Note>}</Section>
    <Section title="Look"><Field label="Brightness"><Slider value={s.brightness} max={100} onChange={(brightness) => setShow({ brightness })} /></Field><Field label="Speed"><Slider value={s.speed} max={100} onChange={(speed) => setShow({ speed })} /></Field><Field label="Intensity"><Slider value={s.intensity} max={100} onChange={(intensity) => setShow({ intensity })} /></Field></Section>
    <Section title="Midnight"><Toggle label="Run the countdown on New Year's Eve" checked={s.armed} onChange={(armed) => setShow({ armed })} />
      <Note>Gold builds from 11:59, numbers from 10, then fireworks and 2027 for two minutes. Uses this computer's clock.</Note>
      <Field label="Numbers face people looking at"><Select width="w-24" value={s.readFacing} onChange={(readFacing) => setShow({ readFacing })} options={[{ value: 'back', label: 'the back wall' }, { value: 'doors', label: 'the doors' }]} /></Field>
      <Button testId="rehearse" onClick={() => { engine.rehearsal = rehearsing ? null : Date.now() + 15000; setRehearsing(!rehearsing); }}>{rehearsing ? 'Stop rehearsal' : 'Rehearse (15 seconds to midnight)'}</Button></Section>
  </>;
}

export function MusicPanel() {
  const m = useMusic(), listed = useNet((s) => s.speakersListed), [groups, setGroups] = useState<{ ip: string; port: number; name: string }[] | null>(null), [err, setErr] = useState<string | null>(null), [looking, setLooking] = useState(false);
  const attempt = async (f: () => Promise<void>) => { setLooking(true); setErr(null); try { await f(); } catch (e) { setErr((e as Error).message); } setLooking(false); };
  return <>
    <Section title="Songs" right={<label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-zinc-700 bg-zinc-800 px-2 py-1 text-xs hover:bg-zinc-700"><Upload size={13} /> Add<input type="file" accept="audio/*" multiple className="hidden" data-testid="add-songs" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void addSongs(f); }} /></label>}>
      {m.busy && <p className="text-xs text-amber-300">{m.busy}</p>}{m.error && <Err>{m.error}</Err>}
      {!m.songs.length && !m.busy && <Note>Add music files from this computer (MP3, M4A, FLAC, WAV). They stay in this browser. Streaming services will not work, because the lights need the file to find the beat.</Note>}
      {m.songs.map((s) => <div key={s.id} className={`flex items-center gap-2 rounded px-2 py-1 text-xs ${s.id === m.current ? 'bg-amber-950/40' : 'hover:bg-zinc-900'}`}><button type="button" className="min-w-0 flex-1 truncate text-left" onClick={() => void play(s.id)}>{s.name}</button><span className="text-[10px] tabular-nums text-zinc-500">{s.bpm ? `${Math.round(s.bpm)} bpm` : 'no beat'}</span><button type="button" aria-label={`Remove ${s.name}`} className="text-zinc-500 hover:text-rose-400" onClick={() => void removeSong(s.id)}><Trash2 size={12} /></button></div>)}
    </Section>
    <Section title="Play through"><Select width="w-full" value={m.output} onChange={setOutput} options={[{ value: 'computer', label: 'This computer (or its Bluetooth / cable)' }, { value: 'speakers', label: 'Garage speakers (Google Cast)' }]} />
      {m.output === 'speakers' && (m.cast.connected ? <>
        <p className="flex items-center gap-1.5 text-xs text-emerald-400"><Speaker size={13} /> Connected{m.cast.members?.length ? ` to ${m.cast.members.length} speakers` : ''}</p>
        <Field label="Volume"><Slider value={Math.round((m.cast.volume ?? 0) * 100)} max={100} onChange={(v) => setVolume(v / 100)} /></Field></> : <>
        <Button disabled={looking} onClick={() => attempt(async () => setGroups(await findSpeakers()))}>{looking ? 'Looking…' : 'Find the speakers'}</Button>
        {groups?.length === 0 && <Note>No speaker answered. Check that they are plugged in and on the Wi-Fi.</Note>}
        {groups?.map((g) => <Button key={`${g.ip}:${g.port}`} disabled={looking} onClick={() => attempt(() => connectSpeakers(g.ip, g.port))}><Speaker size={13} /> {g.name}</Button>)}
        <Note>Needs the bridge program (Connect tab){listed ? `; ${listed} speakers are listed in its settings` : ''}.</Note></>)}
      {err && <Err>{err}</Err>}</Section>
    <Section title="Line up lights and sound"><Field label="Move the lights"><NumberInput value={m.delay[m.output]} min={-3000} max={3000} step={20} suffix="ms" onChange={setDelay} /></Field><Note>If the lights hit before you hear the beat, raise this. If they are late, lower it. Bluetooth usually needs 150 to 300. Remembered separately for each output.</Note></Section>
  </>;
}

export function ConnectPanel() {
  const n = useNet(), total = useApp((s) => s.map.total), [ip, setIp] = useState(n.ip), [busy, setBusy] = useState(false);
  useEffect(() => { void checkBridge(); const t = setInterval(() => void checkBridge(), 4000); return () => clearInterval(t); }, []);
  return <>
    <Section title="1. Bridge program">{n.bridge === 'up' ? <p className="text-xs text-emerald-400">Running</p> : <><p className="text-xs text-amber-300">{n.bridge === 'down' ? 'Not running' : 'Checking…'}</p><Note>On this computer, in the project folder, run:</Note><code className="block rounded bg-zinc-900 px-2 py-1 text-xs">./tools/bridge/start.sh</code><Note>Web pages cannot talk to LED controllers directly, so this small program passes the frames on. If Chrome asks to reach devices on your network, allow it.</Note></>}</Section>
    <Section title="2. LED controller (WLED)"><form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); setBusy(true); await connectController(ip.trim()); setBusy(false); }}><input aria-label="Controller address" placeholder="192.168.x.x" className="w-32 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs" value={ip} onChange={(e) => setIp(e.target.value)} /><button type="submit" disabled={busy || !ip.trim()} className="rounded bg-amber-600 px-3 py-1 text-xs text-white disabled:opacity-40">{busy ? 'Connecting…' : 'Connect'}</button></form>
      {n.info ? <Note>{n.info.name}, WLED {n.info.version}, set up for {n.info.leds} LEDs.{n.info.leds !== total && ` This project has ${total}; fix that in the Lights tab.`}</Note> : <Note>The address is in the WLED app, under the controller's name.</Note>}{n.error && <Err>{n.error}</Err>}</Section>
    <Section title="3. Go live"><Toggle label="Send to the real lights" checked={n.live} onChange={(v) => { if (!v) stopLive(); else if (n.info) startLive(); }} />{!n.info && <Note>Connect the controller first.</Note>}{n.live && <Note>{n.frames} frames sent. Keep this page open during the party; it can be behind other windows.</Note>}</Section>
  </>;
}
