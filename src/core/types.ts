export type Side = 'player' | 'enemy';
export type UnitType = 'spear' | 'cavalry' | 'archer';
/** 敵発見時の反応：進む／止まる／引く */
export type Reaction = 'advance' | 'hold' | 'retreat';

export interface Vec {
  x: number;
  y: number;
}

export interface MarchWaypoint extends Vec {
  wait?: number;
}

export type MarchStart = { kind: 'time'; seconds: number } | { kind: 'contact'; allyId: string };
export type MarchWait =
  | { kind: 'departure' | 'waypoint'; remaining: number }
  | { kind: 'contact'; allyId: string };

/** 部隊の初期設定 */
export interface UnitSetup {
  id: string;
  type: UnitType;
  /** 初期位置（部隊の円の中心） */
  pos: Vec;
  /** 部隊がたどる点列。空なら待機 */
  path: MarchWaypoint[];
  marchStart?: MarchStart;
  reaction: Reaction;
}

/** 一軍の編制・配置・指示 */
export interface ArmySetup {
  units: UnitSetup[];
}

export interface BattleSetup {
  player: ArmySetup;
  enemy: ArmySetup;
}

export type EndReason = 'goal' | 'annihilation' | 'timeout';
export type Winner = Side | 'draw';

export interface UnitSnapshot {
  id: string;
  side: Side;
  type: UnitType;
  x: number;
  y: number;
  /** 戦場座標での向き（ラジアン） */
  heading: number;
  strength: number;
  engaged: boolean;
  alerted: boolean;
  marchWait?: MarchWait;
}

export interface BattleRipple {
  center: Vec;
  radius: number;
}

export interface Frame {
  time: number;
  units: UnitSnapshot[];
  ripples: BattleRipple[];
}

export interface BattleResult {
  winner: Winner;
  reason: EndReason;
  /** 終了時の経過時間（秒） */
  time: number;
  remaining: Record<Side, number>;
  /** 残存部隊数 */
  survivors: Record<Side, number>;
  /** 再生用のフレーム（ステップごと、先頭は初期状態） */
  frames: Frame[];
}
