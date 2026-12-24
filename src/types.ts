export type MineralClass = 'C' | 'P' | 'B';

export interface SimConfig {
  fixedDt: number;
  sessionTime: number;
  arenaRadius: number;
  rampRadius: number;
  maxSlots: number;
  baseValue: Record<MineralClass, number>;
  classMass: Record<MineralClass, number>;
  scanCooldown: number;
  scanSpeed: number;
  scanRange: number;
  scanRevealTtl: number;
  shiftCooldown: number;
  shiftDuration: number;
  grabRadius: number;
}

// Tuned to match sim_steelman.py (strict M_mix = 1.0: zero diversity multiplier tables!)
export const SIM_CONFIG: SimConfig = {
  fixedDt: 1 / 120,
  sessionTime: 150.0,
  arenaRadius: 200.0,
  rampRadius: 16.0,
  maxSlots: 5,
  baseValue: { C: 120, P: 25, B: 25 },
  classMass: { C: 0.55, P: 0.10, B: 0.50 },
  scanCooldown: 1.4,
  scanSpeed: 95.0,
  scanRange: 225.0,
  scanRevealTtl: 6.5,
  shiftCooldown: 1.2,
  shiftDuration: 0.85,
  grabRadius: 6.5,
};

export interface VeinState {
  id: number;
  cls: MineralClass;
  x: number;
  y: number;
  z: number;
  r: number;
  yaw: number;
  scale: number;
  respawn: number;
  revealedUntil: number;
  revealStrength: number;
  extractProgress: number;
}

export interface CargoItem {
  cls: MineralClass;
  value: number;
  spawnR: number;
}

export interface DroppedBlock {
  cls: MineralClass;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotZ: number;
  life: number;
  isEjected: boolean;
}

export interface InputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  scanPressed: boolean;
  shiftPressed: boolean;
  shiftHeld: boolean;
}

export function radialMultiplier(r: number): number {
  const t = Math.max(0, Math.min(1, (r - 35) / 155));
  return 1.0 + 1.4 * Math.pow(t, 1.2);
}

export function rockHardness(r: number): number {
  if (r < 75) return 14.0;
  if (r < 135) return 24.0;
  return 36.0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
