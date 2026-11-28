import { EPS, makeConfig, type GameConfig } from './config';
import { add, dist, len, maxFractionOutsideCircle, scale, stepToward, sub } from './geometry';
import type {
  ArmySetup,
  BattleResult,
  BattleSetup,
  EndReason,
  Frame,
  Reaction,
  Side,
  UnitType,
  Vec,
  Winner,
} from './types';
import { validateArmy } from './validate';

/** 三すくみ：キーの兵種が値の兵種に有利 */
const BEATS: Record<UnitType, UnitType> = {
  spear: 'cavalry',
  cavalry: 'archer',
  archer: 'spear',
};

/** attacker が defender に与える減りの倍率 */
export function matchupMultiplier(attacker: UnitType, defender: UnitType, cfg: GameConfig): number {
  if (BEATS[attacker] === defender) return cfg.advantageMultiplier;
  if (BEATS[defender] === attacker) return 1 / cfg.advantageMultiplier;
  return 1;
}

export type BattleEvent =
  | { time: number; kind: 'contact'; a: string; b: string }
  | { time: number; kind: 'destroyed'; unit: string }
  | { time: number; kind: 'reactStart'; group: string; target: string; reaction: Reaction }
  | { time: number; kind: 'reactEnd'; group: string; target: string; why: 'destroyed' | 'lost' }
  | { time: number; kind: 'goal'; unit: string };

interface UnitState {
  id: string;
  side: Side;
  type: UnitType;
  pos: Vec;
  strength: number;
  alive: boolean;
  group: GroupState;
  /** グループ基準点からの定位置のずれ */
  offset: Vec;
}

interface GroupState {
  id: string;
  side: Side;
  members: UnitState[];
  /** グループ基準点（初期値はメンバー初期位置の重心） */
  anchor: Vec;
  path: Vec[];
  /** 次に向かう矢印の点の番号（path.length なら矢印を消化済み＝待機） */
  pathIdx: number;
  reaction: Reaction;
  target: UnitState | null;
}

export interface SimulationState {
  time: number;
  steps: number;
  finished: boolean;
  result: Omit<BattleResult, 'frames'> | null;
}

const qualify = (side: Side, id: string) => `${side === 'player' ? 'P' : 'E'}:${id}`;

export class Simulation {
  readonly cfg: GameConfig;
  readonly units: UnitState[] = [];
  readonly groups: GroupState[] = [];
  readonly events: BattleEvent[] = [];
  readonly frames: Frame[] = [];
  steps = 0;
  finished = false;
  result: Omit<BattleResult, 'frames'> | null = null;
  /** 接敵の開始ステップ（キー：両部隊の内部ID） */
  private contactStart = new Map<string, number>();
  private readonly goals: Record<Side, Vec>;

  constructor(setup: BattleSetup, cfg: GameConfig = makeConfig()) {
    this.cfg = cfg;
    this.goals = {
      player: { x: cfg.fieldSize / 2, y: 0 },
      enemy: { x: cfg.fieldSize / 2, y: cfg.fieldSize },
    };
    this.addArmy(setup.player, 'player');
    this.addArmy(setup.enemy, 'enemy');
    this.recordFrame();
  }

  get time(): number {
    return this.steps * this.cfg.dt;
  }

  private addArmy(army: ArmySetup, side: Side): void {
    const errors = validateArmy(army, side, this.cfg);
    if (errors.length) throw new Error(`${side} の設定が不正です:\n${errors.join('\n')}`);
    const byId = new Map(army.units.map((u) => [u.id, u]));
    for (const g of army.groups) {
      const setups = g.unitIds.map((id) => byId.get(id)!);
      const anchor = {
        x: setups.reduce((s, u) => s + u.pos.x, 0) / setups.length,
        y: setups.reduce((s, u) => s + u.pos.y, 0) / setups.length,
      };
      const group: GroupState = {
        id: qualify(side, g.id),
        side,
        members: [],
        anchor,
        path: g.path.map((p) => ({ ...p })),
        pathIdx: 0,
        reaction: g.reaction,
        target: null,
      };
      for (const s of setups) {
        const u: UnitState = {
          id: qualify(side, s.id),
          side,
          type: s.type,
          pos: { ...s.pos },
          strength: this.cfg.unitStrength,
          alive: true,
          group,
          offset: sub(s.pos, anchor),
        };
        group.members.push(u);
      }
      this.groups.push(group);
    }
    // 部隊の処理順は設定の units の並び順に固定する
    const order = new Map(army.units.map((u, i) => [qualify(side, u.id), i]));
    const sideUnits = this.groups
      .filter((g) => g.side === side)
      .flatMap((g) => g.members)
      .sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    this.units.push(...sideUnits);
  }

