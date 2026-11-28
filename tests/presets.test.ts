import { describe, expect, it } from 'vitest';
import { makeConfig, validateArmyForMatch } from '../src/core';
import { mirrorArmy, PRESETS } from '../src/data/presets';

describe('敵プリセット', () => {
  it.each(PRESETS.map((p) => [p.name, p] as const))('%s は規定どおり（10部隊・配置範囲内・重なりなし）', (_, p) => {
    const cfg = makeConfig();
    expect(validateArmyForMatch(p.army, 'enemy', cfg)).toEqual([]);
    expect(validateArmyForMatch(mirrorArmy(p.army), 'player', cfg)).toEqual([]);
  });
  it('標準型は槍4・騎馬3・弓3', () => {
    const s = PRESETS.find((p) => p.id === 'standard')!;
    const count = (t: string) => s.army.units.filter((u) => u.type === t).length;
    expect([count('spear'), count('cavalry'), count('archer')]).toEqual([4, 3, 3]);
  });
});
