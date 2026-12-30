export type Vec3 = [number, number, number];
/** Ceiling position in feet. x: left to right, y: 0 at the garage doors, increasing toward the back wall (plan seen from above). */
export type Pt = [number, number];

export interface Garage {
  widthFt: number;
  depthFt: number;
  heightFt: number;
  bays: number;
  doorWidthFt: number;
  doorHeightFt: number;
}

/** One stretch of LEDs, evenly spaced along a line drawn on the ceiling plan. Runs are listed in wiring order. */
export interface Run {
  id: string;
  name: string;
  count: number;
  points: Pt[];
}

export interface EffectSettings {
  effect: string;
  speed: number; // 0..100, 50 = normal
  intensity: number; // 0..100
  palette: string;
}

export type ShowMode = 'auto' | 'manual';

export interface ShowSettings extends EffectSettings {
  mode: ShowMode;
  beatsPerScene: number;
  /** 0..100 */
  brightness: number;
  /** Which way people face when they look up to read text. */
  readFacing: 'back' | 'doors';
  /** Start the countdown by itself on New Year's Eve. */
  armed: boolean;
}

export interface Project {
  format: 'garage-party';
  version: 1;
  garage: Garage;
  runs: Run[];
  /** Measured positions from the camera, keyed by `${runId}:${index}`. They win over the drawn line. */
  mapped: Record<string, Pt>;
  show: ShowSettings;
}
