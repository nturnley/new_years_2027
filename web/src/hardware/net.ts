import { create } from 'zustand';
import { engine } from '../sim/engine';

/** Another port can be set for tests, so they never meet a bridge that is running the real lights. */
function port(): number { try { return Number(localStorage.getItem('garage-party:bridge-port')) || 8766; } catch { return 8766; } }
const BASE = `127.0.0.1:${port()}`, KEY = 'garage-party:controller', FPS = 40;

interface Net {
  bridge: 'unknown' | 'up' | 'down';
  speakersListed: number;
  ip: string;
  info: { name: string; leds: number; version: string } | null;
  live: boolean;
  frames: number;
  error: string | null;
}
export const useNet = create<Net>(() => ({ bridge: 'unknown', speakersListed: 0, ip: read(), info: null, live: false, frames: 0, error: null }));
function read(): string { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } }

export async function callBridge<T>(path: string, body?: unknown, type = 'application/json'): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`http://${BASE}${path}`, body === undefined ? { signal: AbortSignal.timeout(20000) } : { method: 'POST', headers: { 'content-type': type }, body: body instanceof Blob ? body : JSON.stringify(body), signal: AbortSignal.timeout(60000) });
  } catch {
    useNet.setState({ bridge: 'down' });
    throw new Error('The bridge program is not running on this computer.');
  }
  const j = (await r.json()) as { result?: T; error?: string };
  if (j.error) throw new Error(j.error);
  return (j.result ?? j) as T;
}

export async function checkBridge(): Promise<boolean> {
  try {
    const s = await callBridge<{ speakers: number }>('/app/status');
    useNet.setState({ bridge: 'up', speakersListed: s.speakers });
    return true;
  } catch { return false; }
}

const wled = <T,>(path: string, body?: unknown) => callBridge<T>('/app/wled', { ip: useNet.getState().ip, path, method: body ? 'POST' : 'GET', body });

export async function connectController(ip: string): Promise<void> {
  stopLive();
  useNet.setState({ ip, info: null, error: null });
  try {
    const i = await wled<{ name?: string; ver?: string; leds?: { count?: number } }>('/json/info');
    useNet.setState({ info: { name: i.name ?? 'WLED', leds: i.leds?.count ?? 0, version: i.ver ?? '?' }, bridge: 'up' });
    try { localStorage.setItem(KEY, ip); } catch { /* not remembered */ }
  } catch (e) { useNet.setState({ error: (e as Error).message }); }
}

// ---- live frames. A worker keeps time because browsers slow down timers in tabs that are not in front.
let ws: WebSocket | null = null, clock: Worker | null = null, retry: ReturnType<typeof setTimeout> | undefined;

function openStream(): void {
  const s = new WebSocket(`ws://${BASE}/stream`);
  ws = s;
  s.onopen = () => s.send(JSON.stringify({ ip: useNet.getState().ip }));
  s.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as { ready?: boolean; frames?: number; error?: string };
    if (m.ready) useNet.setState({ error: null });
    if (m.frames) useNet.setState({ frames: m.frames });
    if (m.error) { stopLive(); useNet.setState({ error: m.error }); }
  };
  s.onclose = () => {
    if (ws !== s) return;
    ws = null;
    if (!useNet.getState().live) return;
    useNet.setState({ error: 'Lost the bridge; trying again.' });
    retry = setTimeout(openStream, 1500);
  };
}

export function startLive(): void {
  if (useNet.getState().live) return;
  useNet.setState({ live: true, frames: 0, error: null });
  openStream();
  clock = new Worker(URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${1000 / FPS})`])));
  clock.onmessage = () => {
    const frame = engine.tick(performance.now());
    // Skip rather than queue: late frames would put the lights behind the music.
    if (ws?.readyState === WebSocket.OPEN && ws.bufferedAmount < 32768 && frame.length) ws.send(frame as Uint8Array<ArrayBuffer>);
  };
}

export function stopLive(): void {
  if (!useNet.getState().live) return;
  useNet.setState({ live: false });
  clearTimeout(retry);
  clock?.terminate(); clock = null;
  const s = ws; ws = null;
  s?.close(); // WLED goes back to its own effect a few seconds after frames stop
}
