import { create } from 'zustand';
import { buildMap, type PixelMap } from '../garage/model';
import { engine } from '../sim/engine';
import type { Garage, Project, Pt, Run, ShowSettings } from '../types';
import { defaultProject } from './defaults';

const KEY = 'garage-party:project';
export type Tab = 'garage' | 'lights' | 'show' | 'music' | 'connect';

/** Accept a saved project only if it has the right shape; fill in settings added since it was saved. */
export function parseProject(raw: unknown): Project | null {
  const p = raw as Partial<Project> | null, d = defaultProject();
  if (!p || p.format !== 'garage-party' || p.version !== 1 || !Array.isArray(p.runs)) return null;
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  const pt = (v: unknown): v is Pt => Array.isArray(v) && v.length === 2 && v.every(num);
  const garage = { ...d.garage, ...p.garage };
  if (!Object.values(garage).every((v) => num(v) && v > 0)) return null;
  if (!p.runs.every((r) => typeof r?.id === 'string' && typeof r.name === 'string' && num(r.count) && r.count >= 1 && Array.isArray(r.points) && r.points.every(pt))) return null;
  return { ...d, garage, runs: p.runs, mapped: Object.fromEntries(Object.entries(p.mapped ?? {}).filter(([, v]) => pt(v))), show: { ...d.show, ...p.show } };
}

function load(): Project {
  try { return parseProject(JSON.parse(localStorage.getItem(KEY) ?? 'null')) ?? defaultProject(); } catch { return defaultProject(); }
}

interface State {
  project: Project;
  map: PixelMap;
  tab: Tab;
  view: '3d' | 'plan';
  runId: string | null;
  drawing: boolean;
  scanning: boolean;
  blackout: boolean;
  set: (s: Partial<Pick<State, 'tab' | 'view' | 'runId' | 'drawing' | 'scanning'>>) => void;
  setProject: (p: Project) => void;
  setGarage: (g: Partial<Garage>) => void;
  setShow: (s: Partial<ShowSettings>) => void;
  setRun: (id: string, r: Partial<Run>) => void;
  setRuns: (r: Run[]) => void;
  setMapped: (m: Project['mapped']) => void;
  setBlackout: (b: boolean) => void;
}

export const useApp = create<State>((set, get) => {
  const first = load();
  const commit = (project: Project, remap = true) => {
    const map = remap ? buildMap(project) : get().map;
    engine.setProject(map, project.garage, project.show);
    try { localStorage.setItem(KEY, JSON.stringify(project)); } catch { /* storage full or blocked: keep running */ }
    set({ project, map });
  };
  const map = buildMap(first);
  engine.setProject(map, first.garage, first.show);
  return {
    project: first, map, tab: 'show', view: '3d', runId: first.runs[0]?.id ?? null, drawing: false, scanning: false, blackout: false,
    set: (s) => set(s),
    setProject: (p) => { commit(p); set({ runId: p.runs[0]?.id ?? null }); },
    setGarage: (g) => commit({ ...get().project, garage: { ...get().project.garage, ...g } }),
    setShow: (s) => commit({ ...get().project, show: { ...get().project.show, ...s } }, false),
    setRun: (id, r) => commit({ ...get().project, runs: get().project.runs.map((x) => (x.id === id ? { ...x, ...r } : x)) }),
    setRuns: (runs) => {
      const ids = new Set(runs.map((r) => r.id)), mapped = Object.fromEntries(Object.entries(get().project.mapped).filter(([k]) => ids.has(k.slice(0, k.lastIndexOf(':')))));
      commit({ ...get().project, runs, mapped });
      if (!runs.some((r) => r.id === get().runId)) set({ runId: runs[0]?.id ?? null });
    },
    setMapped: (mapped) => commit({ ...get().project, mapped }),
    setBlackout: (blackout) => { engine.blackout = blackout; set({ blackout }); },
  };
});
