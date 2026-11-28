import type { ArmySetup, Reaction, UnitType, Vec } from '../src/core';

/** 単独部隊（1 部隊のグループ）だけの軍を作る */
export function soloArmy(
  units: { id: string; type: UnitType; pos: Vec; path?: Vec[]; reaction?: Reaction }[],
): ArmySetup {
  return {
    units: units.map((u) => ({ id: u.id, type: u.type, pos: u.pos })),
    groups: units.map((u) => ({
      id: `g-${u.id}`,
      unitIds: [u.id],
      path: u.path ?? [],
      reaction: u.reaction ?? 'advance',
    })),
  };
}
