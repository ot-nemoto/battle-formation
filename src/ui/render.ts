import type { GameConfig } from '../core/config';
import type { Side, UnitType, Vec } from '../core/types';
import { deployRange } from '../core/validate';

/** 画面表示用の定数（ゲームの数値ではない） */
export const VIEW = {
  scale: 56,
  margin: 16,
};

export const TYPE_LABEL: Record<UnitType, string> = { spear: '槍', cavalry: '騎', archer: '弓' };
export const TYPE_NAME: Record<UnitType, string> = { spear: '槍隊', cavalry: '騎馬隊', archer: '弓隊' };
const TYPE_COLOR: Record<UnitType, string> = { spear: '#f0c419', cavalry: '#3fb26b', archer: '#a374e0' };
const SIDE_COLOR: Record<Side, string> = { player: '#2f6fd6', enemy: '#d0413b' };
export const GROUP_COLORS = ['#ff8c1a', '#17b6c4', '#e0479e', '#7cc242', '#8a6cff', '#f25c54', '#3aa0ff', '#c9a227', '#4fd1a5', '#b07cf0'];

/** 戦場座標 ⇔ 画面座標。プレイヤー（y 小）が画面下になるよう上下を反転する */
export class View {
  constructor(public cfg: GameConfig) {}
  get size(): number {
    return this.cfg.fieldSize * VIEW.scale + VIEW.margin * 2;
  }
  toScreen(p: Vec): Vec {
    return { x: VIEW.margin + p.x * VIEW.scale, y: VIEW.margin + (this.cfg.fieldSize - p.y) * VIEW.scale };
  }
  toField(s: Vec): Vec {
    return { x: (s.x - VIEW.margin) / VIEW.scale, y: this.cfg.fieldSize - (s.y - VIEW.margin) / VIEW.scale };
  }
}