  private alive(side?: Side): UnitState[] {
    return this.units.filter((u) => u.alive && (side === undefined || u.side === side));
  }

  private inContact(a: UnitState, b: UnitState): boolean {
    return dist(a.pos, b.pos) <= this.cfg.unitDiameter + EPS;
  }

  private engagedEnemies(u: UnitState): UnitState[] {
    return this.units.filter((e) => e.alive && e.side !== u.side && this.inContact(u, e));
  }

  /** 1 ステップ進める */
  step(): void {
    if (this.finished) return;
    const cfg = this.cfg;
    const dt = cfg.dt;
    const t = this.time;

    // 1. 接敵の判定
    const engaged = new Map<UnitState, UnitState[]>();
    for (const u of this.alive()) engaged.set(u, this.engagedEnemies(u));
    const liveKeys = new Set<string>();
    for (const [u, es] of engaged) {
      for (const e of es) {
        if (u.side !== 'player') continue;
        const key = `${u.id}|${e.id}`;
        liveKeys.add(key);
        if (!this.contactStart.has(key)) {
          this.contactStart.set(key, this.steps);
          this.events.push({ time: t, kind: 'contact', a: u.id, b: e.id });
        }
      }
    }
    for (const key of [...this.contactStart.keys()]) if (!liveKeys.has(key)) this.contactStart.delete(key);

    // 2. 戦闘（両軍同時に減る）
    const damage = new Map<UnitState, number>();
    for (const [u, es] of engaged) {
      if (es.length === 0) continue;
      const targets = cfg.damageMode === 'all' ? es : [this.pickSingleTarget(u, es)];
      for (const e of targets) {
        const d = cfg.baseDamagePerSec * matchupMultiplier(u.type, e.type, cfg) * dt;
        damage.set(e, (damage.get(e) ?? 0) + d);
      }
    }
    for (const [u, d] of damage) {
      u.strength -= d;
      if (u.strength <= EPS) {
        u.strength = 0;
        u.alive = false;
        this.events.push({ time: t + dt, kind: 'destroyed', unit: u.id });
      }
    }

    // 3. 全滅の判定
    const pAlive = this.alive('player').length;
    const eAlive = this.alive('enemy').length;
    if (pAlive === 0 || eAlive === 0) {
      this.steps++;
      this.recordFrame();
      const winner: Winner = pAlive === eAlive ? 'draw' : pAlive > 0 ? 'player' : 'enemy';
      return this.finish(winner, 'annihilation');
    }

    // 4. 発見と反応
    for (const g of this.groups) this.updateReaction(g, t);

    // 5. グループ基準点の移動
    for (const g of this.groups) this.moveAnchor(g);

    // 6. 部隊の移動
    this.moveUnits();

    // 7. 本陣到達の判定
    this.steps++;
    this.recordFrame();
    const reached: Record<Side, boolean> = { player: false, enemy: false };
    for (const u of this.alive()) {
      const goal = this.goals[u.side === 'player' ? 'enemy' : 'player'];
      if (dist(u.pos, goal) <= cfg.goalRadius + EPS) {
        reached[u.side] = true;
        this.events.push({ time: this.time, kind: 'goal', unit: u.id });
      }
    }
    if (reached.player || reached.enemy) {
      const winner: Winner = reached.player && reached.enemy ? 'draw' : reached.player ? 'player' : 'enemy';
      return this.finish(winner, 'goal');
    }

    // 8. 制限時間
    if (this.time >= cfg.timeLimit - EPS) {
      const r = this.remaining();
      const diff = r.player - r.enemy;
      const winner: Winner = Math.abs(diff) < 1e-6 ? 'draw' : diff > 0 ? 'player' : 'enemy';
      this.finish(winner, 'timeout');
    }
  }

