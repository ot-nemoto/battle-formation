import type { ArmySetup, Reaction, UnitType, Vec } from '../src/core';

/** 部隊の進軍ルートと反応に既定値を補う */
export function soloArmy(
  units: { id: string; type: UnitType; pos: Vec; path?: Vec[]; reaction?: Reaction }[],
): ArmySetup {
  return {
    units: units.map((u) => ({
      ...u,
      path: u.path ?? [],
      reaction: u.reaction ?? 'advance',
    })),
  };
}
