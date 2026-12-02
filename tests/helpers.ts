import type { ArmySetup, UnitSetup } from '../src/core';

/** 部隊の進軍ルートと反応に既定値を補う */
export function soloArmy(
  units: (Omit<UnitSetup, 'path' | 'reaction'> & Partial<Pick<UnitSetup, 'path' | 'reaction'>>)[],
): ArmySetup {
  return {
    units: units.map((u) => ({
      ...u,
      path: u.path ?? [],
      reaction: u.reaction ?? 'advance',
    })),
  };
}