  /** 「1 部隊だけ攻撃」方式の相手：最も早く接敵した敵、同時なら処理順が先の敵 */
  private pickSingleTarget(u: UnitState, es: UnitState[]): UnitState {
    let best = es[0];
    let bestStart = this.contactStartOf(u, best);
    for (const e of es.slice(1)) {
      const s = this.contactStartOf(u, e);
      if (s < bestStart) {
        best = e;
        bestStart = s;
      }
    }
    return best;
  }

  private contactStartOf(a: UnitState, b: UnitState): number {
    const key = a.side === 'player' ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
    return this.contactStart.get(key) ?? Number.MAX_SAFE_INTEGER;
  }

  private updateReaction(g: GroupState, t: number): void {
    const members = g.members.filter((m) => m.alive);
    if (members.length === 0) return;
    const sight = this.cfg.sightRadius + EPS;
    if (g.target) {
      const tg = g.target;
      const why = !tg.alive ? 'destroyed' : members.some((m) => dist(m.pos, tg.pos) <= sight) ? null : 'lost';
      if (why === null) return;
      this.events.push({ time: t, kind: 'reactEnd', group: g.id, target: tg.id, why });
      g.target = null;
    }
    // 発見：最も近い敵（同距離なら処理順が先の敵）を「最初に発見した敵」とする
    let best: UnitState | null = null;
    let bestD = Infinity;
    for (const e of this.units) {
      if (!e.alive || e.side === g.side) continue;
      let d = Infinity;
      for (const m of members) d = Math.min(d, dist(m.pos, e.pos));
      if (d <= sight && d < bestD) {
        best = e;
        bestD = d;
      }
    }
    if (best) {
      g.target = best;
      this.events.push({ time: t, kind: 'reactStart', group: g.id, target: best.id, reaction: g.reaction });
    }
  }

  /** 反応の基準となるメンバー：定位置が反応相手に最も近い生存メンバー */
  private referenceSlot(g: GroupState, target: UnitState): Vec {
    let best: Vec | null = null;
    let bestD = Infinity;
    for (const m of g.members) {
      if (!m.alive) continue;
      const slot = add(g.anchor, m.offset);
      const d = dist(slot, target.pos);
      if (d < bestD) {
        best = slot;
        bestD = d;
      }
    }
    return best!;
  }

  private moveAnchor(g: GroupState): void {
    const step = this.cfg.speed * this.cfg.dt;
    if (!g.members.some((m) => m.alive)) return;
    if (g.target) {
      const tg = g.target;
      if (g.reaction === 'hold') return;
      const ref = this.referenceSlot(g, tg);
      if (g.reaction === 'advance') {
        const gap = dist(ref, tg.pos) - this.cfg.unitDiameter;
        if (gap <= EPS) return;
        const dir = sub(tg.pos, ref);
        g.anchor = add(g.anchor, scale(dir, Math.min(step, gap) / len(dir)));
        return;
      }
      // retreat
      let dir = sub(ref, tg.pos);
      if (len(dir) < EPS) dir = { x: 0, y: g.side === 'player' ? -1 : 1 };
      const next = add(g.anchor, scale(dir, step / len(dir)));
      // 引いた結果、戦場内にある定位置が戦場外に出るなら、そのステップは引かない
      const inside = (p: Vec) => p.x >= -EPS && p.x <= this.cfg.fieldSize + EPS && p.y >= -EPS && p.y <= this.cfg.fieldSize + EPS;
      for (const m of g.members) {
        if (!m.alive) continue;
        if (inside(add(g.anchor, m.offset)) && !inside(add(next, m.offset))) return;
      }
      g.anchor = next;
      return;
    }
    // 矢印をたどる
    let remaining = step;
    while (remaining > EPS && g.pathIdx < g.path.length) {
      const wp = g.path[g.pathIdx];
      const d = dist(g.anchor, wp);
      if (d <= remaining) {
        g.anchor = { ...wp };
        remaining -= d;
        g.pathIdx++;
      } else {
        g.anchor = stepToward(g.anchor, wp, remaining);
        remaining = 0;
      }
    }
  }

