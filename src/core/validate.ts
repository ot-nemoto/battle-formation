import { EPS, type GameConfig } from './config';
import { dist } from './geometry';
import type { ArmySetup, Side } from './types';

/** 配置可能範囲（y の下限・上限） */
export function deployRange(side: Side, cfg: GameConfig): { yMin: number; yMax: number } {
  return side === 'player'
    ? { yMin: 0, yMax: cfg.deployDepth }
    : { yMin: cfg.fieldSize - cfg.deployDepth, yMax: cfg.fieldSize };
}

/** 一軍の設定を検査し、問題点の一覧を返す（空なら OK） */
export function validateArmy(army: ArmySetup, side: Side, cfg: GameConfig): string[] {
  const errors: string[] = [];
  const { yMin, yMax } = deployRange(side, cfg);
  const ids = new Set<string>();
  for (const u of army.units) {
    if (ids.has(u.id)) errors.push(`部隊ID重複: ${u.id}`);
    ids.add(u.id);
    const { x, y } = u.pos;
    if (x < -EPS || x > cfg.fieldSize + EPS || y < yMin - EPS || y > yMax + EPS) {
      errors.push(`配置範囲外: ${u.id} (${x}, ${y})`);
    }
  }
  for (let i = 0; i < army.units.length; i++) {
    for (let j = i + 1; j < army.units.length; j++) {
      if (dist(army.units[i].pos, army.units[j].pos) < cfg.unitDiameter - EPS) {
        errors.push(`部隊が重なっている: ${army.units[i].id} と ${army.units[j].id}`);
      }
    }
  }
  const assigned = new Map<string, string>();
  for (const g of army.groups) {
    if (g.unitIds.length === 0) errors.push(`空のグループ: ${g.id}`);
    for (const id of g.unitIds) {
      if (!ids.has(id)) errors.push(`グループ ${g.id} に存在しない部隊: ${id}`);
      if (assigned.has(id)) errors.push(`部隊 ${id} が複数グループに所属: ${assigned.get(id)}, ${g.id}`);
      assigned.set(id, g.id);
    }
  }
  for (const id of ids) {
    if (!assigned.has(id)) errors.push(`グループ未所属の部隊: ${id}`);
  }
  return errors;
}

/** 正式な対戦用の検査（総兵力・部隊数が規定どおりか）も含める */
export function validateArmyForMatch(army: ArmySetup, side: Side, cfg: GameConfig): string[] {
  const errors = validateArmy(army, side, cfg);
  if (army.units.length !== cfg.unitsPerSide) {
    errors.push(`部隊数が ${cfg.unitsPerSide} ではない: ${army.units.length}`);
  }
  return errors;
}
