import type { MineralClass } from './types';

export type UpgradeCategory = 'rover' | 'base';

export type UpgradeId =
  | 'rover_rack'
  | 'rover_gyro'
  | 'rover_ram'
  | 'base_radar'
  | 'base_catapult'
  | 'base_reactor';

export interface ResourceBag {
  C: number;
  P: number;
  B: number;
}

export interface UpgradeDef {
  id: UpgradeId;
  category: UpgradeCategory;
  name: string;
  icon: string;
  maxLevel: number;
  /** Short 3-5 word summary per tier (zero walls of text!) */
  tierLabels: string[];
  /** Resource cost for tier 1, 2, 3 */
  costs: ResourceBag[];
}

export const UPGRADE_DEFS: UpgradeDef[] = [
  // === ROVER UPGRADES ===
  {
    id: 'rover_rack',
    category: 'rover',
    name: 'Магнитный кузов',
    icon: '🧲',
    maxLevel: 3,
    tierLabels: ['5 слотов · 6.5м', '6 слотов · 7.8м', '7 слотов · 9.0м', '7 слотов · 10.5м'],
    costs: [
      { C: 3, P: 0, B: 2 },
      { C: 5, P: 2, B: 3 },
      { C: 8, P: 3, B: 5 },
    ],
  },
  {
    id: 'rover_gyro',
    category: 'rover',
    name: 'Гиро-подвеска',
    icon: '🧭',
    maxLevel: 3,
    tierLabels: ['КД Shift 1.2с', '−22% крена · 1.0с', '−38% крена · 0.85с', '−52% крена · 0.7с'],
    costs: [
      { C: 2, P: 2, B: 2 },
      { C: 4, P: 3, B: 3 },
      { C: 7, P: 5, B: 5 },
    ],
  },
  {
    id: 'rover_ram',
    category: 'rover',
    name: 'Плазмо-таран',
    icon: '⚡',
    maxLevel: 3,
    tierLabels: ['Базовый таран', '+14% тяга · +35% таран', '+28% тяга · +75% таран', '+42% тяга · +120% таран'],
    costs: [
      { C: 2, P: 2, B: 0 },
      { C: 5, P: 4, B: 2 },
      { C: 8, P: 6, B: 3 },
    ],
  },

  // === BASE UPGRADES (physically build new 3D GLB modules on the outpost!) ===
  {
    id: 'base_radar',
    category: 'base',
    name: 'Орбитальный радар',
    icon: '📡',
    maxLevel: 3,
    tierLabels: ['Скан 225м · 6.5с', 'Скан 260м · 9.5с', 'Скан 290м · 12с', 'Авто-скан базы (12с)'],
    costs: [
      { C: 2, P: 2, B: 0 },
      { C: 4, P: 3, B: 2 },
      { C: 7, P: 5, B: 3 },
    ],
  },
  {
    id: 'base_catapult',
    category: 'base',
    name: 'Катапульта базы',
    icon: '⚡',
    maxLevel: 3,
    tierLabels: ['Hot-Drop +15%', 'Разгон +10 · +22%', 'Разгон +16 · +30%', 'Разгон +22 · +40%'],
    costs: [
      { C: 2, P: 2, B: 2 },
      { C: 4, P: 4, B: 3 },
      { C: 7, P: 6, B: 5 },
    ],
  },
  {
    id: 'base_reactor',
    category: 'base',
    name: 'Эвако-ракета',
    icon: '🚀',
    maxLevel: 3,
    tierLabels: ['150с · каркас 0/3', '160с · ступени 1/3', '170с · отсек 2/3', '180с · ГОТОВА 3/3'],
    costs: [
      { C: 3, P: 1, B: 2 },
      { C: 6, P: 3, B: 3 },
      { C: 10, P: 5, B: 5 },
    ],
  },
];

export interface ProgressionState {
  bank: ResourceBag;
  totalDelivered: ResourceBag;
  levels: Record<UpgradeId, number>;
  bestScore: number;
  totalRuns: number;
  launched: boolean;
}

export interface ComputedModifiers {
  maxSlots: number;
  grabRadius: number;
  gyroRollScale: number;
  shiftCooldown: number;
  baseDriveMult: number;
  baseSpeedMult: number;
  ramMult: number;
  scanRange: number;
  scanRevealTtl: number;
  scanCooldown: number;
  baseAutoScanInterval: number; // 0 = disabled
  catapultSpeedBoost: number;   // 0 = disabled
  catapultDuration: number;
  hotDropMult: number;
  rampRadius: number;
  sessionTime: number;
}

const STORAGE_KEY = 'kinetic_triplet_progression_v1';

