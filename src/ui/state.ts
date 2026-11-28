import { makeConfig, type DamageMode, type GameConfig } from '../core/config';
import type { ArmySetup, GroupSetup, Reaction, UnitType, Vec } from '../core/types';
import { PRESETS } from '../data/presets';

/** プレイヤーの編制・配置・指示と、対戦設定 */
export interface PlayerPlan {
  army: ArmySetup;
  presetId: string;
  damageMode: DamageMode;
}

const STORAGE_KEY = 'battle-formation:plan:v1';

export function configFor(plan: PlayerPlan): GameConfig {
  return makeConfig({ damageMode: plan.damageMode });
}

/** 初期状態：槍4・騎馬3・弓3 を 2 列に並べ、全部隊が単独グループ（矢印なし・反応「進む」） */
export function defaultPlan(): PlayerPlan {
  const types: UnitType[] = ['spear', 'spear', 'spear', 'spear', 'cavalry', 'cavalry', 'cavalry', 'archer', 'archer', 'archer'];
  const units = types.map((type, i) => ({
    id: `u${i + 1}`,
    type,
    pos: i < 5 ? { x: 1 + i * 2, y: 2.5 } : { x: 1 + (i - 5) * 2, y: 1 },
  }));
  return {
    army: {
      units,
      groups: units.map((u, i) => ({ id: `g${i + 1}`, unitIds: [u.id], path: [], reaction: 'advance' as Reaction })),
    },
    presetId: PRESETS[0].id,
    damageMode: 'all',
  };
}

export function loadPlan(): PlayerPlan {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as PlayerPlan;
      if (p.army?.units?.length && p.army.groups) return p;
    }
  } catch {
    /* 読めなければ初期状態 */
  }
  return defaultPlan();
}

export function savePlan(plan: PlayerPlan): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(plan));
  } catch {
    /* 保存できなくても続行 */
  }
}

export function groupOf(army: ArmySetup, unitId: string): GroupSetup {
  return army.groups.find((g) => g.unitIds.includes(unitId))!;
}

function nextGroupId(army: ArmySetup): string {
  let n = 1;
  const ids = new Set(army.groups.map((g) => g.id));
  while (ids.has(`g${n}`)) n++;
  return `g${n}`;
}

/** 選んだ部隊で新しいグループを作る（元のグループから抜ける。矢印は空、反応は「進む」） */
export function createGroup(army: ArmySetup, unitIds: string[]): string {
  const set = new Set(unitIds);
  for (const g of army.groups) g.unitIds = g.unitIds.filter((id) => !set.has(id));
  army.groups = army.groups.filter((g) => g.unitIds.length > 0);
  const id = nextGroupId(army);
  // 部隊の並び順（units の順）に揃える
  const ordered = army.units.map((u) => u.id).filter((id) => set.has(id));
  army.groups.push({ id, unitIds: ordered, path: [], reaction: 'advance' });
  return id;
}

/** グループを解除し、各部隊を単独グループに戻す */
export function ungroup(army: ArmySetup, groupId: string): void {
  const g = army.groups.find((x) => x.id === groupId);
  if (!g || g.unitIds.length <= 1) return;
  army.groups = army.groups.filter((x) => x !== g);
  for (const uid of g.unitIds) {
    army.groups.push({ id: nextGroupId(army), unitIds: [uid], path: [], reaction: g.reaction });
  }
}

export function setPath(army: ArmySetup, groupId: string, path: Vec[]): void {
  const g = army.groups.find((x) => x.id === groupId);
  if (g) g.path = path;
}