  /**
   * 部隊の移動。各部隊は自分の定位置（基準点＋ずれ）へ最大 speed*dt 進む。
   * - 戦闘中（接敵中）の部隊は動かない
   * - 重なる移動は行わない。まず「重ならずに全量動ける部隊」を順に動かし、
   *   動けた部隊があれば繰り返す（前の部隊が進めば後ろも同じステップで進める）
   * - 最後まで全量動けない部隊は、重ならない位置（接触する位置）まで進んで止まる
   */
  private moveUnits(): void {
    const cfg = this.cfg;
    const step = cfg.speed * cfg.dt;
    // 処理順：両軍を交互に並べ、先手の軍をステップごとに入れ替える（片軍だけ有利にならないように）
    const p = this.alive('player');
    const e = this.alive('enemy');
    const [first, second] = this.steps % 2 === 0 ? [p, e] : [e, p];
    const order: UnitState[] = [];
    for (let i = 0; i < Math.max(first.length, second.length); i++) {
      if (i < first.length) order.push(first[i]);
      if (i < second.length) order.push(second[i]);
    }

    let pending: { u: UnitState; d: Vec }[] = [];
    for (const u of order) {
      if (this.engagedEnemies(u).length > 0) continue;
      const slot = add(u.group.anchor, u.offset);
      const d = sub(stepToward(u.pos, slot, step), u.pos);
      if (len(d) > EPS) pending.push({ u, d });
    }

    let progress = true;
    while (progress && pending.length) {
      progress = false;
      const rest: typeof pending = [];
      for (const mv of pending) {
        if (this.allowedFraction(mv.u, mv.d) >= 1 - EPS) {
          mv.u.pos = add(mv.u.pos, mv.d);
          progress = true;
        } else {
          rest.push(mv);
        }
      }
      pending = rest;
    }
    for (const mv of pending) {
      const f = this.allowedFraction(mv.u, mv.d);
      if (f > EPS) mv.u.pos = add(mv.u.pos, scale(mv.d, f));
    }
  }

  /** 変位 d のうち、他部隊と重ならず戦場から出ずに進める割合 */
  private allowedFraction(u: UnitState, d: Vec): number {
    const cfg = this.cfg;
    let f = 1;
    for (const o of this.units) {
      if (o === u || !o.alive) continue;
      f = Math.min(f, maxFractionOutsideCircle(u.pos, d, o.pos, cfg.unitDiameter, EPS));
      if (f <= 0) return 0;
    }
    // 戦場の外（中心が 0〜fieldSize の外）には出ない
    const axis = (p: number, dd: number) => {
      if (dd > 0 && p + dd > cfg.fieldSize) return Math.max(0, (cfg.fieldSize - p) / dd);
      if (dd < 0 && p + dd < 0) return Math.max(0, -p / dd);
      return 1;
    };
    f = Math.min(f, axis(u.pos.x, d.x), axis(u.pos.y, d.y));
    return Math.max(0, f);
  }

  private remaining(): Record<Side, number> {
    const r = { player: 0, enemy: 0 };
    for (const u of this.units) if (u.alive) r[u.side] += u.strength;
    return r;
  }

  private recordFrame(): void {
    this.frames.push({
      time: this.time,
      units: this.units
        .filter((u) => u.alive)
        .map((u) => ({
          id: u.id,
          side: u.side,
          type: u.type,
          x: u.pos.x,
          y: u.pos.y,
          strength: u.strength,
          engaged: this.engagedEnemies(u).length > 0,
        })),
    });
  }

  private finish(winner: Winner, reason: EndReason): void {
    this.finished = true;
    const remaining = this.remaining();
    this.result = {
      winner,
      reason,
      time: this.time,
      remaining,
      survivors: { player: this.alive('player').length, enemy: this.alive('enemy').length },
    };
  }

  /** 終了するまで進める */
  run(): BattleResult & { events: BattleEvent[] } {
    while (!this.finished) this.step();
    return { ...this.result!, frames: this.frames, events: this.events };
  }
}

/** 対戦を最後まで実行して結果を返す */
export function runBattle(setup: BattleSetup, cfg: GameConfig = makeConfig()) {
  return new Simulation(setup, cfg).run();
}
