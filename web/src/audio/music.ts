import { create } from 'zustand';
import { callBridge } from '../hardware/net';
import { engine } from '../sim/engine';
import { analyze, type Analysis } from './analyze';

export interface Song { id: string; name: string; duration: number; bpm: number }
interface Stored extends Song { blob: Blob; analysis: Analysis; added: number }
interface CastStatus { connected: boolean; state?: string; pos?: number; idle?: string | null; members?: string[]; url?: string; volume?: number | null }

interface Music {
  songs: Song[];
  current: string | null;
  playing: boolean;
  busy: string | null;
  error: string | null;
  output: 'computer' | 'speakers';
  /** Milliseconds to move the lights, per output. Positive = lights later. */
  delay: { computer: number; speakers: number };
  cast: CastStatus;
}
const DELAY = 'garage-party:delay';
const savedDelay = () => { try { return { computer: 0, speakers: 0, ...JSON.parse(localStorage.getItem(DELAY) ?? '{}') }; } catch { return { computer: 0, speakers: 0 }; } };
export const useMusic = create<Music>(() => ({ songs: [], current: null, playing: false, busy: null, error: null, output: 'computer', delay: savedDelay(), cast: { connected: false } }));
const set = useMusic.setState, get = useMusic.getState;

// ---- songs live in this browser only (IndexedDB); they are never uploaded anywhere
let dbp: Promise<IDBDatabase> | null = null;
const db = () => (dbp ??= new Promise((res, rej) => {
  const r = indexedDB.open('garage-party', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('songs', { keyPath: 'id' });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
}));
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((res, rej) => { const r = fn(d.transaction('songs', mode).objectStore('songs')); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

const audio = typeof Audio === 'undefined' ? null : new Audio();
let loaded: Stored | null = null, castAt = 0, castSong = '', poll: ReturnType<typeof setInterval> | undefined, token = 0;

export function position(): number {
  const s = get();
  if (s.output === 'computer') return audio?.currentTime ?? 0;
  return (s.cast.pos ?? 0) + (s.cast.state === 'PLAYING' ? (performance.now() - castAt) / 1000 : 0);
}
engine.songTime = () => {
  const s = get();
  const sounding = s.output === 'computer' ? !!audio && !audio.paused : s.cast.state === 'PLAYING';
  return s.playing && sounding ? Math.max(0, position() - s.delay[s.output] / 1000) : null;
};

const fail = (e: unknown) => set({ error: e instanceof Error ? e.message : String(e), busy: null });

export async function loadLibrary(): Promise<void> {
  try {
    const all = (await tx('readonly', (s) => s.getAll())) as Stored[];
    set({ songs: all.sort((a, b) => a.added - b.added).map(({ id, name, duration, bpm }) => ({ id, name, duration, bpm })) });
  } catch { set({ error: 'This browser will not store songs (private window?).' }); }
}

export async function addSongs(files: Iterable<File>): Promise<void> {
  const ctx = new AudioContext();
  set({ error: null });
  for (const f of files) {
    const name = f.name.replace(/\.[^.]+$/, '');
    try {
      set({ busy: `Reading ${name}` });
      const buf = await ctx.decodeAudioData(await f.arrayBuffer()), mono = new Float32Array(buf.length);
      for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) mono[i]! += d[i]! / buf.numberOfChannels; }
      const analysis = await analyze(mono, buf.sampleRate, (p) => set({ busy: `Finding the beat in ${name} (${Math.round(p * 100)}%)` }));
      const song: Stored = { id: crypto.randomUUID(), name, duration: buf.duration, bpm: analysis.bpm, blob: new Blob([f], { type: f.type || 'audio/mpeg' }), analysis, added: Date.now() };
      await tx('readwrite', (s) => s.put(song));
      set({ songs: [...get().songs, { id: song.id, name, duration: song.duration, bpm: song.bpm }] });
    } catch (e) { set({ error: `Could not add ${name}: ${e instanceof Error ? e.message : e}` }); }
  }
  set({ busy: null });
  void ctx.close();
}

export async function removeSong(id: string): Promise<void> {
  if (get().current === id) stop();
  await tx('readwrite', (s) => s.delete(id));
  set({ songs: get().songs.filter((s) => s.id !== id), current: get().current === id ? null : get().current });
}

export async function play(id = get().current ?? get().songs[0]?.id): Promise<void> {
  if (!id || !audio) return;
  const mine = ++token;
  set({ error: null });
  try {
    if (loaded?.id !== id) {
      const s = (await tx('readonly', (o) => o.get(id))) as Stored | undefined;
      if (mine !== token) return;
      if (!s) throw new Error('That song is no longer stored in this browser.');
      loaded = s; castSong = '';
      URL.revokeObjectURL(audio.src);
      audio.src = URL.createObjectURL(s.blob);
    }
    engine.analysis = loaded!.analysis;
    set({ current: id, playing: true });
    if (get().output === 'computer') await audio.play();
    else if (castSong && get().cast.state === 'PAUSED') castUpdate(await callBridge('/app/cast', { op: 'play' }));
    else {
      set({ busy: 'Sending the song to the speakers' });
      const song = await callBridge<string>('/app/song', loaded!.blob, loaded!.blob.type);
      if (mine !== token) return;
      castUpdate(await callBridge('/app/cast', { op: 'load', song, type: loaded!.blob.type, title: loaded!.name }));
      castSong = song;
      set({ busy: null });
    }
  } catch (e) { if (mine === token) { set({ playing: false }); fail(e); } }
}

export function pause(): void {
  token++;
  set({ playing: false, busy: null });
  if (get().output === 'computer') audio?.pause();
  else if (get().cast.connected) callBridge<CastStatus>('/app/cast', { op: 'pause' }).then(castUpdate, fail);
}
function stop(): void {
  token++;
  audio?.pause();
  if (get().output === 'speakers' && get().cast.connected && castSong) callBridge<CastStatus>('/app/cast', { op: 'stop' }).then(castUpdate, fail);
  castSong = '';
  set({ playing: false, busy: null });
}
export function seek(t: number): void {
  if (get().output === 'computer') { if (audio) audio.currentTime = t; } else callBridge<CastStatus>('/app/cast', { op: 'seek', at: t }).then(castUpdate, fail);
}
export function next(step = 1): void {
  const { songs, current } = get();
  if (!songs.length) return;
  const i = songs.findIndex((s) => s.id === current);
  loaded = null;
  void play(songs[(i + step + songs.length) % songs.length]!.id);
}
export function setDelay(ms: number): void {
  const s = get(), delay = { ...s.delay, [s.output]: ms };
  set({ delay });
  try { localStorage.setItem(DELAY, JSON.stringify(delay)); } catch { /* not remembered */ }
}

// ---- speakers
function castUpdate(c: CastStatus): void {
  castAt = performance.now();
  const s = get();
  set({ cast: c });
  // The song we sent has ended on its own: go to the next one.
  if (s.playing && s.output === 'speakers' && castSong && c.url === castSong && c.state === 'IDLE') {
    if (c.idle === 'FINISHED') next();
    else if (c.idle === 'ERROR') { castSong = ''; set({ playing: false, error: 'The speakers could not fetch the song from this computer. A firewall is the usual cause.' }); }
  }
}
export const findSpeakers = () => callBridge<{ ip: string; port: number; name: string }[]>('/app/speakers/find', {});
export async function connectSpeakers(ip: string, port: number): Promise<void> {
  castUpdate(await callBridge('/app/cast', { op: 'connect', ip, port }));
  clearInterval(poll);
  poll = setInterval(() => { callBridge<CastStatus>('/app/cast').then(castUpdate, () => set({ cast: { connected: false } })); }, 1000);
}
export function setOutput(output: Music['output']): void { stop(); set({ output }); }
export function setVolume(volume: number): void { callBridge<CastStatus>('/app/cast', { op: 'volume', volume }).then(castUpdate, fail); }

audio?.addEventListener('ended', () => next());
