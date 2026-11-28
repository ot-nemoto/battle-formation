import type { Vec } from './types';

export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k });
export const len = (a: Vec): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y);

/** a から b へ最大 maxStep だけ進んだ点 */
export function stepToward(a: Vec, b: Vec, maxStep: number): Vec {
  const d = sub(b, a);
  const l = len(d);
  if (l <= maxStep || l === 0) return { x: b.x, y: b.y };
  return add(a, scale(d, maxStep / l));
}

/**
 * 点 p から変位 d で動くとき、点 q を中心とする半径 r の円の内側に
 * 入らずに進める割合 t（0〜1）。最初から円の内側か境界で、さらに近づく方向なら 0。
 */
export function maxFractionOutsideCircle(p: Vec, d: Vec, q: Vec, r: number, eps: number): number {
  const f = sub(p, q);
  const a = d.x * d.x + d.y * d.y;
  if (a === 0) return 1;
  const b = 2 * (f.x * d.x + f.y * d.y);
  const c = f.x * f.x + f.y * f.y - r * r;
  if (c <= eps) {
    // すでに接触（または重なり）している：離れる・接線方向なら可、近づくなら不可
    return b < 0 ? 0 : 1;
  }
  const disc = b * b - 4 * a * c;
  if (disc <= 0) return 1;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  if (t < 0 || t > 1) return 1;
  return t;
}