export function defaultProgression(): ProgressionState {
  return {
    bank: { C: 0, P: 0, B: 0 },
    totalDelivered: { C: 0, P: 0, B: 0 },
    levels: {
      rover_rack: 0,
      rover_gyro: 0,
      rover_ram: 0,
      base_radar: 0,
      base_catapult: 0,
      base_reactor: 0,
    },
    bestScore: 0,
    totalRuns: 0,
    launched: false,
  };
}

export function isRocketReady(state: ProgressionState): boolean {
  return (
    state.levels.base_reactor >= 3 &&
    state.levels.base_radar >= 1 &&
    state.levels.base_catapult >= 1
  );
}

export function loadProgression(): ProgressionState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultProgression();
    const parsed = JSON.parse(raw) as Partial<ProgressionState>;
    const def = defaultProgression();
    return {
      bank: {
        C: Math.max(0, Math.floor(parsed.bank?.C ?? 0)),
        P: Math.max(0, Math.floor(parsed.bank?.P ?? 0)),
        B: Math.max(0, Math.floor(parsed.bank?.B ?? 0)),
      },
      totalDelivered: {
        C: Math.max(0, Math.floor(parsed.totalDelivered?.C ?? 0)),
        P: Math.max(0, Math.floor(parsed.totalDelivered?.P ?? 0)),
        B: Math.max(0, Math.floor(parsed.totalDelivered?.B ?? 0)),
      },
      levels: { ...def.levels, ...(parsed.levels ?? {}) },
      bestScore: Math.max(0, Math.floor(parsed.bestScore ?? 0)),
      totalRuns: Math.max(0, Math.floor(parsed.totalRuns ?? 0)),
      launched: Boolean(parsed.launched),
    };
  } catch {
    return defaultProgression();
  }
}

export function saveProgression(state: ProgressionState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota / private mode
  }
}

export function canAfford(bank: ResourceBag, cost: ResourceBag): boolean {
  return bank.C >= cost.C && bank.P >= cost.P && bank.B >= cost.B;
}

export function hasAnyAffordableUpgrade(state: ProgressionState): boolean {
  for (const def of UPGRADE_DEFS) {
    const cur = state.levels[def.id] ?? 0;
    if (cur < def.maxLevel && canAfford(state.bank, def.costs[cur])) {
      return true;
    }
  }
  return false;
}

export function buyUpgrade(state: ProgressionState, id: UpgradeId): boolean {
  const def = UPGRADE_DEFS.find((u) => u.id === id);
  if (!def) return false;
  const cur = state.levels[id] ?? 0;
  if (cur >= def.maxLevel) return false;
  const cost = def.costs[cur];
  if (!canAfford(state.bank, cost)) return false;
  state.bank.C -= cost.C;
  state.bank.P -= cost.P;
  state.bank.B -= cost.B;
  state.levels[id] = cur + 1;
  saveProgression(state);
  return true;
}

export function addBankedMineral(state: ProgressionState, cls: MineralClass, count = 1): void {
  state.bank[cls] += count;
  state.totalDelivered[cls] += count;
}

export function computeModifiers(levels: Record<UpgradeId, number>): ComputedModifiers {
  const rack = levels.rover_rack ?? 0;
  const gyro = levels.rover_gyro ?? 0;
  const ram = levels.rover_ram ?? 0;
  const radar = levels.base_radar ?? 0;
  const cat = levels.base_catapult ?? 0;
  const react = levels.base_reactor ?? 0;

  return {
    maxSlots: [5, 6, 7, 7][rack] ?? 5,
    grabRadius: [6.5, 7.8, 9.0, 10.5][rack] ?? 6.5,
    gyroRollScale: [1.0, 0.78, 0.62, 0.48][gyro] ?? 1.0,
    shiftCooldown: [1.2, 1.0, 0.85, 0.7][gyro] ?? 1.2,
    baseDriveMult: [1.0, 1.14, 1.28, 1.42][ram] ?? 1.0,
    baseSpeedMult: [1.0, 1.08, 1.16, 1.24][ram] ?? 1.0,
    ramMult: [1.0, 1.35, 1.75, 2.2][ram] ?? 1.0,
    scanRange: [225, 260, 290, 310][radar] ?? 225,
    scanRevealTtl: [6.5, 9.5, 12.0, 14.0][radar] ?? 6.5,
    scanCooldown: [1.4, 1.15, 0.9, 0.75][radar] ?? 1.4,
    baseAutoScanInterval: radar >= 3 ? 12.0 : 0,
    catapultSpeedBoost: [0, 10, 16, 22][cat] ?? 0,
    catapultDuration: [0, 2.0, 2.6, 3.2][cat] ?? 0,
    hotDropMult: [1.15, 1.22, 1.3, 1.4][cat] ?? 1.15,
    rampRadius: [16, 19, 22, 26][react] ?? 16,
    sessionTime: [150, 160, 170, 180][react] ?? 150,
  };
}
