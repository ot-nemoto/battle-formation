import type { ArmySetup, UnitType, Vec } from '../core/types';

/**
 * 敵プリセット。座標は敵側（y が大きい側、配置は y ≥ 7、自陣本陣 (5,10)、狙う本陣 (5,0)）で定義する。
 * プレイヤー側に置く場合は mirrorArmy で上下反転する。
 */
export interface Preset {
  id: string;
  name: string;
  description: string;
  army: ArmySetup;
}

const u = (id: string, type: UnitType, x: number, y: number) => ({ id, type, pos: { x, y } });
const P = (x: number, y: number): Vec => ({ x, y });

/** 1. 標準型：槍4・騎馬3・弓3。前衛に槍、中央から本陣へ進み、本陣前に守りを残す */
const standard: Preset = {
  id: 'standard',
  name: '標準型',
  description: '前衛に槍4、その後ろに騎馬2・弓1の主力7部隊が中央から本陣へ直進。騎馬1・弓2が本陣前に残って守る。',
  army: {
    units: [
      u('s1', 'spear', 3.5, 7),
      u('s2', 'spear', 4.5, 7),
      u('s3', 'spear', 5.5, 7),
      u('s4', 'spear', 6.5, 7),
      u('c1', 'cavalry', 4, 8),
      u('a1', 'archer', 5, 8),
      u('c2', 'cavalry', 6, 8),
      u('c3', 'cavalry', 5, 9),
      u('a2', 'archer', 4, 9.5),
      u('a3', 'archer', 6, 9.5),
    ],
    groups: [
      { id: 'main', unitIds: ['s1', 's2', 's3', 's4', 'c1', 'a1', 'c2'], path: [P(5, 0)], reaction: 'advance' },
      { id: 'guard', unitIds: ['c3', 'a2', 'a3'], path: [], reaction: 'advance' },
    ],
  },
};

/** 2. 団子型：全10部隊を1グループに固め、まっすぐ敵本陣へ突っ込む（反応：進む） */
const dango: Preset = {
  id: 'dango',
  name: '団子型',
  description: '槍4・騎馬3・弓3（標準型と同じ割り振り）を前から槍・騎馬・弓の3列に詰めて1グループにし、本陣へ直進。',
  army: {
    units: [
      u('s1', 'spear', 3.5, 7),
      u('s2', 'spear', 4.5, 7),
      u('s3', 'spear', 5.5, 7),
      u('s4', 'spear', 6.5, 7),
      u('c1', 'cavalry', 4, 8),
      u('c2', 'cavalry', 5, 8),
      u('c3', 'cavalry', 6, 8),
      u('a1', 'archer', 4, 9),
      u('a2', 'archer', 5, 9),
      u('a3', 'archer', 6, 9),
    ],
    groups: [
      {
        id: 'all',
        unitIds: ['s1', 's2', 's3', 's4', 'c1', 'c2', 'c3', 'a1', 'a2', 'a3'],
        path: [P(5, 0)],
        reaction: 'advance',
      },
    ],
  },
};

/** 3. 分散型：左・中央・右の3グループ。側面のグループは回り込んで本陣を狙う */
const spread: Preset = {
  id: 'spread',
  name: '分散型',
  description:
    '左右に槍・騎馬・弓の3部隊ずつ、中央に槍2・騎馬1・弓1。中央は本陣へ直進、左右は戦場の端沿いに下って横から本陣へ回り込む。反応はすべて「進む」。',
  army: {
    units: [
      u('l1', 'spear', 0.8, 7),
      u('l2', 'cavalry', 1.8, 7),
      u('l3', 'archer', 1.3, 7.9),
      u('m1', 'spear', 4.5, 7),
      u('m2', 'spear', 5.5, 7),
      u('m3', 'cavalry', 4.5, 8),
      u('m4', 'archer', 5.5, 8),
      u('r1', 'spear', 9.2, 7),
      u('r2', 'cavalry', 8.2, 7),
      u('r3', 'archer', 8.7, 7.9),
    ],
    groups: [
      { id: 'left', unitIds: ['l1', 'l2', 'l3'], path: [P(1.3, 2), P(5, 0)], reaction: 'advance' },
      { id: 'center', unitIds: ['m1', 'm2', 'm3', 'm4'], path: [P(5, 0)], reaction: 'advance' },
      { id: 'right', unitIds: ['r1', 'r2', 'r3'], path: [P(8.7, 2), P(5, 0)], reaction: 'advance' },
    ],
  },
};

export const PRESETS: Preset[] = [standard, dango, spread];

export function getPreset(id: string): Preset {
  const p = PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(`unknown preset: ${id}`);
  return p;
}

/** 上下反転（x はそのまま、y → fieldSize − y）。敵側の定義をプレイヤー側に置くときに使う */
export function mirrorArmy(army: ArmySetup, fieldSize = 10): ArmySetup {
  const m = (p: Vec): Vec => ({ x: p.x, y: fieldSize - p.y });
  return {
    units: army.units.map((x) => ({ ...x, pos: m(x.pos) })),
    groups: army.groups.map((g) => ({ ...g, unitIds: [...g.unitIds], path: g.path.map(m) })),
  };
}