export function setupCanvas(canvas: HTMLCanvasElement, view: View): CanvasRenderingContext2D {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = view.size * dpr;
  canvas.height = view.size * dpr;
  canvas.style.width = `${view.size}px`;
  canvas.style.height = `${view.size}px`;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

/** 戦場・配置範囲・本陣 */
export function drawField(ctx: CanvasRenderingContext2D, view: View, showDeploy: Side[]): void {
  const cfg = view.cfg;
  const s = VIEW.scale;
  ctx.clearRect(0, 0, view.size, view.size);
  ctx.fillStyle = '#eef0e6';
  ctx.fillRect(VIEW.margin, VIEW.margin, cfg.fieldSize * s, cfg.fieldSize * s);
  for (const side of showDeploy) {
    const { yMin, yMax } = deployRange(side, cfg);
    const a = view.toScreen({ x: 0, y: yMax });
    ctx.fillStyle = side === 'player' ? 'rgba(47,111,214,0.10)' : 'rgba(208,65,59,0.10)';
    ctx.fillRect(a.x, a.y, cfg.fieldSize * s, (yMax - yMin) * s);
    ctx.strokeStyle = side === 'player' ? 'rgba(47,111,214,0.5)' : 'rgba(208,65,59,0.5)';
    ctx.setLineDash([6, 4]);
    const lineY = side === 'player' ? a.y : a.y + (yMax - yMin) * s;
    ctx.beginPath();
    ctx.moveTo(VIEW.margin, lineY);
    ctx.lineTo(VIEW.margin + cfg.fieldSize * s, lineY);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  // 1 マス（旧マス）ごとの薄い目盛り
  ctx.strokeStyle = 'rgba(0,0,0,0.06)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= cfg.fieldSize; i++) {
    ctx.beginPath();
    ctx.moveTo(VIEW.margin + i * s, VIEW.margin);
    ctx.lineTo(VIEW.margin + i * s, VIEW.margin + cfg.fieldSize * s);
    ctx.moveTo(VIEW.margin, VIEW.margin + i * s);
    ctx.lineTo(VIEW.margin + cfg.fieldSize * s, VIEW.margin + i * s);
    ctx.stroke();
  }
  ctx.strokeStyle = '#555';
  ctx.strokeRect(VIEW.margin, VIEW.margin, cfg.fieldSize * s, cfg.fieldSize * s);
  // 本陣（ゴールの円）。戦場の外にはみ出す部分は描かない
  ctx.save();
  ctx.beginPath();
  ctx.rect(VIEW.margin, VIEW.margin, cfg.fieldSize * s, cfg.fieldSize * s);
  ctx.clip();
  for (const side of ['player', 'enemy'] as Side[]) {
    const c = view.toScreen({ x: cfg.fieldSize / 2, y: side === 'player' ? 0 : cfg.fieldSize });
    ctx.beginPath();
    ctx.arc(c.x, c.y, cfg.goalRadius * s, 0, Math.PI * 2);
    ctx.fillStyle = side === 'player' ? 'rgba(47,111,214,0.25)' : 'rgba(208,65,59,0.25)';
    ctx.fill();
    ctx.strokeStyle = SIDE_COLOR[side];
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.fillStyle = SIDE_COLOR[side];
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('本陣', c.x, side === 'player' ? c.y - 6 : c.y + 16);
  }
  ctx.restore();
}

export interface UnitDrawOpts {
  selected?: boolean;
  engaged?: boolean;
  invalid?: boolean;
  groupColor?: string;
}

/** 部隊：兵種が分かる円＋残り兵数 */
export function drawUnit(
  ctx: CanvasRenderingContext2D,
  view: View,
  pos: Vec,
  side: Side,
  type: UnitType,
  strength: number,
  opts: UnitDrawOpts = {},
): void {
  const c = view.toScreen(pos);
  const r = (view.cfg.unitDiameter / 2) * VIEW.scale;
  const frac = Math.max(0, Math.min(1, strength / view.cfg.unitStrength));
  ctx.beginPath();
  ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
  ctx.fillStyle = SIDE_COLOR[side];
  ctx.fill();
  // 残り兵数の割合を内側のリングで示す
  ctx.beginPath();
  ctx.arc(c.x, c.y, r - 3, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
  ctx.strokeStyle = TYPE_COLOR[type];
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.lineWidth = 1;
  if (opts.groupColor) {
    // グループの印：右上の小さな丸
    ctx.beginPath();
    ctx.arc(c.x + r * 0.75, c.y - r * 0.75, 6, 0, Math.PI * 2);
    ctx.fillStyle = opts.groupColor;
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.lineWidth = 1;
  }
  if (opts.engaged) {
    ctx.beginPath();
    ctx.arc(c.x, c.y, r + 3, 0, Math.PI * 2);
    ctx.strokeStyle = '#111';
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
  }
  if (opts.selected || opts.invalid) {
    ctx.beginPath();
    ctx.arc(c.x, c.y, r + 5, 0, Math.PI * 2);
    ctx.strokeStyle = opts.invalid ? '#e00' : '#111';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.lineWidth = 1;
  }
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.font = 'bold 15px sans-serif';
  ctx.fillText(TYPE_LABEL[type], c.x, c.y - 1);
  ctx.font = '11px sans-serif';
  ctx.fillText(String(Math.ceil(strength)), c.x, c.y + 12);
}

/** 矢印（グループ基準点 → 点列）。基準点から最初の点までは点線 */
export function drawArrow(ctx: CanvasRenderingContext2D, view: View, start: Vec, path: Vec[], color: string): void {
  if (path.length === 0) return;
  const pts = path.map((p) => view.toScreen(p));
  const s = view.toScreen(start);
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(s.x, s.y);
  ctx.lineTo(pts[0].x, pts[0].y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
  ctx.stroke();
  // 矢じり
  const end = pts[pts.length - 1];
  const prev = pts.length >= 2 ? pts[pts.length - 2] : s;
  const ang = Math.atan2(end.y - prev.y, end.x - prev.x);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(end.x, end.y);
  ctx.lineTo(end.x - 14 * Math.cos(ang - 0.4), end.y - 14 * Math.sin(ang - 0.4));
  ctx.lineTo(end.x - 14 * Math.cos(ang + 0.4), end.y - 14 * Math.sin(ang + 0.4));
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = 1;
}

export function centroid(ps: Vec[]): Vec {
  return { x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length };
}

export const LEGEND_HTML =
  '<span style="color:#2f6fd6">●</span>プレイヤー　<span style="color:#d0413b">●</span>敵　' +
  '内側のリング＝残り兵数（<span style="color:#c9a000">槍</span>／<span style="color:#3fb26b">騎馬</span>／<span style="color:#a374e0">弓</span>）　' +
  '点線の輪＝戦闘中';
