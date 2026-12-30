import { bayLoop } from '../garage/model';
import type { Garage, Project } from '../types';

/** A typical 3-car garage. Every number here is a placeholder until the real one is measured. */
export function defaultProject(): Project {
  const garage: Garage = { widthFt: 30, depthFt: 22, heightFt: 9, bays: 3, doorWidthFt: 8, doorHeightFt: 7 };
  return {
    format: 'garage-party', version: 1, garage,
    runs: [0, 1, 2].map((b) => ({ id: `bay${b + 1}`, name: `Bay ${b + 1} loop`, count: 150, points: bayLoop(garage, b) })),
    mapped: {},
    show: { mode: 'auto', effect: 'bubbles', palette: 'champagne', speed: 50, intensity: 60, brightness: 50, beatsPerScene: 32, readFacing: 'back', armed: true },
  };
}
